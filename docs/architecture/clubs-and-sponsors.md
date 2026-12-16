# Architecture — Clubs, Billiard Tables & Sponsors (`ClubsModule`, `SponsorsModule`)

## 1. Schema Scope
- `club` (`club_id` UUIDv7, `club_name` `VARCHAR(100)`, `city` `VARCHAR(100)`, `address` `VARCHAR(200)`, `is_active` `BOOLEAN DEFAULT true`, `created_at`, `updated_at`)
- `billiard_table` (`table_id` UUIDv7, `club_id` FK → `club.club_id ON DELETE CASCADE`, `table_number` `SMALLINT CHECK (> 0)`, `table_type` enum, `table_status` enum, `UNIQUE (club_id, table_number)`, `created_at`, `updated_at`)
- `sponsor` (`sponsor_id` UUIDv7, `sponsor_name` `VARCHAR(150) UNIQUE`, `website_url` `VARCHAR(255) NULL`, `contact_email` `VARCHAR(320) NULL`, `created_at`, `updated_at`)

---

## 2. Endpoints & Behavior

### 2.1 `ClubsModule` (`src/clubs/`)

| Method & Route | Auth / Role | Status | Behavior |
|---|---|---|---|
| `GET /api/clubs` | `@Public()` | `200` | **[Simple SELECT]** Filtered by `city` (case-insensitive substring), `isActive` (`true`/`false`), and `search` (case-insensitive substring on `club_name`, `city`, or `address`). Includes `tableCount` via `_count.billiard_table`. Sorted by whitelisted `sortBy` (`clubName`, `city`, `createdAt`), paginated (`LIMIT`/`OFFSET`). |
| `GET /api/clubs/:id` | `@Public()` | `200` | Returns club details along with its `tables` ordered by `table_number ASC`. Returns `404` if not found. |
| `POST /api/clubs` | `DIRECTOR`, `ADMIN` | `201` | Creates a new club (`isActive` defaults to `true`). Trims `clubName`, `city`, and `address`. |
| `PATCH /api/clubs/:id` | `DIRECTOR`, `ADMIN` | `200` | Updates optional `clubName`, `city`, `address`, and/or `isActive`. Rejects empty patch (`400`) and explicit `null` values (`400`). Returns `404` if club does not exist. |
| `GET /api/clubs/:id/tables` | `@Public()` | `200` | Verifies club exists (`404` if missing), then returns its billiard tables filtered by optional `tableType` and `tableStatus`, ordered by `table_number ASC`. |
| `POST /api/clubs/:id/tables` | `DIRECTOR`, `ADMIN` | `201` | Verifies club exists (`404` if missing), creates a `billiard_table` (`tableNumber` `1..32767`, `tableType`, optional `tableStatus` defaulting to `AVAILABLE`). Duplicate `(club_id, table_number)` maps `P2002` → `409 Conflict`. |
| `PATCH /api/clubs/:id/tables/:tableId` | `DIRECTOR`, `ADMIN` | `200` | Verifies `tableId` exists **within** `clubId` (`404` if club or table-in-club is missing). Updates optional `tableNumber`, `tableType`, and/or `tableStatus`. Rejects empty patch (`400`) and explicit `null` values (`400`). Duplicate `(club_id, table_number)` maps `P2002` → `409 Conflict`. |

---

### 2.2 `SponsorsModule` (`src/sponsors/`)

| Method & Route | Auth / Role | Status | Behavior |
|---|---|---|---|
| `GET /api/sponsors` | `@Public()` | `200` | **[Simple SELECT]** Filtered by `search` (case-insensitive substring on `sponsor_name`), includes `tournamentsSponsoredCount` via `_count.tournament_sponsor`, sorted by whitelisted `sortBy` (`sponsorName`, `createdAt`), paginated (`LIMIT`/`OFFSET`). |
| `GET /api/sponsors/:id` | `@Public()` | `200` | Returns sponsor details and `tournamentsSponsoredCount`. Returns `404` if not found. |
| `POST /api/sponsors` | `DIRECTOR`, `ADMIN` | `201` | Creates a sponsor (`sponsorName` trimmed `1..150`, optional `websiteUrl` with protocol, optional `contactEmail`). Duplicate `sponsor_name` maps `P2002` → `409 Conflict`. |
| `PATCH /api/sponsors/:id` | `DIRECTOR`, `ADMIN` | `200` | Updates optional `sponsorName` (non-null), `websiteUrl` (valid URL or `null` to clear), and/or `contactEmail` (valid email or `null` to clear). Rejects empty patch (`400`), returns `404` if missing, maps duplicate `sponsor_name` (`P2002`) → `409 Conflict`. |

---

## 3. Validation & Error Semantics
- **UUID params:** `:id` and `:tableId` validated with `ParseUUIDPipe` (`400 Bad Request`).
- **Boolean query param (`isActive`):** Explicitly transformed from `'true'`/`'false'` query strings in `ListClubsQueryDto` so `ValidationPipe({ transform: true })` does not coerce `'false'` to `true`.
- **SmallInt bounds:** `tableNumber` validated as integer `1..32767` matching PostgreSQL `SMALLINT CHECK (table_number > 0)`.
- **Cross-club isolation:** `PATCH /api/clubs/:id/tables/:tableId` always scopes the lookup by `{ table_id: tableId, club_id: clubId }` so a table from club A cannot be mutated via club B's URL.
- **Explicit DTOs:** Controllers and services always return explicit response DTOs, never raw Prisma rows.

---

## 4. Verification & Test Coverage Plan
- **Unit tests:**
  - `clubs.service.spec.ts` — club/table mapping, empty PATCH rejection, missing club/table `404`s, default `tableStatus = AVAILABLE`.
  - `sponsors.service.spec.ts` — sponsor mapping, empty PATCH rejection, nullable `websiteUrl`/`contactEmail` clearing, missing sponsor `404`.
- **Integration tests (`test/integration/clubs-and-sponsors.integration.spec.ts`):**
  - `POST/PATCH/GET /api/clubs` RBAC (`PLAYER` → `403`, `DIRECTOR`/`ADMIN` → `201`/`200`), filtering (`city`, `isActive`, `search`), sorting, pagination.
  - `POST/PATCH/GET /api/clubs/:id/tables` duplicate `(club_id, table_number)` → `409`, cross-club `tableId` → `404`, `tableType`/`tableStatus` filtering.
  - `POST/PATCH/GET /api/sponsors` RBAC, duplicate `sponsorName` → `409`, clearing `websiteUrl`/`contactEmail` with `null`, search & pagination.
