# Architecture — Tournaments & Matches Domain (`TournamentsModule`, `MatchesModule`)

> **Scope note:** This specification covers the **pure domain entities and API endpoints** for `tournament`, `tournament_sponsor`, `tournament_registration`, `match`, and `match_participant` — intentionally decoupling external payment-gateway integration (checkout sessions, HMAC webhooks, 15-min hold TTL, retry-payment). Those payment workflows remain documented in [tournament-registration-and-payments/README.md](tournament-registration-and-payments/README.md) and can be layered on later without breaking any endpoint defined here.

---

## 1. Schema Scope
- **Tournaments:** `tournament` (`version` optimistic lock), `tournament_sponsor` (composite PK), `tournament_registration` (`player_id` XOR `team_id`, `payment_status`, `seed_number`, `final_placement`, `prize_won`)
- **Matches:** `match` (`version` optimistic lock, `race_to_frames` XOR `race_to_points`, `chk_match_lifecycle_dates`), `match_participant` (`player_id` XOR `team_id`, `side`, `frames_won` XOR `points`, 4 sparse handicap override columns, partial unique index `uq_match_single_winner`)

---

## 2. How the Domain Stays Ready for Future Payment Integration
1. `tournament_registration.payment_status` is persisted as `PENDING` for paid tournaments (`entry_fee > 0`) and immediately set to `PAID` for free tournaments (`entry_fee.isZero()`).
2. `POST /api/tournaments/:id/registrations` isolates quota checking inside a `SELECT ... FOR NO KEY UPDATE` transaction on `tournament`, so later layering in the payment phase ([tournament-registration-and-payments/README.md](tournament-registration-and-payments/README.md)) adds the `hold_expires_at` / `hold_generation` columns, `payment_attempt` and `webhook_event` tables, `retry-payment` / webhook routes, and `checkoutUrl` response fields without breaking the core domain lifecycle.
3. `PATCH /api/tournaments/:id/registrations/:regId/payment` uses an atomic conditional transition on `payment_status` and dispatches `payment-confirmation` emails with BullMQ `deduplication.id`, matching the exact email idempotency contract the future webhook handler will reuse (in the payment phase, manual `PENDING → PAID/WAIVED` will also lock `tournament` and expire any open checkout sessions).

---

## 3. Part A — `TournamentsModule` (`src/tournaments/`)

### State Machines
- **Tournament status:** `ANNOUNCED → REGISTRATION_OPEN → ONGOING → FINISHED` (strictly forward single-step transitions; `FINISHED` tournaments are immutable).
- **Payment status (director/admin manual endpoint):** `PENDING → PAID | WAIVED`, `PAID → REFUNDED`.

### Endpoints

| Method & Route | Auth / Role | Status | Behavior |
|---|---|---|---|
| `GET /api/tournaments` | `@Public()` | `200` | **[Simple SELECT]** Filtered (`clubId`, `discipline`, `format`, `status`, `search`), joined with `club`, director (`users`), and `_count.tournament_registration`. Sorted by whitelisted `sortBy` (`startDate`, `prizePool`, `entryFee`, `createdAt`), paginated (`LIMIT`/`OFFSET`). |
| `GET /api/tournaments/:id` | `@Public()` | `200` | Full tournament details including `club`, `director`, `sponsors`, `registrations`, and `version`. Returns `404` if not found. |
| `POST /api/tournaments` | `DIRECTOR`, `ADMIN` | `201` | **[Complex Create]** Explicit `prisma.$transaction`: validates active `club`, dates (`registrationDeadline <= startDate`, `endDate >= startDate`), unique existing `sponsorId`s, then inserts `tournament` (`director_id = actor.userId`, `version = 1`) + `tournament_sponsor` rows. Full rollback on any validation/FK failure. |
| `PATCH /api/tournaments/:id` | Owner `DIRECTOR` or `ADMIN` | `200` | **[Optimistic Lock]** Requires `version`. Checks ownership and rejects `FINISHED` tournaments (`400`). Conditional `updateMany({ where: { tournament_id, version }, data: { ..., version: { increment: 1 } } })` → `409 Conflict` if `count === 0`. |
| `PATCH /api/tournaments/:id/status` | Owner `DIRECTOR` or `ADMIN` | `200` | **[Optimistic Lock]** Requires `{ status, version }`. Validates forward transition and increments `version` → `409 Conflict` on mismatch. |
| `POST /api/tournaments/:id/registrations` | Authenticated (Self / Captain / Director Owner / `ADMIN`) | `201` | **[Pessimistic Lock — `SELECT ... FOR NO KEY UPDATE`]** Accepts XOR `{ playerId? }` or `{ teamId? }` (defaults to `actor.playerId` for `PLAYER`). Inside `$transaction`: locks `tournament` row (`FOR NO KEY UPDATE`), checks `status === 'REGISTRATION_OPEN'` (`400`), `NOW() <= registration_deadline` (`403` if past), and `COUNT(*) < max_participants` (`409` if full), then inserts `tournament_registration` (`PAID` if `entry_fee == 0`, else `PENDING`). Duplicate entrant maps `P2002` → `409`. **After commit:** enqueues `tournament-registration` email with BullMQ `deduplication.id = "tournament-registration:<regId>"` (`ttl: 24h`). |
| `PATCH /api/tournaments/:id/registrations/:regId/payment` | Owner `DIRECTOR` or `ADMIN` | `200` | Updates `paymentStatus`, `seedNumber`, `finalPlacement`, and/or `prizeWon` (enforcing `prize_won = 0 OR final_placement IS NOT NULL`). Uses conditional `updateMany` on prior `payment_status` when transitioning to `PAID`/`WAIVED` so `payment-confirmation` email is enqueued at most once (`deduplication.id = "payment-confirmation:<regId>:<status>"`, `ttl: 24h`). |
| `DELETE /api/tournaments/:id/registrations/:regId` | Entrant Owner, Director Owner, or `ADMIN` | `204` | **[Hard Delete]** Allowed **only** while `payment_status === 'PENDING'` (`400` otherwise). |

---

## 4. Part B — `MatchesModule` (`src/matches/`)

### Lifecycle & PostgreSQL `CHECK` Alignment
Matches must satisfy `chk_match_lifecycle_dates`:
- `SCHEDULED`: `started_at IS NULL AND finished_at IS NULL`
- `IN_PROGRESS`: `started_at IS NOT NULL AND finished_at IS NULL`
- `COMPLETED`: `started_at IS NOT NULL AND finished_at IS NOT NULL` (`started_at <= finished_at`)
- `WALKOVER` / `CANCELLED`: terminal states (timestamps optional, `started_at <= finished_at` if both set)

### Allowed Transitions & Table Status Coupling
```
SCHEDULED ──▶ IN_PROGRESS ──▶ COMPLETED   (table: RESERVED → OCCUPIED → AVAILABLE; Elo K=32 applied)
    │              │
    ├──────────────┴────────▶ WALKOVER    (table: → AVAILABLE; requires 1 winner; no Elo change)
    └──────────────┴────────▶ CANCELLED   (table: → AVAILABLE)
```

### Post-Match Error Corrections (`COMPLETED` Matches)
- The tournament `DIRECTOR` or `ADMIN` may call `PATCH /api/matches/:id` (with current `version`) on an already `COMPLETED` match to fix human-entry mistakes in `framesWon`, `points`, `raceToFrames`, `raceToPoints`, or handicap overrides.
- **Winner lock:** Changing `isWinner` on an already `COMPLETED` match is rejected (`400 Bad Request`) so already-applied Elo ratings remain consistent.

### Elo Rating Calculation (`K = 32`)
Applied inside the same `$transaction` when a 2-player singles match transitions to `COMPLETED` and both players have non-null `player_id`s (unrated players start at baseline `1200`):
- $E_A = \frac{1}{1 + 10^{(R_B - R_A)/400}}$
- $R'_A = \max(0, \text{round}(R_A + 32 \cdot (S_A - E_A)))$, where $S_A \in \{1, 0\}$

### Endpoints

| Method & Route | Auth / Role | Status | Behavior |
|---|---|---|---|
| `GET /api/tournaments/:id/matches` | `@Public()` | `200` | **[Simple SELECT]** Verifies tournament exists (`404`), lists matches filtered by `stage`, `status`, `tableId`, joined with `billiard_table` and `match_participant`s, sorted (`scheduledAt`, `createdAt`), paginated. |
| `GET /api/matches/:id` | `@Public()` | `200` | Full match details (`billiardTable`, `participants` with scores, handicap overrides, `isWinner`, and `version`). Returns `404` if not found. |
| `POST /api/tournaments/:id/matches` | Owner `DIRECTOR` or `ADMIN` | `201` | **[Complex Create + Pessimistic Lock]** Inside `$transaction`: verifies tournament ownership & status (`REGISTRATION_OPEN` or `ONGOING`), validates XOR `raceToFrames`/`raceToPoints` (`> 0`), 2–4 participants (unique `side`, valid XOR `playerId`/`teamId`, valid handicap overrides). If `tableId` is provided: runs `SELECT table_id, club_id, table_status FROM billiard_table WHERE table_id = $1::uuid FOR NO KEY UPDATE`, verifies `table.club_id === tournament.club_id` (`400`), verifies `table_status === 'AVAILABLE'` (`409 Conflict` if unavailable), and sets table `RESERVED`. Inserts `match` (`SCHEDULED`, `version = 1`) + `match_participant` rows atomically. |
| `PATCH /api/matches/:id` | Owner `DIRECTOR` or `ADMIN` | `200` | **[Optimistic Lock]** Requires `version`. Inside `$transaction`: checks ownership, validates transition / post-match score correction rules, executes conditional `updateMany` incrementing `version` (`409 Conflict` on mismatch), updates `match_participant` scores/overrides/winner, updates `billiard_table.table_status` (`RESERVED → OCCUPIED → AVAILABLE`), and applies Elo `K=32` on first transition to `COMPLETED` for 1v1 player matches. |
| `DELETE /api/matches/:id` | Owner `DIRECTOR` or `ADMIN` | `204` | **[Hard Delete]** Inside `$transaction`: allowed **only** when `match_status === 'SCHEDULED'` (`400` otherwise). Deletes `match` (cascading `match_participant`) and releases assigned `billiard_table` back to `AVAILABLE`. |

---

## 5. Verification & Test Coverage Plan
- **Unit tests:**
  - `email-queue.service.spec.ts` — BullMQ `deduplication: { id, ttl }` options.
  - `tournaments.service.spec.ts` — date validation, state machine, optimistic `409`, ownership checks.
  - `matches.service.spec.ts` — Elo `K=32` pure math, handicap XOR validation, lifecycle transitions, post-match score correction vs locked winner, optimistic `409`.
- **Integration tests:**
  - `test/integration/tournaments.integration.spec.ts` — transactional create + sponsor rollback, optimistic `409`, `Promise.all` concurrent registration capacity race (`FOR NO KEY UPDATE`), free tournament auto-`PAID`, hard delete (`PENDING` ok / `PAID` blocked), payment status update + single email enqueue.
  - `test/integration/matches.integration.spec.ts` — transactional create + `Promise.all` concurrent table-booking race (`FOR NO KEY UPDATE` → 1 succeeds, rest `409`), optimistic `409`, full `SCHEDULED → IN_PROGRESS → COMPLETED` table & Elo lifecycle, post-match score correction (allowed) vs winner flip (rejected), hard delete releasing `billiard_table` back to `AVAILABLE`.
