# Architecture — Users, Players & Teams (`UsersModule`, `PlayersModule`, `TeamsModule`)

## 1. Schema Scope
- `users` (`user_id` UUIDv4, `first_name`, `last_name`, `email`, `date_of_birth`, `role`, `token_version`, `email_verified_at`, `created_at`, `updated_at`, `deleted_at`)
- `refresh_session` (`session_id`, `user_id`, `revoked_at`) — revoked on user soft-delete
- `player` (`player_id` UUIDv4, `person_id` FK → `users.user_id`, `rating` `CHECK (>= 0)`, `sports_title`, `created_at`, `updated_at`)
- `team` (`team_id` UUIDv7, `team_name` `UNIQUE CHECK (length(trim(team_name)) > 0)`, `captain_id` FK → `player.player_id ON DELETE RESTRICT`, `created_at`, `updated_at`)
- `team_member` (composite PK `(team_id, player_id)`, `joined_at`, `ON DELETE CASCADE` on both FKs)

---

## 2. Shared Pagination Contract (`src/common/dto/pagination.dto.ts`)
All list endpoints across domain modules share one pagination query/response convention:

- **Query (`PaginationQueryDto`):**
  - `page` — integer `>= 1`, default `1`
  - `limit` — integer `1..100`, default `20`
  - `sortOrder` — `'asc' | 'desc'`, default `'desc'`
  - Feature-specific query DTOs extend `PaginationQueryDto` with their own filter fields and an explicit `sortBy` whitelist enum (never passing raw user strings to `ORDER BY`).
- **Response (`PaginatedResponseDto<T>`):**
  ```json
  {
    "data": [],
    "meta": {
      "total": 42,
      "page": 1,
      "limit": 20,
      "totalPages": 3
    }
  }
  ```

---

## 3. Endpoints & Transaction Flows

### 3.1 `UsersModule` (`src/users/`)

`UsersRepository` also continues to expose `findActiveAuthUser(userId)` for `JwtAuthGuard`.

| Method & Route | Auth / Role | Status | Behavior |
|---|---|---|---|
| `GET /api/users/me` | Authenticated | `200` | Returns the active user's profile (`userId`, `firstName`, `lastName`, `email`, `dateOfBirth`, `role`, `emailVerifiedAt`, `createdAt`, `player: { playerId, rating, sportsTitle }`). Never exposes `password_hash` or `token_version`. |
| `PATCH /api/users/me` | Authenticated | `200` | Updates optional `firstName` (`1..100`), `lastName` (`1..100`), and/or `dateOfBirth` (`1900-01-01`..today). Uses `@ValidateIf((_, v) => v !== undefined)` so explicit `null` is rejected with `400`. |
| `DELETE /api/users/me` | Authenticated | `204` | **[Soft Delete]** Inside `prisma.$transaction`: sets `users.deleted_at = NOW()`, increments `users.token_version`, and revokes all active `refresh_session` rows (`revoked_at = NOW()`). Clears the `refresh_token` cookie. Existing access/refresh tokens immediately fail on next request; historical `player` / `match_participant` / `tournament_registration` records remain intact for analytics. |
| `PATCH /api/users/:id/role` | `ADMIN` | `200` | Updates `users.role` (`PLAYER` \| `DIRECTOR` \| `ADMIN`) for an active user (`deleted_at IS NULL`). Returns `400` if `id === currentUser.userId` (prevents self-demotion) and `404` if user does not exist or is soft-deleted. |
| `DELETE /api/users/:id` | `ADMIN` | `204` | **[Soft Delete]** Same transactional soft-delete + `token_version` increment + `refresh_session` revocation as `/me` for a target active user. Returns `400` if `id === currentUser.userId` (use `/me` for self-deactivation) and `404` if missing or already soft-deleted. |

> **Route ordering:** Static routes (`me`) are declared before parameterized routes (`:id`).

---

### 3.2 `PlayersModule` (`src/players/`)

| Method & Route | Auth / Role | Status | Behavior |
|---|---|---|---|
| `GET /api/players` | `@Public()` | `200` | **[Simple SELECT]** Filtered (`sportsTitle`, `minRating`, `maxRating`, `search` case-insensitive substring on `users.first_name` / `users.last_name`), joined with `users` (`deleted_at IS NULL`), sorted by whitelisted `sortBy` (`rating` [NULLS LAST on `desc`], `createdAt`, `lastName`), paginated (`LIMIT`/`OFFSET`). |
| `GET /api/players/:id` | `@Public()` | `200` | Returns player profile (`playerId`, `userId`, `firstName`, `lastName`, `rating`, `sportsTitle`, `createdAt`, `teams: [{ teamId, teamName, isCaptain, joinedAt }]`). Returns `404` if missing or linked user is soft-deleted. |
| `PATCH /api/players/:id` | `DIRECTOR`, `ADMIN` | `200` | Updates `rating` (`int >= 0` or `null` to clear rating) and/or `sportsTitle` (`sports_title` enum) for an active player (`users.deleted_at IS NULL`). Returns `404` if missing or soft-deleted. |

---

### 3.3 `TeamsModule` (`src/teams/`)

| Method & Route | Auth / Role | Status | Behavior |
|---|---|---|---|
| `GET /api/teams` | `@Public()` | `200` | **[Simple SELECT]** Filtered (`search` case-insensitive substring on `team_name`, `captainId`), joined with captain (`player` → `users`) and active member count, sorted by whitelisted `sortBy` (`createdAt`, `teamName`), paginated (`LIMIT`/`OFFSET`). |
| `GET /api/teams/:id` | `@Public()` | `200` | Returns team details (`teamId`, `teamName`, `captain`, `members` with active `users.deleted_at IS NULL`, `createdAt`). Returns `404` if not found. |
| `POST /api/teams` | Authenticated | `201` | **[Complex Create]** Single atomic Prisma nested write: trims and validates `teamName` (`1..100`, non-blank), requires `currentUser.playerId` (`400` if absent), creates `team` (`captain_id = currentUser.playerId`) and inserts the captain into `team_member` in one atomic operation. Duplicate `team_name` maps `P2002` → `409 Conflict`. |
| `POST /api/teams/:id/members` | Captain or `ADMIN` | `201` | Verifies team exists (`404`), checks `team.captain_id === currentUser.playerId \|\| currentUser.role === 'ADMIN'` (`403`), verifies target `playerId` exists with `users.deleted_at IS NULL` (`404`), and inserts `team_member`. Duplicate membership maps `P2002` → `409 Conflict`. |
| `DELETE /api/teams/:id/members/:playerId` | Captain or `ADMIN` | `204` | Verifies team exists (`404`) and ownership (`403`), rejects removing `team.captain_id` (`400 Bad Request`), and hard-deletes the `team_member` row (`404` if player is not a member). |

---

## 4. Validation & Error Semantics
- **UUID params:** All `:id` and `:playerId` route params validated with `ParseUUIDPipe` (`400 Bad Request` on malformed UUIDs).
- **Empty PATCH body:** `PATCH /api/users/me` and `PATCH /api/players/:id` reject requests with no updatable fields supplied (`400 Bad Request`).
- **Date of birth:** Validated against `1900-01-01` .. current UTC date in the service (matching `chk_user_dob`).
- **Soft-delete isolation:** Regular `GET` endpoints exclude soft-deleted users (`deleted_at IS NULL`), while historical match/tournament analytics retain them.

---

## 5. Verification & Test Coverage Plan
- **Unit tests:**
  - `users.service.spec.ts` — profile update DOB bounds, soft-delete transaction order (delete + `token_version` bump + session revoke), admin self-demotion/self-delete guards.
  - `players.service.spec.ts` — filter/sort mapping, `minRating > maxRating` rejection, `404` on soft-deleted player.
  - `teams.service.spec.ts` — nested write creation, captain-vs-admin ownership checks, captain removal guard.
- **Integration tests (`test/integration/users-players-teams.integration.spec.ts`):**
  - `GET/PATCH /api/users/me`, `DELETE /api/users/me` immediately invalidating both access JWT and refresh cookie, `PATCH /api/users/:id/role` & `DELETE /api/users/:id` RBAC enforcement (`403` for non-admin, `400` on self-demotion).
  - `GET /api/players` filtering (`sportsTitle`, rating range, `search`), sorting, pagination, excluding soft-deleted users; `PATCH /api/players/:id` RBAC (`DIRECTOR`/`ADMIN` allowed, `PLAYER` → `403`).
  - `POST /api/teams` creating both `team` and captain's `team_member` row atomically, duplicate `teamName` → `409`, `POST/DELETE /api/teams/:id/members` ownership (`captain` & `ADMIN` allowed, other `PLAYER` → `403`, duplicate member → `409`, removing captain → `400`).
