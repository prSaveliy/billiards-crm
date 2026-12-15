# Architecture — Auth, RBAC & Mailer (`AuthModule`, `MailerModule`, `TokenCleanupModule`)

## 1. Schema Scope
- `users` (`user_id` UUIDv4, `role user_role DEFAULT 'PLAYER'`, `token_version INT DEFAULT 0 CHECK (>= 0)`, `email_verified_at`, `deleted_at`, `updated_at`)
- `player` (`player_id` UUIDv4, `person_id` FK → `users.user_id`) — auto-created on registration
- `refresh_session` (`session_id` UUIDv4, `user_id` FK → `users`, `created_at`, `revoked_at`, `CHECK (revoked_at IS NULL OR revoked_at >= created_at)`) — login session / token family (strict 3NF)
- `refresh_token` (`token_id` UUIDv4, `session_id` FK → `refresh_session ON DELETE CASCADE`, `token_hash VARCHAR(64) UNIQUE`, `expires_at` indexed, `revoked_at`, `created_at`) — rotated stateful refresh tokens
- `auth_token` (`token_id` UUIDv4, `user_id` FK, `type auth_token_type`, `token_hash VARCHAR(64) UNIQUE`, `expires_at` indexed, `used_at`, `created_at`) — single-use email verification & password reset tokens

---

## 2. JWT Payloads, Algorithm Pinning & Cookie Strategy
- **Algorithm & claims pinning:** All JWTs are explicitly signed with `HS256` and verified with `algorithms: ['HS256']`, `issuer: JWT_ISSUER`, and `audience: JWT_AUDIENCE`.
- **Access JWT** (JSON body `{ accessToken }`, TTL `15m`, signed with `JWT_ACCESS_SECRET` ≥ 32 bytes):
  ```json
  { "sub": "a3f1c2d4-5b6e-4f7a-8b9c-0d1e2f3a4b5c", "email": "player@club.com", "role": "PLAYER", "ver": 0, "type": "access", "iss": "billiard-crm-api", "aud": "billiard-crm-client", "iat": 1733250000, "exp": 1733250900 }
  ```
- **Refresh JWT** (`HttpOnly` cookie `refresh_token`, `Path=/api/auth`, `SameSite=Strict`, `Secure=COOKIE_SECURE` [defaults `true` in prod, `false` in dev/test; prod fails boot if `false`], TTL `7d`, signed with `JWT_REFRESH_SECRET` ≥ 32 bytes):
  ```json
  { "sub": "a3f1c2d4-5b6e-4f7a-8b9c-0d1e2f3a4b5c", "jti": "uuid-v4", "type": "refresh", "iss": "billiard-crm-api", "aud": "billiard-crm-client", "iat": 1733250000, "exp": 1733854800 }
  ```
- **Stateful storage:** `SHA-256(refreshToken)` stored in `refresh_token` linked to its parent `refresh_session`.
- **Per-request user lookup:** `JwtAuthGuard` verifies the access JWT, loads the active user via `UsersRepository.findActiveAuthUser(sub)` (`WHERE user_id = sub AND deleted_at IS NULL`), verifies `payload.ver === user.token_version`, and attaches `{ userId, email, role, playerId }` to `request.user`. Soft-deletes, role changes, and password/session resets take effect immediately.
- **Global guard execution order:**
  1. `ThrottlerGuard` (`APP_GUARD` via `useExisting`) — runs **before** authentication so unauthenticated/invalid-token floods are rate-limited before touching JWT verification or PostgreSQL.
  2. `JwtAuthGuard` (`APP_GUARD` via `useExisting`) — skipped on `@Public()` routes.
  3. `RolesGuard` (`APP_GUARD` via `useExisting`).

---

## 3. Endpoints & Transaction Flows

| Method & Route | Auth | Throttle | Status | Behavior |
|---|---|---|---|---|
| `POST /api/auth/register` | `@Public()` | `10/min` | `201` | **[Complex Create #1]** Single atomic Prisma nested write: validates unique email & DOB, hashes password (`bcrypt`), inserts `users` (`email_verified_at = null`) + linked `player` + `auth_token` (`EMAIL_VERIFICATION`, 24h TTL). **After commit:** enqueues verification email via `EmailQueueService`. |
| `POST /api/auth/verify-email` | `@Public()` | `5/min` | `200` | Validates `SHA-256(token)` in `auth_token` (`EMAIL_VERIFICATION`, `used_at IS NULL`, `expires_at > NOW()`, `users.deleted_at IS NULL`). Inside `$transaction`: atomically consumes token via conditional `updateMany` (`count === 1`) before setting `users.email_verified_at = NOW()`. |
| `POST /api/auth/resend-verification` | `@Public()` | `5/min` | `200` | If active user exists with `email_verified_at IS NULL`, invalidates prior unused verification tokens, inserts new `auth_token`, and enqueues verification email. Always returns `200` to prevent email enumeration. |
| `POST /api/auth/login` | `@Public()` | `10/min` | `200` | **Timing-safe:** always verifies password against a precomputed dummy hash when user is missing or soft-deleted before throwing `401`. Rejects unverified users (`email_verified_at IS NULL`) with `403`. Creates a new `refresh_session` + initial `refresh_token` in a nested write, sets `HttpOnly` cookie, returns `{ accessToken, user }`. |
| `POST /api/auth/refresh` | `@Public()` | `20/min` | `200` | Reads `refresh_token` cookie, verifies JWT (`HS256`, `iss`, `aud`, `type === 'refresh'`), loads `refresh_token` with `refresh_session`. Atomically marks old token `revoked_at = NOW()` (`WHERE token_id = $1 AND revoked_at IS NULL`) and creates successor in the same `session_id`. **Reuse detection + grace window (`REFRESH_REUSE_GRACE_MS`, default `5000` ms):** replay within grace window returns `401` without revoking the session or clearing the cookie (protects concurrent tabs); replay after grace window revokes the `refresh_session` (`revoked_at = NOW()`), logs a security warning, clears the cookie, and returns `401`. |
| `POST /api/auth/logout` | `@Public()` | Global | `200` | Reads `refresh_token` cookie (if present), revokes the matching `refresh_session` (`revoked_at = NOW()`), clears cookie. |
| `POST /api/auth/logout-all` | Auth | Global | `200` | Inside `$transaction`: revokes all `refresh_session` rows for `currentUser.userId` and increments `users.token_version` (immediately invalidating all active access tokens); clears cookie. |
| `POST /api/auth/forgot-password` | `@Public()` | `5/min` | `200` | If active user exists, replaces unused `PASSWORD_RESET` token (1h TTL) and enqueues reset email. Always returns `200` to prevent email enumeration. |
| `POST /api/auth/reset-password` | `@Public()` | `5/min` | `200` | Validates `PASSWORD_RESET` token (`used_at IS NULL`, `expires_at > NOW()`, `users.deleted_at IS NULL`). Inside `$transaction`: atomically consumes token (`updateMany`), updates `users.password_hash`, increments `users.token_version`, and revokes **all** `refresh_session` rows. |
| `POST /api/auth/change-password` | Auth | `5/min` | `200` | Verifies `currentPassword` (`401` if wrong). Inside `$transaction`: updates `users.password_hash`, increments `users.token_version`, and revokes all other `refresh_session` rows (keeping the current session's cookie if present). |

### Security Controls
- **Password hashing & policy:** `bcrypt` (`BCRYPT_ROUNDS=12` in dev/prod, `4` in test), DTO validation `@MinLength(8)`, `@MaxLength(72)`, and `@MaxBytes(72)` (prevents silent UTF-8 truncation by `bcrypt` on multi-byte characters).
- **Verification & reset tokens:** `crypto.randomBytes(32).toString('hex')` (64-char hex), persisted as `SHA-256(token)` in `auth_token`.
- **Rate limiting (`@nestjs/throttler` + `RedisThrottlerStorage`):** Backed by Redis (`ioredis`) using an atomic Sliding Window Log Lua script in dev/prod (fail-open on Redis error, automatic in-memory fallback in `NODE_ENV=test`). Global default `100/min`, stricter per-IP limits on auth endpoints, `/health` and `/ready` excluded via `@SkipThrottle()`.
- **Scheduled token cleanup (`TokenCleanupModule`):** Registers an hourly BullMQ Job Scheduler (`0 * * * *`, disabled when `TOKEN_CLEANUP_ENABLED=false` in tests) that deletes expired `refresh_token` and `auth_token` rows (`expires_at < now() - interval '1 day'`) and empty `refresh_session` rows in 1,000-row batches via `Prisma.sql`. Revoked-but-unexpired `refresh_token` rows are retained until expiry so reuse detection remains effective.

---

## 4. Mailer & Background Queue Architecture (`MailerModule`)
- **Producer (`EmailQueueService`):** Enqueues typed jobs (`verify-email`, `reset-password`, `tournament-registration`, `payment-confirmation`) onto the BullMQ `email` queue in Redis (`attempts: 5`, exponential backoff `30s`, `removeOnComplete: true`, 24h `removeOnFail` retention). Wraps `queue.add(...)` in `try/catch` so a transient Redis outage after PostgreSQL commits logs the error without failing the HTTP response.
- **Worker (`EmailProcessor`):** In-process BullMQ `WorkerHost` (`concurrency: 5`) delegating to `MailerService`, with structured `@OnWorkerEvent('failed')` logging (no raw tokens or unmasked emails).
- **SMTP Transport (`MailerService`):** Wraps `nodemailer` with explicit timeouts (`connectionTimeout: 5_000`, `greetingTimeout: 5_000`, `socketTimeout: 10_000` — worst-case 20s, below BullMQ's 30s lock duration). Verification and reset links target `${FRONTEND_URL}/verify-email?token=…` and `${FRONTEND_URL}/reset-password?token=…` while keeping the raw token in the email body for Swagger/CLI testing. Recipient addresses are masked (`p***@domain`) in logs.
- **Development (Docker):** Connects to `mailpit:1025` (`axllent/mailpit:v1.24`) with web inbox at `http://localhost:8025` and `redis:6379` (`redis:7-alpine`, AOF enabled).
- **Tests (`NODE_ENV=test`):** `EmailQueueService` is overridden with `InMemoryMailerSpy` and BullMQ connections are skipped so `test:e2e` runs fast and Redis-free.
- **Dispatch rule:** Never enqueue/send emails inside a `prisma.$transaction(...)` — always dispatch **after** the transaction commits.

### Future Integration Contracts (Upcoming Domain Modules)
When implementing the `tournaments` / payments module, wire the following email-deduplication safeguards:

1. **Payment Confirmation Webhook (`tournaments` / payments module — high priority):**
   - Payment gateways deliver webhooks at-least-once; duplicate `"Payment confirmed"` receipts cause users to believe they were double-charged.
   - Verify webhook signature, then guard the DB transition atomically (`UPDATE tournament_registration SET payment_status = 'PAID' WHERE tournament_registration_id = $1 AND payment_status = 'PENDING'`, plus a `UNIQUE` `provider_event_id` record where applicable).
   - Enqueue `payment-confirmation` **only** when `count === 1`, and still return `200 OK` on `count === 0` so the gateway stops retrying.
   - Pass BullMQ Throttle-mode deduplication on `EmailQueueService`: `deduplication: { id: "payment-confirmation:<regId>:<status>", ttl: 24 * 60 * 60 * 1000 }` as a queue-layer safety net (preserved even with `removeOnComplete: true`).
2. **Tournament Registration Email (`POST /api/tournaments/:id/registrations`):**
   - Duplicate HTTP `POST`s are blocked by PostgreSQL `UNIQUE (tournament_id, player_id)` / `UNIQUE (tournament_id, team_id)` (`409 Conflict`).
   - Pass BullMQ `deduplication: { id: "tournament-registration:<regId>", ttl: 24 * 60 * 60 * 1000 }` to prevent duplicate enqueues on producer/Redis retries.

> [!NOTE]
> **Potential production migration to an HTTP Email API (e.g., Resend):**
> `nodemailer` over SMTP works well for local development (Mailpit) and coursework, but SMTP has no delivery-level idempotency: if `EmailProcessor` crashes or times out *after* the SMTP server accepts a message and *before* BullMQ marks the job complete, BullMQ retries the same job and sends a duplicate email (BullMQ `deduplication.id` only guards against duplicate *enqueues*, not retries of an existing job). Migrating production delivery to an HTTP email API such as **Resend** would allow passing an `Idempotency-Key` header (e.g., `payment-confirmation:<regId>:<status>`) so the provider deduplicates worker retries end-to-end—particularly valuable for payment receipts—while also avoiding outbound SMTP port/connection issues and adding delivery/bounce webhooks. Because `EmailProcessor` isolates transport calls behind `MailerService`, this swap would only touch `MailerService` while keeping Mailpit for local dev.

---

## 5. RBAC & Ownership Matrix

| Domain / Action | Public | `PLAYER` | `DIRECTOR` | `ADMIN` | Ownership Rule |
|---|---|---|---|---|---|
| `GET /health`, `GET /ready`, `/api/docs` | Yes | Yes | Yes | Yes | — |
| Public auth routes (`register`, `verify-email`, `login`, `refresh`, `logout`, `forgot/reset-password`) | Yes | Yes | Yes | Yes | — |
| Read endpoints (`GET /api/clubs`, `/tournaments`, `/players`, `/teams`, `/matches`, `/sponsors`, `/analytics/*`) | Yes | Yes | Yes | Yes | Excludes soft-deleted users |
| `GET/PATCH/DELETE /api/users/me` | No | Self | Self | Self | Own account |
| `PATCH /api/users/:id/role`, `DELETE /api/users/:id` | No | No | No | Yes | Admin only |
| `POST/PATCH /api/clubs`, `/clubs/:id/tables`, `/sponsors`, `/players/:id` | No | No | Yes | Yes | Director or Admin |
| `POST /api/teams` | No | Yes | Yes | Yes | Creator becomes `captain_id` |
| `POST/DELETE /api/teams/:id/members` | No | Captain | Captain | Yes | `team.captain_id === req.user.playerId` or `ADMIN` |
| `POST /api/tournaments` | No | No | Yes | Yes | Creator becomes `director_id` |
| `PATCH /api/tournaments/:id`, `status`, `registrations/:regId/payment`, `matches/*`, `DELETE /api/matches/:id` | No | No | Owner | Yes | `tournament.director_id === req.user.userId` or `ADMIN` |
| `POST /api/tournaments/:id/registrations` | No | Self/Team | Yes | Yes | Self (`playerId`) or team captain (`teamId`) |
| `DELETE /api/tournaments/:id/registrations/:regId` | No | Owner | Owner | Yes | Only when `payment_status === 'PENDING'` |
