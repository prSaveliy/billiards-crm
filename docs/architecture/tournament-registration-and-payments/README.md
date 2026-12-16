# Architecture — Production Tournament Registration & Payment System

> **Status:** Implemented (`PaymentsModule` + `StubPaymentGatewayAdapter` + `StripePaymentGatewayAdapter` + BullMQ queues active).  
> **Diagrams in this directory:**
> - **Sequence Diagrams:**
>   1. [01-happy-path.mmd](sequence/01-happy-path.mmd) ([render](sequence/01-happy-path.png)) — Registration, short-Tx slot hold, out-of-Tx gateway checkout, durable webhook confirmation, and post-commit BullMQ dispatch
>   2. [02-payment-failure-and-retry.mmd](sequence/02-payment-failure-and-retry.mmd) ([render](sequence/02-payment-failure-and-retry.png)) — `charge.failed` handling, prior-session expiry, bounded retry loop (`attempts < 3`, fixed `hold_expires_at`), and BullMQ delayed expiry
>   3. [03-validation-and-edge-cases.mmd](sequence/03-validation-and-edge-cases.mmd) ([render](sequence/03-validation-and-edge-cases.png)) — Validation invariants (`400`/`403`/`409`), existing `PENDING` session reuse/refresh (`hold_generation`), and **late/duplicate-webhook auto-refund reconciliation**
> - **BPMN 2.0 Process Model:**
>   - [model.bpmn](bpmn/model.bpmn) ([render](bpmn/render.png)) — End-to-end 3-pool vertical BPMN 2.0 model (`Player`, `Billiard CRM`, `Payment Gateway`) with decoupled Registration/Hold and Async Webhook flows

---

## 1. Purpose & Production Invariants

Online tournament registration with paid entry fees combines **finite inventory** (`max_participants`), **unreliable external network I/O** (payment gateways), and **at-least-once asynchronous delivery** (webhooks and email). Naive implementations fail in six classic ways:

1. **Phantom-reservation DoS (Slot Squatting):** Counting every unpaid `PENDING` row forever lets an attacker fill all seats without paying.
2. **Webhook-Before-Commit Money Loss:** Returning `200 OK` to the payment gateway *before* committing payment state to PostgreSQL causes permanent lost registrations if the process crashes mid-flight (the gateway stops retrying).
3. **Late-Webhook Overbooking & Unfair Eviction:** A player submits card details near hold expiry and 3DS finishes after another player claimed the last seat. Blindly updating `PENDING → PAID` silently overbooks (`17/16`); counting only `PAID`/`WAIVED` (ignoring other active `PENDING` holds) lets the late payer steal an on-time player's reserved seat.
4. **DB Connection-Pool Exhaustion:** Calling `POST /v1/checkout/sessions` *inside* an open PostgreSQL `BEGIN ... COMMIT` transaction holding a row lock stalls all concurrent registrations for 1–10 seconds per request.
5. **Double Charges & Premature Refund Status:** Creating retry sessions without expiring prior sessions lets users pay twice; ignoring a second `charge.successful` keeps the extra money. Marking a row `REFUNDED` before the refund API succeeds hides failed refunds.
6. **Missing Audit & Refund Trail:** Storing only `payment_status` on `tournament_registration` (or cascade-deleting payment rows when a registration is deleted) destroys `provider_session_id`, `provider_charge_id`, `amount`/`currency`, `hold_generation`, and `provider_event_id`.

This architecture eliminates all six failure modes while integrating directly into our existing **NestJS + Prisma v7 + PostgreSQL 18 + BullMQ + Redis** stack.

---

## 2. Database Schema Additions (Strict 3NF)

The pure domain table `tournament_registration` stays focused on tournament participation (`player_id` XOR `team_id`, `payment_status`, `seed_number`, `final_placement`, `prize_won`, immutable `registered_at`). Two columns on `tournament_registration` and two focused tables are added when implementing the payment phase:

### 2.1 Column Additions on `tournament_registration`
| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `hold_expires_at` | `TIMESTAMPTZ(6)` | `NULL` | Fixed slot-hold expiration `min(now + dbHoldTtl, registration_deadline)` while `PENDING`. Cleared (`NULL`) only once `PAID`/`WAIVED`/`REFUNDED`. Never set to `NULL` while `PENDING` (set to `NOW()` to expire early so `hold_expires_at <= NOW()` remains well-defined in SQL). Preserves `registered_at` untouched. |
| `hold_generation` | `SMALLINT` | `NOT NULL`, `DEFAULT 1`, `CHECK (hold_generation >= 1)` | Monotonic counter incremented each time an expired `PENDING` or `REFUNDED` registration starts a fresh hold window. Scopes retry attempt numbers and gateway idempotency keys cleanly across re-registrations. |

> **Adapter-derived hold TTLs (`gatewayHoldTtl` + 2-minute DB buffer):**  
> Providers enforce different minimum Checkout Session lifetimes (e.g., **Stripe Checkout requires `expires_at >= 30 minutes`**; LiqPay / WayForPay / `stub` support `15 minutes`). Each `PaymentGatewayPort` adapter exposes `minSessionTtlMs` and configures `gatewayHoldTtl = max(configuredTtl, adapter.minSessionTtlMs)` (e.g., `30 min` for Stripe, `15 min` for LiqPay/Stub) and `dbHoldTtl = gatewayHoldTtl + 2 min` (e.g., `32 min` / `17 min`). The 2-minute DB buffer absorbs normal 3DS / network / webhook delivery jitter; late-webhook reconciliation (§4.3) handles extreme delays beyond the buffer.

### 2.2 New Table: `payment_attempt` (1:N from `tournament_registration`)
Tracks every hosted checkout session created for a registration — enabling existing-URL reuse, persistent retry-attempt counting per hold generation across replicas, amount/currency verification, and API refunds.

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `attempt_id` | `UUID` | `PK`, `DEFAULT uuidv7()` | Attempt identifier |
| `registration_id` | `UUID` | `NOT NULL`, `FK → tournament_registration ON DELETE RESTRICT` | Parent registration (`RESTRICT` prevents hard-deleting registrations that have payment history) |
| `hold_generation` | `SMALLINT` | `NOT NULL`, `CHECK (hold_generation >= 1)` | Matches `tournament_registration.hold_generation` at creation time |
| `attempt_number` | `SMALLINT` | `NOT NULL`, `CHECK (attempt_number BETWEEN 1 AND 3)` | Monotonic attempt index (`1..3`) within the current `hold_generation` |
| `provider` | `VARCHAR(32)` | `NOT NULL` | Gateway identifier (`stripe`, `liqpay`, `wayforpay`, `stub`) |
| `provider_session_id` | `VARCHAR(128)` | `UNIQUE`, `NOT NULL` | Gateway checkout session ID |
| `provider_charge_id` | `VARCHAR(128)` | `UNIQUE`, `NULL` | Gateway payment intent / charge ID (populated on success; required for refunds) |
| `checkout_url` | `TEXT` | `NOT NULL` | Hosted checkout URL (returned when reusing an active `PENDING` session) |
| `amount` | `DECIMAL(10,2)` | `NOT NULL`, `CHECK (amount > 0)` | Snapshot of `tournament.entry_fee` at checkout creation |
| `currency` | `CHAR(3)` | `NOT NULL`, `DEFAULT 'UAH'` | ISO-4217 currency code |
| `status` | `payment_attempt_status` | `NOT NULL`, `DEFAULT 'OPEN'` | `OPEN`, `SUCCEEDED`, `FAILED`, `EXPIRED`, `REFUND_PENDING`, `REFUNDED`, `REFUND_FAILED` |
| `failure_reason` | `VARCHAR(255)` | `NULL` | Gateway decline or refund failure code/message |
| `expires_at` | `TIMESTAMPTZ(6)` | `NOT NULL` | Gateway-side checkout expiration (`min(now + gatewayHoldTtl, deadline)`) |
| `created_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ(6)` | `NOT NULL` | Last status update |

- **Unique Constraints & Indexes:** `UNIQUE (registration_id, hold_generation, attempt_number)` (guarantees at most 3 attempts per hold window atomically at the DB level), `idx_payment_attempt_registration_id`, partial index `idx_payment_attempt_reconcile ON payment_attempt(status, updated_at) WHERE status IN ('OPEN', 'REFUND_PENDING')`.

### 2.3 New Table: `webhook_event` (Idempotency Ledger)
Provides strict event-level deduplication for at-least-once webhook deliveries across all normalized payment events (`charge.successful`, `charge.failed`, `charge.refunded`).

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| `event_id` | `UUID` | `PK`, `DEFAULT uuidv7()` | Internal record ID |
| `provider` | `VARCHAR(32)` | `NOT NULL` | Gateway identifier |
| `provider_event_id` | `VARCHAR(128)` | `NOT NULL` | Gateway's unique event ID (e.g. Stripe `evt_...`) |
| `event_type` | `VARCHAR(64)` | `NOT NULL` | Normalized event type (`charge.successful`, `charge.failed`, `charge.refunded`) |
| `registration_id` | `UUID` | `NULL`, `FK → tournament_registration ON DELETE SET NULL` | Related registration (resolved from `payment_attempt.registration_id`, not blindly from payload) |
| `received_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | First receipt timestamp |

- **Unique Constraint:** `UNIQUE (provider, provider_event_id)` — inserted via `INSERT INTO webhook_event (...) ON CONFLICT (provider, provider_event_id) DO NOTHING RETURNING event_id` so duplicates return 0 rows cleanly inside a PostgreSQL transaction without aborting it.

---

## 3. Core Invariants & Quota Math

### 3.1 Active Capacity Quota Query
Inside every serialized capacity check (`SELECT ... FOR NO KEY UPDATE` on `tournament`), active seats are counted as:

```sql
SELECT COUNT(*)::int AS active_count
FROM tournament_registration
WHERE tournament_id = $1::uuid
  AND (
    payment_status IN ('PAID', 'WAIVED')
    OR (payment_status = 'PENDING' AND hold_expires_at > NOW())
  );
```

- Includes **`WAIVED`** entrants (VIP/wildcards still consume a bracket slot) and **unexpired `PENDING`** holds.
- Excludes expired `PENDING` rows (`hold_expires_at <= NOW()`) and `REFUNDED` rows.
- Uses `FOR NO KEY UPDATE` (not `FOR UPDATE`) on `tournament` so concurrent child-table FK checks (`FOR KEY SHARE`) are not unnecessarily blocked while concurrent registrations and webhooks for the same tournament are strictly serialized.
- **Deterministic lock order:** Every transaction that locks `tournament` acquires `SELECT ... FROM tournament ... FOR NO KEY UPDATE` **first**, before writing to `webhook_event`, `tournament_registration`, or `payment_attempt`.

### 3.2 Hold Window, Retry Cap & Deletion Rules
- **Initial hold:** `gatewayExpiresAt = min(NOW() + gatewayHoldTtl, tournament.registration_deadline)` and `holdExpiresAt = min(NOW() + dbHoldTtl, tournament.registration_deadline)` (computed in PostgreSQL to avoid Node/DB clock skew).
- **Retry payment:** Never extends `hold_expires_at`. Requires `attemptsInCurrentGen < 3` **and** `NOW() < min(hold_expires_at - 2m, registration_deadline)` so the new gateway session has a positive remaining window. Before creating a new session, best-effort expire any prior `OPEN` session via `PaymentGatewayPort.expireCheckoutSession(providerSessionId)` and mark it `EXPIRED`.
- **Re-registration after expiry or refund:** If the same player/team calls `POST /api/tournaments/:id/registrations` when their previous row is expired `PENDING` (`hold_expires_at <= NOW()`) or `REFUNDED`, the server locks `tournament`, checks `active_count < max_participants`, and if a seat is available, sets `payment_status = 'PENDING'`, increments `hold_generation`, sets a fresh `hold_expires_at` (keeping `registered_at` immutable), and creates a new `payment_attempt` with `attempt_number = 1` under the new `hold_generation`.
- **Hard delete vs. hold cancellation:** `DELETE /api/tournaments/:id/registrations/:regId` hard-deletes a `PENDING` registration **only when zero `payment_attempt` rows exist** (enforced by `ON DELETE RESTRICT`). Once any `payment_attempt` exists, cancellation expires open sessions at the gateway and sets `hold_expires_at = NOW()` (freeing the seat while preserving the audit & refund trail for any late webhook).

---

## 4. End-to-End Flows

### 4.1 Flow 1 — Happy Path (`sequence/01-happy-path.mmd`)
1. **Auth & Validation (`JwtAuthGuard`, `RolesGuard`, `ThrottlerGuard`):** Validates `Bearer` JWT (`PLAYER`/`DIRECTOR`/`ADMIN`), loads active user (`deleted_at IS NULL`, `token_version` match), extracts `{ userId, role, playerId }`.
2. **Short Transaction 1 (DB only, ~5 ms):**
   - `SELECT ... FROM tournament WHERE tournament_id = $1::uuid FOR NO KEY UPDATE`
   - Verify `tournament_status = 'REGISTRATION_OPEN'` (`400`) and `NOW() <= registration_deadline` (`403 Forbidden`).
   - Query `active_count` and `existing_reg`.
   - If `entry_fee.isZero()`: `INSERT tournament_registration (payment_status = 'PAID', hold_expires_at = NULL)` → **COMMIT** → enqueue BullMQ `tournament-registration` email (`deduplication.id = "tournament-registration:<regId>"`) → return `201 Created { registration }`.
   - If `entry_fee.gt(0)`: `INSERT tournament_registration (payment_status = 'PENDING', hold_generation = 1, hold_expires_at = min(NOW() + dbHoldTtl, deadline))` → **COMMIT** (releasing the PostgreSQL row lock immediately!).
3. **External Gateway Call (OUTSIDE DB Transaction):**
   - Call `PaymentGatewayPort.createCheckoutSession({ registrationId, amount, currency, expiresAt: min(NOW() + gatewayHoldTtl, deadline), idempotencyKey: "checkout:<regId>:1:1" })`.
   - **Failure handling:**
     - On definitive 4xx/5xx gateway rejection: expire the hold (`UPDATE tournament_registration SET hold_expires_at = NOW() WHERE ...`) so the seat is freed immediately and remains eligible for re-registration, then return `502 Bad Gateway`.
     - On network timeout (ambiguous outcome): retry once with the same `idempotencyKey`; if still ambiguous, return `502 Bad Gateway` leaving the hold intact so the user can safely retry/reuse without double-creating sessions.
4. **Short Transaction 2 (Persist Attempt):**
   - `INSERT INTO payment_attempt (registration_id, hold_generation = 1, attempt_number = 1, provider_session_id, checkout_url, amount, currency, status = 'OPEN', expires_at)`.
   - **After commit:** schedule a BullMQ delayed job `registration-hold-expired` (`delay = holdExpiresAtMs - Date.now()`, `jobId = "hold-exp-${regId}-${holdExpiresAtMs}"` — no colons so BullMQ accepts it) that checks if the registration is still `PENDING` at expiry and marks open attempts `EXPIRED`.
   - Return `201 Created { registration, checkoutUrl, holdExpiresAt }`.
5. **Asynchronous Webhook (`POST /api/webhooks/payments`):**
   - Capture raw request bytes (`rawBody: true` in `NestFactory.create` and e2e test bootstrap) and delegate signature verification, replay-window validation (≤ 5 min), and event normalization to `PaymentGatewayPort.verifyAndParseWebhook(rawBody, headers)` (`401 Unauthorized` on invalid signature or stale timestamp).
   - Resolve `payment_attempt` by `provider_session_id` (plus its `registration_id` and `tournament_id`), and verify `event.amount === attempt.amount` and `event.currency === attempt.currency` (`400`/alert on mismatch — never trust unchecked `reg_id` or amount from payload).
   - **Webhook Transaction (Durable Commit BEFORE `200 OK`):**
     1. Lock `tournament` (`SELECT ... FROM tournament WHERE tournament_id = $1::uuid FOR NO KEY UPDATE`) — deterministic lock order.
     2. `INSERT INTO webhook_event (provider, provider_event_id, event_type, registration_id) ON CONFLICT (provider, provider_event_id) DO NOTHING RETURNING event_id`. If 0 rows returned → **COMMIT** and return `200 OK { received: true, alreadyProcessed: true }` immediately with zero side effects.
     3. Determine seat eligibility:
        - **Case A — Valid active hold:** `tournament_status === 'REGISTRATION_OPEN'`, `registration.payment_status === 'PENDING'`, and `registration.hold_expires_at > NOW()` → seat is already counted; proceed to mark `PAID`.
        - **Case B — Late webhook after hold expired:** `tournament_status === 'REGISTRATION_OPEN'`, `NOW() <= registration_deadline`, `registration.payment_status === 'PENDING'`, and `registration.hold_expires_at <= NOW()` → count `other_active_count` (`PAID`, `WAIVED`, and **other** active `PENDING` holds where `hold_expires_at > NOW()` and `tournament_registration_id <> $regId`). If `other_active_count < max_participants`, proceed to mark `PAID`; otherwise route to **Auto-Refund** (§4.3).
        - **Case C — Tournament closed/started OR registration already `PAID`/`WAIVED` (duplicate session charge):** route to **Auto-Refund** (§4.3) — never silently keep a duplicate or post-close charge.
     4. On `PAID`: `UPDATE tournament_registration SET payment_status = 'PAID', hold_expires_at = NULL WHERE tournament_registration_id = $1 AND payment_status = 'PENDING'`; `UPDATE payment_attempt SET status = 'SUCCEEDED', provider_charge_id = $2 WHERE attempt_id = $3`.
     5. **COMMIT.**
   - **Post-Commit Side Effects (Non-Blocking):**
     - Enqueue BullMQ `payment-confirmation` email (`deduplication: { id: "payment-confirmation:<regId>:PAID", ttl: 86_400_000 }`).
   - **Return `200 OK { received: true, processed: true }`** to Payment Gateway.

### 4.2 Flow 2 — Payment Failure, Bounded Retry & Expiry (`sequence/02-payment-failure-and-retry.mmd`)
1. **Webhook `charge.failed`:**
   - Verify signature & parse via `PaymentGatewayPort.verifyAndParseWebhook(rawBody, headers)` (`401` on mismatch).
   - Inside short transaction: `INSERT INTO webhook_event (...) ON CONFLICT DO NOTHING RETURNING event_id` (0 rows → `200 OK { alreadyProcessed: true }`), update matching `payment_attempt` (`status = 'FAILED'`, `failure_reason`), leave `tournament_registration.payment_status = 'PENDING'` and `hold_expires_at` **unchanged**. **COMMIT.**
   - Return `200 OK { received: true, processed: false }` to gateway.
2. **User Clicks "Retry Payment" (`POST /api/tournaments/:id/registrations/:regId/retry-payment`):**
   - Authenticate user & verify ownership (`403`).
   - Load `tournament_registration` + `tournament` + `payment_attempt` rows for current `hold_generation`.
   - Check invariants:
     - `payment_status === 'PENDING'` (`400` if already `PAID`/`WAIVED`/`REFUNDED`).
     - `NOW() < min(hold_expires_at - 2m, registration_deadline)` (`410 Gone` with code `SESSION_EXPIRED` if expired — **never resets `hold_expires_at`**).
     - `attemptsInCurrentGen < 3` (`400 Bad Request` with code `MAX_RETRY_ATTEMPTS_EXCEEDED` if `>= 3`).
   - **Outside DB Transaction:**
     - Best-effort expire any prior `OPEN` `payment_attempt` via `PaymentGatewayPort.expireCheckoutSession(oldSessionId)` and mark it `EXPIRED` in DB so two sessions are not simultaneously payable.
     - Call `PaymentGatewayPort.createCheckoutSession` with `expiresAt = min(hold_expires_at - 2m, registration_deadline)` (clamped to adapter constraints) and `idempotencyKey = "checkout:<regId>:<holdGen>:<nextAttempt>"`.
   - Persist new `payment_attempt` row (`hold_generation`, `attempt_number = nextAttempt`, `status = 'OPEN'`). On concurrent double-click (`P2002` on `(registration_id, hold_generation, attempt_number)`), return the existing attempt row (`200 OK`) cleanly.
   - Return `200 OK { registrationId, checkoutUrl, holdExpiresAt, attempt: nextAttempt }`.
3. **Hold Expiration (BullMQ Delayed Job):**
   - When the delayed job fires at `hold_expires_at`, it checks `tournament_registration.payment_status`:
     - If `PAID`/`WAIVED`/`REFUNDED`: no-op.
     - If still `PENDING` and `hold_expires_at <= NOW()`: marks any `OPEN` `payment_attempt` rows as `EXPIRED` and enqueues a `SESSION_EXPIRED` email/notification (registration stays `PENDING`, automatically excluded from future `active_count` queries).

### 4.3 Flow 3 — Validation Errors, Session Reuse & Auto-Refund Reconciliation (`sequence/03-validation-and-edge-cases.mmd`)
1. **Validation Branches on `POST /api/tournaments/:id/registrations`:**
   - `tournament_status !== 'REGISTRATION_OPEN'` → `400 Bad Request`
   - `NOW() > registration_deadline` → `403 Forbidden` (`REGISTRATION_CLOSED`)
   - `existing_reg.payment_status IN ('PAID', 'WAIVED')` → `409 Conflict` (`DUPLICATE_REGISTRATION`)
   - `existing_reg.payment_status === 'PENDING'` and `hold_expires_at > NOW()` (active hold):
     - If an `OPEN` `payment_attempt` exists for current `hold_generation` → return `200 OK { registration, checkoutUrl: openAttempt.checkout_url, holdExpiresAt }` (zero duplicate gateway calls).
     - If no `OPEN` attempt exists (e.g. crash after Tx1 or previous attempt `FAILED`) and `attemptsInCurrentGen < 3` → create next attempt under current `hold_generation` without extending `hold_expires_at` (`200 OK`); otherwise return `400 MAX_RETRY_ATTEMPTS_EXCEEDED`.
   - `existing_reg.payment_status === 'PENDING'` with `hold_expires_at <= NOW()` (expired hold) **OR** `existing_reg.payment_status === 'REFUNDED'`:
     - If `active_count >= max_participants` → `409 Conflict` (`QUOTA_EXCEEDED`).
     - If slot is available → in Tx 1, set `payment_status = 'PENDING'`, increment `hold_generation = hold_generation + 1`, set `hold_expires_at = min(NOW() + dbHoldTtl, deadline)` (preserving `registered_at`), then create `attempt_number = 1` outside Tx → return `200 OK { registration, checkoutUrl, holdExpiresAt }`.
   - New entrant and `active_count >= max_participants` → `409 Conflict` (`QUOTA_EXCEEDED`).
2. **Late / Duplicate / Post-Close `charge.successful` Webhook Auto-Refund:**
   - Triggered inside the Webhook Transaction whenever:
     - The hold expired and `other_active_count >= max_participants` (respecting other players' active holds so an on-time payer is never evicted), **OR**
     - The tournament is no longer `REGISTRATION_OPEN` / past deadline, **OR**
     - The registration is already `PAID`/`WAIVED` (double-charge on a second session).
   - Inside Webhook Transaction (after locking `tournament` `FOR NO KEY UPDATE`):
     1. Record `webhook_event` via `ON CONFLICT DO NOTHING`.
     2. Update `payment_attempt` to **`status = 'REFUND_PENDING'`**, `provider_charge_id = $chargeId` (never `REFUNDED` before the gateway confirms the refund!).
     3. If the registration is still `PENDING`, clear `hold_expires_at = NOW()` (expired, excluded from capacity). If the registration is already `PAID`/`WAIVED`, leave `tournament_registration` untouched! **COMMIT.**
   - **After commit:** enqueue high-priority BullMQ job `auto-refund-payment` (`attempts: 10`, exponential backoff, `deduplication.id = "refund:<providerChargeId>"`) that calls `PaymentGatewayPort.refundCharge(providerChargeId, idempotencyKey)`.
   - **On refund completion** (worker success or `charge.refunded` webhook): update `payment_attempt.status = 'REFUNDED'` (and set `tournament_registration.payment_status = 'REFUNDED'`, `hold_expires_at = NULL` only if it was not already `PAID`/`WAIVED`), then enqueue the refund explanation email (`payment-confirmation:<regId>:REFUNDED`).
   - **On final worker exhaustion:** mark `payment_attempt.status = 'REFUND_FAILED'` and emit a critical alert log for manual ops intervention.
   - Return `200 OK { received: true, refundQueued: true }` to the payment gateway.

---

## 5. Integration Blueprint with Current NestJS Stack

| Responsibility | Concrete NestJS / Infra Component |
|---|---|
| Raw body capture for webhook verification | `NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true, rawBody: true })` in `src/main.ts` **and** `createNestApplication({ rawBody: true })` in e2e test setup |
| Gateway abstraction | `PaymentGatewayPort` interface + injectable provider token (`StripeGatewayAdapter` / `LiqPayGatewayAdapter` / `WayForPayGatewayAdapter` / `StubPaymentGatewayAdapter`). Each adapter owns `minSessionTtlMs`, `verifyAndParseWebhook(rawBody, headers)`, `createCheckoutSession(...)`, `expireCheckoutSession(...)`, and `refundCharge(...)`. |
| Webhook endpoint | `POST /api/webhooks/payments` (`@Public()`, `@SkipThrottle()`, `RawBodyRequest<Request>`) |
| Delayed expiry timer | Existing `@nestjs/bullmq` + Redis (`payment-holds` queue with delayed jobs, `jobId = "hold-exp-${regId}-${holdExpiresAtMs}"`) |
| Post-commit emails | Existing `EmailQueueService` with BullMQ `deduplication: { id, ttl: 86_400_000 }` |
| Refund retries | BullMQ `payment-refunds` queue (`attempts: 10`, exponential backoff, dead-letter alert + `REFUND_FAILED` status on final failure) |
| Reconciliation sweeper | BullMQ Job Scheduler (same pattern as `TokenCleanupModule`) sweeping **both** `OPEN` attempts past `expires_at + 10 min` (query gateway status) **and** `REFUND_PENDING` attempts older than `5 min` (re-enqueue `auto-refund-payment` in case Redis was down after DB commit) |
| Env config | `PAYMENT_PROVIDER` (`stub` \| `stripe` \| `liqpay` \| `wayforpay`), `PAYMENT_API_KEY`, `PAYMENT_WEBHOOK_SECRET` (required ≥ 32 bytes whenever `PAYMENT_PROVIDER !== 'stub'`; never silently fall back in `development`) validated in `src/config/env.validation.ts` |

---

## 6. Security & Failure Recovery Checklist
- **Adapter-native signature & replay verification:** Always verify over exact `req.rawBody` bytes using `crypto.timingSafeEqual` inside the active `PaymentGatewayPort` adapter; reject missing/stale timestamps (> 5 min) where supported by the provider, and rely on `webhook_event` `UNIQUE (provider, provider_event_id)` for strict replay/duplicate deduplication.
- **Amount, currency & session integrity:** Always look up `payment_attempt` by `provider_session_id` and assert `event.amount === attempt.amount` and `event.currency === attempt.currency` before mutating registration state.
- **Secrets & logs:** Never log raw card data (Hosted Checkout — PCI-DSS SAQ A), never log `PAYMENT_API_KEY` or `PAYMENT_WEBHOOK_SECRET`, mask recipient emails in logs.
- **No external calls in DB transactions:** Every `PaymentGatewayPort.*` call (`createCheckoutSession`, `expireCheckoutSession`, `refundCharge`) happens *outside* `prisma.$transaction(...)`.
- **No `200 OK` before DB commit:** Webhook handlers commit PostgreSQL state (`webhook_event` + `tournament_registration` + `payment_attempt`) *before* acknowledging `200 OK`.
- **Audit preservation:** `payment_attempt` uses `ON DELETE RESTRICT`; registrations with payment attempts are never hard-deleted.
- **Durable refund recovery:** `REFUND_PENDING` is committed inside the webhook transaction, and the reconciliation sweeper re-enqueues any stuck `REFUND_PENDING` row so a transient Redis outage can never drop a refund.


---

## 7. Local Stripe Test Mode Setup

To run the payment flow end-to-end against **Stripe Test Mode**:

1. Copy your **Secret key** (`sk_test_...`) from **Stripe Dashboard → Developers → API keys** (in Test mode / Sandbox).
2. Forward webhooks to your local API with the [Stripe CLI](https://docs.stripe.com/stripe-cli):
   ```bash
   stripe login
   stripe listen --forward-to http://localhost:3000/api/webhooks/payments
   ```
3. Set these variables in your local `.env`:
   ```env
   PAYMENT_PROVIDER=stripe
   PAYMENT_API_KEY=sk_test_...
   PAYMENT_WEBHOOK_SECRET=whsec_...   # printed by `stripe listen`
   PAYMENT_HOLD_TTL_MINUTES=30
   PAYMENT_CURRENCY=UAH
   ```
4. Register for a paid tournament (`POST /api/tournaments/:id/registrations`), open the returned `checkoutUrl`, and pay with Stripe test card `4242 4242 4242 4242` (or `4000 0000 0000 0002` to test decline).
