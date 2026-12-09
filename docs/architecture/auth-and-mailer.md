# Architecture — Auth, RBAC & Mailer (`AuthModule`, `MailerModule`)

## 1. Schema Scope
- `users` (`user_id` UUIDv4, `role user_role DEFAULT 'PLAYER'`, `email_verified_at`, `deleted_at`, `updated_at`)
- `player` (`player_id` UUIDv4, `person_id` FK → `users.user_id`) — auto-created on registration
- `refresh_token` (`token_id` UUIDv4, `user_id` FK, `token_hash VARCHAR(64) UNIQUE`, `expires_at`, `created_at`) — stateful JWT sessions
- `auth_token` (`token_id` UUIDv4, `user_id` FK, `type auth_token_type`, `token_hash VARCHAR(64) UNIQUE`, `expires_at`, `used_at`, `created_at`) — single-use email verification & password reset tokens

---

## 2. JWT Payloads & Cookie Strategy
- **Access JWT** (JSON body `{ accessToken }`, TTL `15m`, signed with `JWT_ACCESS_SECRET` ≥ 32 bytes):
  ```json
  { "sub": "a3f1c2d4-5b6e-4f7a-8b9c-0d1e2f3a4b5c", "email": "player@club.com", "role": "PLAYER", "type": "access", "iat": 1733250000, "exp": 1733250900 }
  ```
- **Refresh JWT** (`HttpOnly` cookie `refresh_token`, `Path=/api/auth`, `SameSite=Strict`, `Secure=COOKIE_SECURE`, TTL `7d`, signed with `JWT_REFRESH_SECRET` ≥ 32 bytes):
  ```json
  { "sub": "a3f1c2d4-5b6e-4f7a-8b9c-0d1e2f3a4b5c", "jti": "uuid-v4", "type": "refresh", "iat": 1733250000, "exp": 1733854800 }
  ```
- **Stateful storage:** `SHA-256(refreshToken)` stored in `refresh_token`.
- **Per-request user lookup:** `JwtAuthGuard` verifies the access JWT, loads the user from `users` (`WHERE user_id = sub AND deleted_at IS NULL`), and attaches `{ userId, email, role, playerId }` to `request.user`. Soft-deleted users and role changes take effect immediately.
- **Global guards:** Registered as `JwtAuthGuard` + `{ provide: APP_GUARD, useExisting: JwtAuthGuard }` and `RolesGuard` + `{ provide: APP_GUARD, useExisting: RolesGuard }`. Unauthenticated endpoints are explicitly marked `@Public()`.

---

## 3. Endpoints & Transaction Flows

| Method & Route | Auth | Status | Behavior |
|---|---|---|---|
| `POST /api/auth/register` | `@Public()` | `201` | **[Complex Create #1]** `$transaction`: validates unique email & DOB, hashes password (`bcrypt`/`scrypt`), inserts `users` (`email_verified_at = null`) + linked `player` profile + `auth_token` (`EMAIL_VERIFICATION`, 24h TTL). **After commit:** sends confirmation email via `MailerService`. |
| `POST /api/auth/verify-email` | `@Public()` | `200` | Validates `SHA-256(token)` in `auth_token` (`EMAIL_VERIFICATION`, `used_at IS NULL`, `expires_at > NOW()`). Inside `$transaction`: sets `users.email_verified_at = NOW()` and `auth_token.used_at = NOW()`. |
| `POST /api/auth/resend-verification` | `@Public()` | `200` | If active user exists with `email_verified_at IS NULL`, invalidates prior unused verification tokens, inserts new `auth_token`, and emails it. Always returns `200` to prevent email enumeration. |
| `POST /api/auth/login` | `@Public()` | `200` | **Timing-safe:** always verifies password against a precomputed dummy hash when user is missing or soft-deleted before throwing `401`. Rejects unverified users (`email_verified_at IS NULL`) with `403 Forbidden`. Inserts `refresh_token` row, sets `HttpOnly` cookie, returns `{ accessToken, user }`. |
| `POST /api/auth/refresh` | `@Public()` | `200` | Reads `refresh_token` cookie, verifies JWT signature & `type === 'refresh'`, checks `token_hash` exists & `expires_at > NOW()` & user active (else clears cookie and throws `401`). Inside `$transaction`: deletes old `refresh_token` row and inserts a new rotated row; sets new `HttpOnly` cookie and returns `{ accessToken }`. |
| `POST /api/auth/logout` | `@Public()` | `200` | Reads `refresh_token` cookie (if present), deletes matching `token_hash` row from `refresh_token`, clears cookie. |
| `POST /api/auth/logout-all` | Auth | `200` | Deletes all `refresh_token` rows for `currentUser.userId` and clears cookie. |
| `POST /api/auth/forgot-password` | `@Public()` | `200` | If active user exists, creates `auth_token` (`PASSWORD_RESET`, 1h TTL) and emails reset token. Always returns `200` to prevent email enumeration. |
| `POST /api/auth/reset-password` | `@Public()` | `200` | Validates `PASSWORD_RESET` token (`used_at IS NULL`, `expires_at > NOW()`). Inside `$transaction`: updates `users.password_hash`, sets `auth_token.used_at = NOW()`, and deletes **all** `refresh_token` rows for that user. |
| `POST /api/auth/change-password` | Auth | `200` | Verifies `currentPassword` against `users.password_hash` (`401` if wrong), validates new password (8–72 chars). Inside `$transaction`: updates `users.password_hash` and deletes all `refresh_token` rows for `currentUser.userId` (except the current session if cookie matches, or forces re-login on other devices). |

### Security Controls
- **Password hashing & policy:** `bcrypt` (`BCRYPT_ROUNDS=12` in dev/prod, `4` in `.env.test`), automatic unique random salt embedded in `password_hash`, DTO validation `@MinLength(8)` & `@MaxLength(72)`.
- **Verification & reset tokens:** `crypto.randomBytes(32).toString('hex')` (64-char hex), persisted as `SHA-256(token)` in `auth_token`.
- **Rate limiting (`@nestjs/throttler`):** Stricter per-IP limits on public auth endpoints (`POST /api/auth/login`, `register`, `forgot-password`, `resend-verification`), with `/health` and `/ready` excluded via `@SkipThrottle()`.

---

## 4. Mailer Architecture (`MailerModule`)
- Wraps `nodemailer` using `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`.
- **Development (Docker):** Connects to `mailpit:1025` (`axllent/mailpit` container) with web inbox at `http://localhost:8025`.
- **Production:** Points to any real SMTP provider via env vars with zero code changes.
- **Tests (`NODE_ENV=test`):** Overridden with an in-memory spy `MailerService` so integration tests run fast and assert exact dispatched tokens/recipients.
- **Dispatch rule:** Never send emails inside a `prisma.$transaction(...)` — always dispatch **after** the transaction commits.
- **Email templates:**
  1. Email verification (`auth`)
  2. Password reset (`auth`)
  3. Tournament registration confirmation (`tournaments`)
  4. Tournament payment confirmation (`tournaments`)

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
