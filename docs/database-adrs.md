# Database Architectural Decision Records (ADRs) — Billiard CRM

This document records the key **database architecture decisions** made in the Billiard Tournament & Club CRM backend — including **why** each mechanism was chosen, **what alternatives were rejected and their cons**, and **where each decision is enforced in the codebase**.

---

## ADR-001: Pessimistic Row Locking with `SELECT ... FOR NO KEY UPDATE`

### Context
Several operations check a shared invariant and then write based on that check under PostgreSQL's default `READ COMMITTED` isolation:
- Tournament registration checking `active_count < max_participants`
- Match creation assigning a `billiard_table` where `table_status = 'AVAILABLE'`
- Late `charge.successful` payment webhooks re-checking remaining capacity and tournament status

Under `READ COMMITTED`, two concurrent transactions reading the same snapshot both see `15/16` seats (or `AVAILABLE` table) and both commit — causing overbooking (`17/16`) or double-booked tables.

### Decision
Use **`SELECT ... FOR NO KEY UPDATE`** on the parent resource row (`tournament` or `billiard_table`) inside a short transaction, always acquiring the `tournament` lock **first** (deterministic lock ordering).

### PostgreSQL Row-Level Lock Modes & Conflict Matrix
Following PostgreSQL's 4 row-level lock modes (see also [Tantor: *"Why `SELECT FOR UPDATE` is considered harmful in PostgreSQL"*](https://habr.com/ru/companies/tantor/articles/940066/)):

| Requested \ Held | `FOR KEY SHARE` | `FOR SHARE` | `FOR NO KEY UPDATE` | `FOR UPDATE` |
|---|---|---|---|---|
| **`FOR KEY SHARE`** *(implicit on child FK `INSERT`/`UPDATE`)* | Compatible | Compatible | **Compatible** | **CONFLICT** |
| **`FOR SHARE`** | Compatible | Compatible | CONFLICT | CONFLICT |
| **`FOR NO KEY UPDATE`** *(our choice)* | **Compatible** | CONFLICT | **CONFLICT** | CONFLICT |
| **`FOR UPDATE`** | **CONFLICT** | CONFLICT | CONFLICT | CONFLICT |

#### Why Each Row-Level Lock Mode Fits or Fails Here
- **`FOR NO KEY UPDATE` (Chosen):** Conflicts with other `FOR NO KEY UPDATE`, `FOR UPDATE`, and `FOR SHARE` locks — so concurrent registrations, table assignments, and webhooks on the same row are strictly serialized — while remaining **compatible with `FOR KEY SHARE`**. Since we are neither deleting the locked `tournament` / `billiard_table` row nor mutating its `PRIMARY KEY` / `UNIQUE` columns, child-table FK checks (`match`, `tournament_sponsor`) proceed without stalling.
- **`FOR UPDATE` (Rejected — too strong):** Acquires PostgreSQL's strictest row lock (often copied blindly from Oracle/MySQL habits). Because it **conflicts with `FOR KEY SHARE`**, locking a `tournament` row `FOR UPDATE` blocks every concurrent `INSERT` into child tables (`match`, `tournament_sponsor`) that references that tournament, increasing lock queues and causing subtle **deadlocks** under load when parent and child rows are touched concurrently.
- **`FOR SHARE` (Rejected — too weak):** Multiple transactions can hold `FOR SHARE` on the same `tournament` row simultaneously. Two concurrent `POST /registrations` calls would both acquire `FOR SHARE`, both count `15/16`, and both insert — causing overbooking (`17/16`) or lock-upgrade deadlocks when both try to update the same row.
- **`FOR KEY SHARE` (Rejected — too weak):** Only blocks `DELETE` and key-column updates (`FOR UPDATE`). It does not serialize concurrent registrations, table reservations, or non-key status updates.

### Other Alternatives Considered & Their Cons

| Alternative | How It Works | Why Rejected (Cons) |
|---|---|---|
| **`SERIALIZABLE` isolation** | Detects read/write anomalies via SSI (`SIREAD` locks) and aborts one transaction with SQLSTATE `40001`. | Requires application-wide retry loops for `40001` serialization failures, incurs higher lock-tracking overhead, and can trigger false-positive aborts on unrelated rows sharing the same heap page. |
| **`FOR UPDATE SKIP LOCKED`** | Skips already-locked rows instead of waiting. | Designed for multi-worker job queues ("give me any free task"), **not** for specific-row capacity checks or booking a specific table ID (skipping a locked tournament row would falsely look like "tournament not found"). |
| **PostgreSQL Advisory Locks (`pg_advisory_xact_lock`)** | Application-managed integer lock outside table rows. | Invisible to standard row-lock conflicts (won't automatically serialize against a Director's `UPDATE tournament SET tournament_status = 'ONGOING'`), requires hashing UUIDs to 64-bit ints (collision risk), and adds cognitive overhead compared to locking the real row. |
| **Application-level mutex / Redis lock** | Lock in Node.js memory or Redis (`Redlock`). | In-memory locks fail across multiple replicas; Redis locks introduce split-brain / TTL-expiry races if a DB query stalls longer than the lock TTL. The database already owns the truth and the transaction boundary. |

### Deadlock Prevention
Both `POST /api/tournaments/:id/registrations` and `POST /api/webhooks/payments` acquire `FOR NO KEY UPDATE` on `tournament` **before** writing to `webhook_event`, `tournament_registration`, or `payment_attempt`. Consistent lock order eliminates `40P01` deadlocks.

### Where in Code
- [`src/tournaments/tournaments.repository.ts`](../src/tournaments/tournaments.repository.ts) (`lockTournamentForRegistration`)
- [`src/payments/payments.repository.ts`](../src/payments/payments.repository.ts) (`lockTournamentForUpdate`)
- [`src/matches/matches.repository.ts`](../src/matches/matches.repository.ts) (`lockTableForUpdate`)
- Tested via `Promise.all` races in [`test/integration/tournaments.integration.spec.ts`](../test/integration/tournaments.integration.spec.ts), [`test/integration/matches.integration.spec.ts`](../test/integration/matches.integration.spec.ts), and [`test/integration/payments.integration.spec.ts`](../test/integration/payments.integration.spec.ts).

---

## ADR-002: Hybrid Concurrency Control (Optimistic `version` vs. Pessimistic Locks)

### Context
Not all concurrent writes have the same contention profile:
- **User-driven edits (`GET → edit form → PATCH`):** Two directors open the same tournament or match score form and save minutes apart.
- **Instant resource allocation:** Five players click "Register" in the same millisecond for 2 remaining seats.

### Decision
Use a **hybrid strategy**:
1. **Optimistic Locking (`version Int @default(1)`)** for `PATCH /tournaments/:id`, `PATCH /tournaments/:id/status`, and `PATCH /matches/:id`:
   ```sql
   UPDATE tournament SET ..., version = version + 1
   WHERE tournament_id = $1 AND version = $2;
   ```
   If `0` rows are affected → return **`409 Conflict`** so the client reloads the latest state.
2. **Pessimistic Locking (`FOR NO KEY UPDATE`)** for atomic slot/table allocation and webhook capacity checks (ADR-001).
3. **Conditional State-Transition `UPDATE`** (`WHERE id = $1 AND payment_status = $expected`) for single-field payment transitions (`PENDING → PAID`).

### Alternatives Considered & Their Cons
- **Pessimistic locks for `GET → PATCH` forms:** Impossible/dangerous over stateless HTTP — holding a DB transaction open while a human edits a form exhausts the connection pool and leaves abandoned locks if the user closes the tab.
- **Optimistic locking for seat/table allocation:** Under a 50-user burst on the last seat, 49 requests fail with `409` or spin in retry loops, whereas `FOR NO KEY UPDATE` serializes a ~3 ms query cleanly and deterministically fills the exact capacity.
- **Last-write-wins (no locking):** Silently overwrites another director's score or prize-pool edits.

### Where in Code
- `version` column in [`prisma/models/tournament.prisma`](../prisma/models/tournament.prisma) and [`prisma/models/match.prisma`](../prisma/models/match.prisma)
- [`src/tournaments/tournaments.repository.ts`](../src/tournaments/tournaments.repository.ts) (`updateOptimistic`), [`src/matches/matches.repository.ts`](../src/matches/matches.repository.ts) (`updateMatchOptimistic`)

---

## ADR-003: Out-of-Transaction External I/O & Durable Commit Before `200 OK`

### Context
Paid tournament registration calls an external Payment Gateway (`Stripe` / `Stub`) over HTTP and receives asynchronous webhooks.

### Decision
1. **Never perform external HTTP calls inside `prisma.$transaction(...)`:**
   - **Tx 1 (~5 ms):** Lock `tournament` `FOR NO KEY UPDATE`, check active quota, insert/re-open `PENDING` hold → **COMMIT** (releases row lock & DB connection).
   - **Outside Tx:** Call `PaymentGatewayPort.createCheckoutSession(..., idempotencyKey)`. On definitive failure, expire the hold (`hold_expires_at = NOW()`); on ambiguous timeout, retry once with the same `idempotencyKey`.
   - **Tx 2 (~3 ms):** Persist `payment_attempt` row and schedule BullMQ delayed expiry job.
2. **Commit PostgreSQL state BEFORE returning `200 OK` to webhooks:**
   - Inside a single DB transaction: lock `tournament` → `INSERT INTO webhook_event ... ON CONFLICT DO NOTHING RETURNING event_id` → update `tournament_registration` & `payment_attempt` → **COMMIT**.
   - Only **after** commit: enqueue BullMQ email or `auto-refund-payment` job, then return `200 OK`.

### Alternatives Considered & Their Cons
- **Calling Stripe inside `BEGIN ... COMMIT`:** Holds a PostgreSQL connection and `FOR NO KEY UPDATE` lock for 1–10 seconds per request. Under load, 20 concurrent registrations saturate the DB connection pool and stall the entire API.
- **Returning `200 OK` immediately and processing webhooks asynchronously in BullMQ:** If Redis or the worker crashes before persisting to PostgreSQL, the payment gateway thinks delivery succeeded and stops retrying — causing permanent lost registrations ("customer paid, no seat").

### Where in Code
- [`src/tournaments/tournaments.service.ts`](../src/tournaments/tournaments.service.ts) (`register`)
- [`src/payments/payments.service.ts`](../src/payments/payments.service.ts) (`initiateCheckoutForRegistration`, `handleWebhook`, `reconcileStuckPayments`)

---

## ADR-004: Primary Key Strategy (UUIDv4 vs. PostgreSQL 18 Native UUIDv7 vs. `SERIAL`)

### Context
Every table needs globally unique, collision-free primary keys without sacrificing B-tree index performance or leaking sensitive metadata.

### Decision
- **UUIDv4 (`gen_random_uuid()`)** for identity tables (`users`, `player`, `auth_token`, `refresh_session`, `refresh_token`) — cryptographically random so account counts and signup timestamps are never exposed.
- **PostgreSQL 18 native UUIDv7 (`uuidv7()`)** for operational/event tables (`club`, `billiard_table`, `sponsor`, `tournament`, `tournament_registration`, `match`, `match_participant`, `payment_attempt`, `webhook_event`) — embeds a 48-bit millisecond timestamp prefix so new inserts append monotonically at the right edge of B-tree indexes.

### Alternatives Considered & Their Cons
- **`SERIAL` / `BIGSERIAL` (auto-increment integers):** Leaks business volume (competitors see exact user/registration counts), enables ID enumeration scraping, and causes ID collisions when merging/seeding environments.
- **UUIDv4 everywhere:** Purely random values scatter inserts across the entire B-tree index, causing frequent page splits, lower buffer-cache hit rates, and 20–40% higher index bloat on high-write tables like `payment_attempt` and `webhook_event`.

### Where in Code
- `prisma/models/*.prisma` (`@default(dbgenerated("gen_random_uuid()"))` vs `@default(dbgenerated("uuidv7()"))`)

---

## ADR-005: Soft Delete vs. Hard Delete & `ON DELETE RESTRICT` Audit Preservation

### Context
Different entities have opposite retention requirements: user accounts are referenced by historical matches and financial reports, whereas cancelled draft matches or unattempted registrations are noise.

### Decision
- **Soft Delete (`users.deleted_at = NOW()`):** Deactivating a user sets `deleted_at`, revokes all `refresh_session` / `refresh_token` rows, and excludes the user from active auth/directory queries (`WHERE deleted_at IS NULL`) while keeping historical match results and analytics intact.
- **Hard Delete (Conditional):**
  - `DELETE /matches/:id` physically deletes `SCHEDULED` matches (cascading `match_participant` via `ON DELETE CASCADE` and releasing `billiard_table` back to `AVAILABLE`).
  - `DELETE /tournaments/:id/registrations/:regId` hard-deletes a `PENDING` registration **only when zero `payment_attempt` rows exist**.
- **Audit-Preserving Hold Cancellation (`ON DELETE RESTRICT`):** Once a `payment_attempt` exists, `payment_attempt.registration_id` uses `ON DELETE RESTRICT` so the registration cannot be hard-deleted; cancellation instead expires open gateway sessions and sets `hold_expires_at = NOW()` (freeing the seat while preserving the refund/audit trail for any late webhook).

### Alternatives Considered & Their Cons
- **Hard-deleting `users` with `ON DELETE CASCADE`:** Wipes out past tournament brackets, opponent match records, and leaderboard history.
- **`ON DELETE CASCADE` on `payment_attempt`:** Deleting a cancelled registration would destroy `provider_session_id` and `provider_charge_id`, making it impossible to auto-refund a late `charge.successful` webhook.
- **Soft-deleting everything (including `SCHEDULED` matches):** Pollutes every query and unique constraint (`uq_registration_tournament_player`) with `WHERE deleted_at IS NULL` predicates unnecessarily.

### Where in Code
- [`src/users/users.service.ts`](../src/users/users.service.ts), [`src/matches/matches.service.ts`](../src/matches/matches.service.ts), [`src/tournaments/tournaments.service.ts`](../src/tournaments/tournaments.service.ts)
- [`prisma/models/payment_attempt.prisma`](../prisma/models/payment_attempt.prisma) (`onDelete: Restrict`)

---

## ADR-006: Database-Enforced Invariants (`CHECK`, Partial Indexes & Idempotent `ON CONFLICT`)

### Context
Application-layer validation (`class-validator` + services) can be bypassed by concurrent requests, background workers, or future scripts.

### Decision
Enforce core domain invariants directly in PostgreSQL:
1. **`CHECK` constraints:**
   - XOR entrant: `num_nonnulls(player_id, team_id) = 1` on `tournament_registration` and `match_participant`
   - Lifecycle dates: `chk_match_lifecycle_dates` (`SCHEDULED` has null `started_at`/`finished_at`; `COMPLETED` requires both)
   - Retry bounds: `attempt_number BETWEEN 1 AND 3`, `hold_generation >= 1`, `amount > 0`
2. **Partial Unique Index (`uq_match_single_winner`):**
   - `UNIQUE (match_id) WHERE (is_winner = true)` — guarantees at most one winner per match while allowing multiple `is_winner = false` rows.
3. **Partial Operational Index (`idx_payment_attempt_reconcile`):**
   - `INDEX (status, updated_at) WHERE status IN ('OPEN', 'REFUND_PENDING')` — keeps the 5-minute reconciliation sweeper O(stuck rows) instead of scanning millions of historical `SUCCEEDED`/`REFUNDED` rows.
4. **Transaction-Safe Idempotency (`INSERT ... ON CONFLICT DO NOTHING RETURNING`):**
   - `webhook_event` has `UNIQUE (provider, provider_event_id)`. Inserting with `ON CONFLICT DO NOTHING RETURNING event_id` detects duplicate webhooks cleanly **without** throwing a unique violation error (which in PostgreSQL aborts the current transaction block unless wrapped in a `SAVEPOINT`).

### Where in Code
- [`prisma/migrations/`](../prisma/migrations/) and [`prisma/models/payment_attempt.prisma`](../prisma/models/payment_attempt.prisma)
- [`src/payments/payments.repository.ts`](../src/payments/payments.repository.ts) (`insertWebhookEventIfNew`)

---

## ADR-007: `hold_expires_at`, `hold_generation`, and the 2-Minute DB Buffer

### Context
Paid registrations hold a limited tournament seat while the player completes checkout. Naive `PENDING` holds suffer from slot squatting, clock skew, retry-limit lockouts on re-registration, and 3DS latency races.

### Decision
1. **Staggered TTLs (`dbHoldTtl = gatewayHoldTtl + 2 min`):** Gateway checkout closes 2 minutes before our DB hold expires, absorbing normal 3DS / webhook delivery jitter so on-time payers land inside their active hold.
2. **DB-Side Clock (`NOW()`):** Hold deadlines and active-quota checks (`hold_expires_at > NOW()`) evaluate in PostgreSQL to eliminate Node/DB clock skew.
3. **Never `NULL` while `PENDING`:** Early expiry sets `hold_expires_at = NOW()` (not `NULL`) so `hold_expires_at > NOW()` stays unambiguous and index-friendly; `hold_expires_at` is cleared to `NULL` only on terminal states (`PAID`, `WAIVED`, `REFUNDED`).
4. **`hold_generation` Counter + `UNIQUE (registration_id, hold_generation, attempt_number)`:** Re-registering after expiry/refund reuses the single `tournament_registration` row and increments `hold_generation`, giving a fresh 1..3 retry budget, fresh gateway idempotency keys (`checkout:<regId>:<holdGen>:<attempt>`), and stale-job protection in BullMQ `hold-expired` workers.

### Where in Code
- [`src/payments/payments.service.ts`](../src/payments/payments.service.ts) (`computeHoldDeadlines`, `retryPayment`, `handleHoldExpired`)
- [`src/tournaments/tournaments.service.ts`](../src/tournaments/tournaments.service.ts) (`register`)

---

## ADR-008: Prisma ORM vs. Parameterized `$queryRaw` (`Prisma.sql`) & Transaction Scope

### Context
ORMs excel at typed CRUD and migrations, but cannot express PostgreSQL row locks (`FOR NO KEY UPDATE`), `ON CONFLICT DO NOTHING RETURNING`, or window functions (`RANK()`, `ROW_NUMBER()`, `AVG() OVER`, `LAG()`).

### Decision
- **Prisma ORM** for standard CRUD, filtered/paginated lists, and atomic nested writes (without wrapping a single Prisma nested write in a redundant outer `prisma.$transaction(...)`, since Prisma already runs nested writes inside an implicit DB transaction).
- **Explicit `prisma.$transaction(...)`** only when coordinating multiple separate queries, multiple repositories, or `FOR NO KEY UPDATE` locks.
- **Parameterized `Prisma.sql` tagged templates** (`prisma.$queryRaw(Prisma.sql\`...\`)`) for row locks, idempotent webhook inserts, and all 4 analytical queries in `AnalyticsRepository`. `$queryRawUnsafe` and string interpolation are strictly forbidden.

### Where in Code
- [`src/analytics/analytics.repository.ts`](../src/analytics/analytics.repository.ts)
- [`docs/queries.md`](queries.md)

---

## ADR-009: Real-Database Test Isolation (`TRUNCATE ... RESTART IDENTITY CASCADE`)

### Context
Integration tests must exercise real PostgreSQL constraints, triggers, locks, and multi-transaction races (`Promise.all`) while staying fast and deterministic.

### Decision
- Run `prisma migrate deploy` once against a dedicated `testdb` in Jest `globalSetup`.
- Run integration suites serially (`--runInBand`) and wipe state between tests with `TRUNCATE TABLE ... RESTART IDENTITY CASCADE` guarded by `if (process.env.NODE_ENV !== 'test') throw ...`.

### Alternatives Considered & Their Cons
- **Per-test transaction rollback (wrapping each test in `BEGIN ... ROLLBACK`):** Fails to test real multi-transaction concurrency (`Promise.all` with `FOR NO KEY UPDATE` requires multiple independent DB connections/transactions that actually commit!). Also hides `COMMIT`-time deferred constraint behavior.
- **`DROP TABLE` / recreate schema per test:** Orders of magnitude slower than `TRUNCATE` and unnecessarily re-runs DDL.
- **Prisma `deleteMany()` per table:** Slower, requires manual topological ordering to respect `ON DELETE RESTRICT` FKs, and doesn't reset sequences.

### Where in Code
- [`test/helpers/global-setup.ts`](../test/helpers/global-setup.ts), [`test/helpers/truncate.ts`](../test/helpers/truncate.ts)
