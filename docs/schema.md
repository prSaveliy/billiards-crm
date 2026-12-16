# Database Schema Documentation — Billiard CRM Backend

This document describes the normalized PostgreSQL 18 relational schema for the **Billiard Tournament & Club CRM** backend, including the Entity-Relationship Diagram (ERD), all 17 tables, 13 enums, constraints, indexes, and architectural design decisions.

---

## 1. Entity-Relationship Diagram (ERD)

- **Declarative Mermaid source:** [docs/erd.mmd](erd.mmd)
- **Rendered PNG diagram:** [docs/erd.png](erd.png)

![Billiard CRM Entity-Relationship Diagram](erd.png)

---

## 2. Custom PostgreSQL Enums (13)

| Enum | Values |
|---|---|
| `user_role` | `PLAYER`, `DIRECTOR`, `ADMIN` |
| `auth_token_type` | `EMAIL_VERIFICATION`, `PASSWORD_RESET` |
| `sports_title` | `NONE`, `THIRD_CATEGORY`, `SECOND_CATEGORY`, `FIRST_CATEGORY`, `CANDIDATE_MASTER_OF_SPORTS`, `MASTER_OF_SPORTS`, `INTERNATIONAL_MASTER_OF_SPORTS`, `HONORED_MASTER_OF_SPORTS` |
| `table_type` | `PYRAMID_12FT`, `PYRAMID_10FT`, `POOL_9FT`, `POOL_8FT`, `SNOOKER_12FT`, `CARAMBOLE` |
| `table_status` | `AVAILABLE`, `OCCUPIED`, `RESERVED`, `MAINTENANCE` |
| `discipline` | `POOL_8_BALL`, `POOL_9_BALL`, `SNOOKER`, `FREE_PYRAMID`, `COMBINED_PYRAMID`, `DYNAMIC_PYRAMID`, `CARAMBOLE` |
| `format` | `SINGLE_ELIMINATION`, `DOUBLE_ELIMINATION`, `ROUND_ROBIN` |
| `tournament_status` | `ANNOUNCED`, `REGISTRATION_OPEN`, `ONGOING`, `FINISHED` |
| `match_stage` | `QUALIFICATION`, `GROUP_STAGE`, `ROUND_OF_64`, `ROUND_OF_32`, `ROUND_OF_16`, `QUARTERFINAL`, `SEMIFINAL`, `FINAL`, `THIRD_PLACE` |
| `match_status` | `SCHEDULED`, `IN_PROGRESS`, `COMPLETED`, `WALKOVER`, `CANCELLED` |
| `payment_status` | `PENDING`, `PAID`, `WAIVED`, `REFUNDED` |
| `payment_attempt_status` | `OPEN`, `SUCCEEDED`, `FAILED`, `EXPIRED`, `REFUND_PENDING`, `REFUNDED`, `REFUND_FAILED` |
| `participant_side` | `SIDE_1`, `SIDE_2`, `SIDE_3`, `SIDE_4` |

---

## 3. Table Reference (17 Tables)

### Table: `users`
**Purpose:** Stores registered accounts, credentials, roles, email verification state, and soft-delete status.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `user_id` | `UUID` | `PRIMARY KEY`, `DEFAULT gen_random_uuid()` | Privacy-safe UUIDv4 identifier |
| `first_name` | `VARCHAR(100)` | `NOT NULL` | User first name |
| `last_name` | `VARCHAR(100)` | `NOT NULL` | User last name |
| `email` | `VARCHAR(320)` | `UNIQUE`, `NOT NULL`, `CHECK (chk_email_format)` | Login email address |
| `password_hash` | `VARCHAR(255)` | `NOT NULL` | Salted bcrypt/scrypt password hash |
| `date_of_birth` | `DATE` | `NOT NULL`, `CHECK (chk_user_dob)` | Birth date (`1900-01-01` to `CURRENT_DATE`) |
| `role` | `user_role` | `NOT NULL`, `DEFAULT 'PLAYER'` | RBAC role (`PLAYER`, `DIRECTOR`, `ADMIN`) |
| `token_version` | `INTEGER` | `NOT NULL`, `DEFAULT 0`, `CHECK (token_version >= 0)` | Access-JWT invalidation counter bumped on password/session resets |
| `email_verified_at` | `TIMESTAMPTZ(6)` | `NULL` | Timestamp when email was confirmed |
| `created_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | Account creation timestamp |
| `updated_at` | `TIMESTAMPTZ(6)` | `NOT NULL` | Last update timestamp |
| `deleted_at` | `TIMESTAMPTZ(6)` | `NULL` | Soft-delete timestamp (`NULL` = active) |

- **Indexes:** Primary key on `user_id`; unique index `users_email_key` on `email`.
- **Relationships:** 1:1 with `player`; 1:N with `refresh_session`, `auth_token`, and `tournament` (as director).

---

### Table: `refresh_session`
**Purpose:** Represents a single login session (token family) owned by a user, enabling targeted session revocation and refresh-token reuse detection without affecting other devices.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `session_id` | `UUID` | `PRIMARY KEY`, `DEFAULT gen_random_uuid()` | UUIDv4 session identifier |
| `user_id` | `UUID` | `NOT NULL`, `FK → users(user_id) ON DELETE CASCADE` | Session owner |
| `created_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | Session creation timestamp |
| `revoked_at` | `TIMESTAMPTZ(6)` | `NULL`, `CHECK (revoked_at IS NULL OR revoked_at >= created_at)` | Revocation timestamp (`NULL` = active) |

- **Table CHECKs:** `chk_refresh_session_revoked_after_created` (`revoked_at IS NULL OR revoked_at >= created_at`).
- **Indexes:** Primary key on `session_id`; `idx_refresh_session_user_id` on `user_id`.
- **Relationships:** N:1 with `users`; 1:N with `refresh_token`.

---

### Table: `refresh_token`
**Purpose:** Stores hashed stateful JWT refresh tokens belonging to a `refresh_session` for atomic token rotation and replay detection.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `token_id` | `UUID` | `PRIMARY KEY`, `DEFAULT gen_random_uuid()` | UUIDv4 token identifier |
| `session_id` | `UUID` | `NOT NULL`, `FK → refresh_session(session_id) ON DELETE CASCADE` | Parent login session |
| `token_hash` | `VARCHAR(64)` | `UNIQUE`, `NOT NULL` | SHA-256 hex digest of refresh JWT |
| `expires_at` | `TIMESTAMPTZ(6)` | `NOT NULL` | Token expiration timestamp |
| `revoked_at` | `TIMESTAMPTZ(6)` | `NULL`, `CHECK (revoked_at IS NULL OR revoked_at >= created_at)` | Rotation/revocation timestamp (`NULL` = active) |
| `created_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | Issuance timestamp |

- **Table CHECKs:** `chk_refresh_token_revoked_after_created` (`revoked_at IS NULL OR revoked_at >= created_at`).
- **Indexes:** Unique index on `token_hash`; `idx_refresh_token_session_id` on `session_id`; `idx_refresh_token_expires_at` on `expires_at`.
- **Relationships:** N:1 with `refresh_session`.

---

### Table: `auth_token`
**Purpose:** Stores single-use expiring tokens for email verification and password reset flows.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `token_id` | `UUID` | `PRIMARY KEY`, `DEFAULT gen_random_uuid()` | UUIDv4 token identifier |
| `user_id` | `UUID` | `NOT NULL`, `FK → users(user_id) ON DELETE CASCADE` | Token owner |
| `type` | `auth_token_type` | `NOT NULL` | `EMAIL_VERIFICATION` or `PASSWORD_RESET` |
| `token_hash` | `VARCHAR(64)` | `UNIQUE`, `NOT NULL` | SHA-256 hex digest of raw token |
| `expires_at` | `TIMESTAMPTZ(6)` | `NOT NULL` | Token expiry timestamp |
| `used_at` | `TIMESTAMPTZ(6)` | `NULL` | Consumption timestamp (`NULL` = unused) |
| `created_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | Issuance timestamp |

- **Indexes:** Unique index on `token_hash`; `idx_auth_token_user_type` on `(user_id, type)`; `idx_auth_token_expires_at` on `expires_at`.
- **Relationships:** N:1 with `users`.

---

### Table: `player`
**Purpose:** Stores billiard-specific competitive profile data (rating, sports title) linked 1:1 to `users`.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `player_id` | `UUID` | `PRIMARY KEY`, `DEFAULT gen_random_uuid()` | UUIDv4 player identifier |
| `person_id` | `UUID` | `UNIQUE`, `NOT NULL`, `FK → users(user_id) ON DELETE CASCADE` | Linked user account |
| `rating` | `INTEGER` | `NULL`, `CHECK (rating IS NULL OR rating >= 0)` | Elo rating (`NULL` = unrated) |
| `sports_title` | `sports_title` | `NOT NULL`, `DEFAULT 'NONE'` | Official billiard sports rank/title |
| `created_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ(6)` | `NOT NULL` | Last update timestamp |

- **Indexes:** Primary key on `player_id`; unique index on `person_id`.
- **Relationships:** 1:1 with `users`; 1:N with `team` (as captain), `tournament_registration`, `match_participant`; M:N with `team` via `team_member`.

---

### Table: `team`
**Purpose:** Represents competitive billiard teams with a designated captain.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `team_id` | `UUID` | `PRIMARY KEY`, `DEFAULT uuidv7()` | Time-ordered UUIDv7 identifier |
| `team_name` | `VARCHAR(100)` | `UNIQUE`, `NOT NULL`, `CHECK (length(trim(team_name)) > 0)` | Unique team name |
| `captain_id` | `UUID` | `NOT NULL`, `FK → player(player_id) ON DELETE RESTRICT` | Team captain |
| `created_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ(6)` | `NOT NULL` | Last update timestamp |

- **Indexes:** `uq_team_name` on `team_name`; `idx_team_captain_id` on `captain_id`.
- **Relationships:** N:1 with `player` (captain); M:N with `player` via `team_member`; 1:N with `tournament_registration` and `match_participant`.

---

### Table: `team_member`
**Purpose:** Join table modeling M:N membership between `team` and `player` (a player can belong to multiple teams).

| Column | Type | Constraints | Description |
|---|---|---|---|
| `team_id` | `UUID` | `PK`, `FK → team(team_id) ON DELETE CASCADE` | Team identifier |
| `player_id` | `UUID` | `PK`, `FK → player(player_id) ON DELETE CASCADE` | Member player identifier |
| `joined_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | Date player joined the team |

- **Indexes:** Composite PK `(team_id, player_id)`; `idx_team_member_player_id` on `player_id`.
- **Relationships:** N:1 with `team`; N:1 with `player`.

---

### Table: `club`
**Purpose:** Stores billiard club venues where tournaments and matches are hosted.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `club_id` | `UUID` | `PRIMARY KEY`, `DEFAULT uuidv7()` | Time-ordered UUIDv7 identifier |
| `club_name` | `VARCHAR(100)` | `NOT NULL` | Club display name |
| `city` | `VARCHAR(100)` | `NOT NULL` | City name |
| `address` | `VARCHAR(200)` | `NOT NULL` | Street address |
| `is_active` | `BOOLEAN` | `NOT NULL`, `DEFAULT true` | Whether club can host new tournaments |
| `created_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ(6)` | `NOT NULL` | Last update timestamp |

- **Indexes:** Primary key on `club_id`.
- **Relationships:** 1:N with `billiard_table` and `tournament`.

---

### Table: `billiard_table`
**Purpose:** Tracks individual billiard tables inside a club and their live availability status.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `table_id` | `UUID` | `PRIMARY KEY`, `DEFAULT uuidv7()` | Time-ordered UUIDv7 identifier |
| `club_id` | `UUID` | `NOT NULL`, `FK → club(club_id) ON DELETE CASCADE` | Owning club |
| `table_number` | `SMALLINT` | `NOT NULL`, `CHECK (table_number > 0)` | Club-local table number |
| `table_type` | `table_type` | `NOT NULL` | Table specification (Pyramid, Pool, Snooker, Carambole) |
| `table_status` | `table_status` | `NOT NULL` | `AVAILABLE`, `OCCUPIED`, `RESERVED`, or `MAINTENANCE` |
| `created_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ(6)` | `NOT NULL` | Last update timestamp |

- **Indexes:** `uq_billiard_table_club_number` on `(club_id, table_number)`.
- **Relationships:** N:1 with `club`; 1:N with `match`.

---

### Table: `sponsor`
**Purpose:** Stores tournament sponsor organizations and contact metadata.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `sponsor_id` | `UUID` | `PRIMARY KEY`, `DEFAULT uuidv7()` | Time-ordered UUIDv7 identifier |
| `sponsor_name` | `VARCHAR(150)` | `UNIQUE`, `NOT NULL` | Unique sponsor name |
| `website_url` | `VARCHAR(255)` | `NULL` | Sponsor website |
| `contact_email` | `VARCHAR(320)` | `NULL` | Contact email |
| `created_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ(6)` | `NOT NULL` | Last update timestamp |

- **Indexes:** `uq_sponsor_name` on `sponsor_name`.
- **Relationships:** M:N with `tournament` via `tournament_sponsor`.

---

### Table: `tournament`
**Purpose:** Core tournament entity capturing venue, director, discipline, format, financials, schedule, status, and optimistic lock version.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `tournament_id` | `UUID` | `PRIMARY KEY`, `DEFAULT uuidv7()` | Time-ordered UUIDv7 identifier |
| `club_id` | `UUID` | `NOT NULL`, `FK → club(club_id) ON DELETE RESTRICT` | Host club |
| `director_id` | `UUID` | `NOT NULL`, `FK → users(user_id) ON DELETE RESTRICT` | Tournament director |
| `tournament_name` | `VARCHAR(150)` | `NOT NULL` | Tournament title |
| `max_participants` | `SMALLINT` | `NOT NULL`, `CHECK (max_participants >= 2)` | Capacity limit |
| `entry_fee` | `DECIMAL(10,2)` | `NOT NULL`, `DEFAULT 0.00`, `CHECK (entry_fee >= 0)` | Entry fee per participant |
| `prize_pool` | `DECIMAL(10,2)` | `NOT NULL`, `DEFAULT 0.00`, `CHECK (prize_pool >= 0)` | Total prize pool |
| `discipline` | `discipline` | `NOT NULL` | Billiard discipline |
| `format` | `format` | `NOT NULL` | Bracket/competition format |
| `tournament_status` | `tournament_status` | `NOT NULL`, `DEFAULT 'ANNOUNCED'` | Lifecycle state |
| `registration_deadline` | `TIMESTAMPTZ(6)` | `NOT NULL`, `CHECK (registration_deadline <= start_date)` | Registration cutoff |
| `start_date` | `TIMESTAMPTZ(6)` | `NOT NULL` | Tournament start timestamp |
| `end_date` | `TIMESTAMPTZ(6)` | `NULL`, `CHECK (end_date IS NULL OR start_date <= end_date)` | Tournament end timestamp |
| `version` | `INTEGER` | `NOT NULL`, `DEFAULT 1`, `CHECK (version >= 1)` | Optimistic locking counter |
| `created_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ(6)` | `NOT NULL` | Last update timestamp |

- **Indexes:** `idx_tournament_club_id` on `club_id`; `idx_tournament_director_id` on `director_id`.
- **Relationships:** N:1 with `club` and `users` (director); 1:N with `tournament_registration` and `match`; M:N with `sponsor` via `tournament_sponsor`.

---

### Table: `tournament_sponsor`
**Purpose:** Join table linking sponsors to tournaments with their financial contribution.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `tournament_id` | `UUID` | `PK`, `FK → tournament(tournament_id) ON DELETE CASCADE` | Tournament identifier |
| `sponsor_id` | `UUID` | `PK`, `FK → sponsor(sponsor_id) ON DELETE CASCADE` | Sponsor identifier |
| `contribution_amount` | `DECIMAL(10,2)` | `NOT NULL`, `DEFAULT 0.00`, `CHECK (contribution_amount >= 0)` | Financial contribution |
| `sponsored_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | Sponsorship timestamp |

- **Indexes:** Composite PK `(tournament_id, sponsor_id)`; `idx_tournament_sponsor_sponsor_id` on `sponsor_id`.
- **Relationships:** N:1 with `tournament`; N:1 with `sponsor`.

---

### Table: `tournament_registration`
**Purpose:** Tracks player or team entries into a tournament, payment status, seeding, final placement, and prize money.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `tournament_registration_id` | `UUID` | `PRIMARY KEY`, `DEFAULT uuidv7()` | Time-ordered UUIDv7 identifier |
| `tournament_id` | `UUID` | `NOT NULL`, `FK → tournament(tournament_id) ON DELETE CASCADE` | Target tournament |
| `player_id` | `UUID` | `NULL`, `FK → player(player_id) ON DELETE RESTRICT` | Individual entrant (XOR with `team_id`) |
| `team_id` | `UUID` | `NULL`, `FK → team(team_id) ON DELETE RESTRICT` | Team entrant (XOR with `player_id`) |
| `seed_number` | `SMALLINT` | `NULL`, `CHECK (seed_number IS NULL OR seed_number > 0)` | Bracket seed |
| `payment_status` | `payment_status` | `NOT NULL`, `DEFAULT 'PENDING'` | Entry fee payment state |
| `hold_expires_at` | `TIMESTAMPTZ(6)` | `NULL` | Fixed slot-hold expiration while `PENDING`; cleared (`NULL`) when `PAID`/`WAIVED`/`REFUNDED` |
| `hold_generation` | `SMALLINT` | `NOT NULL`, `DEFAULT 1`, `CHECK (hold_generation >= 1)` | Monotonic counter incremented on re-registration after hold expiry or refund |
| `final_placement` | `SMALLINT` | `NULL`, `CHECK (final_placement IS NULL OR final_placement > 0)` | Final finishing rank |
| `prize_won` | `DECIMAL(10,2)` | `NOT NULL`, `DEFAULT 0.00`, `CHECK (prize_won >= 0)` | Prize payout (`prize_won = 0 OR final_placement IS NOT NULL`) |
| `registered_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | Registration timestamp |
| `updated_at` | `TIMESTAMPTZ(6)` | `NOT NULL` | Last update timestamp |

- **Table CHECK:** `chk_registration_participant`: `num_nonnulls(player_id, team_id) = 1`; `chk_registration_prize_requires_placement`: `prize_won = 0 OR final_placement IS NOT NULL`; `chk_registration_hold_generation_positive`: `hold_generation >= 1`.
- **Indexes:** Unique `(tournament_id, player_id)`, `(tournament_id, team_id)`, `(tournament_id, seed_number)`; B-tree indexes on `player_id`, `team_id`, and `(tournament_id, payment_status, hold_expires_at)` (`idx_tournament_registration_active_hold`).
- **Relationships:** N:1 with `tournament`; optional N:1 (XOR) with `player` or `team`; 1:N with `payment_attempt` and `webhook_event`.

---

### Table: `payment_attempt`
**Purpose:** Tracks each hosted checkout session created for a tournament registration, scoping bounded retries (`1..3`) per `hold_generation` and preserving the payment/refund audit trail.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `attempt_id` | `UUID` | `PRIMARY KEY`, `DEFAULT uuidv7()` | Attempt identifier |
| `registration_id` | `UUID` | `NOT NULL`, `FK → tournament_registration ON DELETE RESTRICT` | Parent registration (audit-preserving `RESTRICT`) |
| `hold_generation` | `SMALLINT` | `NOT NULL`, `CHECK (hold_generation >= 1)` | Hold window generation at creation time |
| `attempt_number` | `SMALLINT` | `NOT NULL`, `CHECK (attempt_number BETWEEN 1 AND 3)` | Monotonic retry index (`1..3`) within `hold_generation` |
| `provider` | `VARCHAR(32)` | `NOT NULL` | Gateway provider identifier (`stub`, `stripe`, `liqpay`, `wayforpay`) |
| `provider_session_id` | `VARCHAR(128)` | `UNIQUE`, `NOT NULL` | Gateway checkout session ID |
| `provider_charge_id` | `VARCHAR(128)` | `UNIQUE`, `NULL` | Gateway charge/payment intent ID (required for refunds) |
| `checkout_url` | `TEXT` | `NOT NULL` | Hosted checkout URL |
| `amount` | `DECIMAL(10,2)` | `NOT NULL`, `CHECK (amount > 0)` | Entry fee snapshot at checkout creation |
| `currency` | `CHAR(3)` | `NOT NULL`, `DEFAULT 'UAH'` | ISO-4217 currency code |
| `status` | `payment_attempt_status` | `NOT NULL`, `DEFAULT 'OPEN'` | Lifecycle state (`OPEN`, `SUCCEEDED`, `FAILED`, `EXPIRED`, `REFUND_PENDING`, `REFUNDED`, `REFUND_FAILED`) |
| `failure_reason` | `VARCHAR(255)` | `NULL` | Gateway decline or refund failure detail |
| `expires_at` | `TIMESTAMPTZ(6)` | `NOT NULL` | Gateway checkout expiration timestamp |
| `created_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ(6)` | `NOT NULL` | Last update timestamp |

- **Indexes:** `uq_payment_attempt_reg_gen_num` on `(registration_id, hold_generation, attempt_number)`; `uq_payment_attempt_provider_session_id`; `uq_payment_attempt_provider_charge_id`; `idx_payment_attempt_registration_id`; partial index `idx_payment_attempt_reconcile ON payment_attempt(status, updated_at) WHERE status IN ('OPEN', 'REFUND_PENDING')`.
- **Relationships:** N:1 with `tournament_registration`.

---

### Table: `webhook_event`
**Purpose:** Idempotency ledger providing strict event-level deduplication for at-least-once payment gateway webhooks.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `event_id` | `UUID` | `PRIMARY KEY`, `DEFAULT uuidv7()` | Internal event record ID |
| `provider` | `VARCHAR(32)` | `NOT NULL` | Gateway provider identifier |
| `provider_event_id` | `VARCHAR(128)` | `NOT NULL` | Provider's unique event ID |
| `event_type` | `VARCHAR(64)` | `NOT NULL` | Normalized event type (`charge.successful`, `charge.failed`, `charge.refunded`) |
| `registration_id` | `UUID` | `NULL`, `FK → tournament_registration ON DELETE SET NULL` | Related registration |
| `received_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | First receipt timestamp |

- **Indexes:** `uq_webhook_event_provider_event` on `(provider, provider_event_id)`; `idx_webhook_event_registration_id`.
- **Relationships:** Optional N:1 with `tournament_registration`.

---

### Table: `match`
**Purpose:** Represents an individual tournament match, its scratch win-target baseline, assigned table, lifecycle timestamps, and optimistic lock version.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `match_id` | `UUID` | `PRIMARY KEY`, `DEFAULT uuidv7()` | Time-ordered UUIDv7 identifier |
| `tournament_id` | `UUID` | `NOT NULL`, `FK → tournament(tournament_id) ON DELETE CASCADE` | Parent tournament |
| `table_id` | `UUID` | `NULL`, `FK → billiard_table(table_id) ON DELETE SET NULL` | Assigned table |
| `stage` | `match_stage` | `NOT NULL` | Bracket stage |
| `race_to_frames` | `SMALLINT` | `NULL`, `CHECK (> 0)` | Scratch baseline frames to win (XOR with `race_to_points`) |
| `race_to_points` | `SMALLINT` | `NULL`, `CHECK (> 0)` | Scratch baseline points to win (XOR with `race_to_frames`) |
| `match_status` | `match_status` | `NOT NULL`, `DEFAULT 'SCHEDULED'` | Match lifecycle state |
| `scheduled_at` | `TIMESTAMPTZ(6)` | `NULL` | Planned start time |
| `started_at` | `TIMESTAMPTZ(6)` | `NULL` | Actual start time |
| `finished_at` | `TIMESTAMPTZ(6)` | `NULL` | Actual completion time |
| `version` | `INTEGER` | `NOT NULL`, `DEFAULT 1`, `CHECK (version >= 1)` | Optimistic locking counter |
| `created_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ(6)` | `NOT NULL` | Last update timestamp |

- **Table CHECKs:**
  - `chk_match_race_target`: `num_nonnulls(race_to_frames, race_to_points) = 1`
  - `chk_match_timeline`: `started_at IS NULL OR finished_at IS NULL OR started_at <= finished_at`
  - `chk_match_lifecycle_dates`: enforces `started_at`/`finished_at` nullability per `match_status`
- **Indexes:** `idx_match_tournament_id` on `tournament_id`; `idx_match_table_id` on `table_id`.
- **Relationships:** N:1 with `tournament` and optional `billiard_table`; 1:N with `match_participant`.

---

### Table: `match_participant`
**Purpose:** Links each side (`SIDE_1..SIDE_4`) of a match to a player or team, storing achieved score, winner flag, and optional sparse handicap overrides.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `match_participant_id` | `UUID` | `PRIMARY KEY`, `DEFAULT uuidv7()` | Time-ordered UUIDv7 identifier |
| `match_id` | `UUID` | `NOT NULL`, `FK → match(match_id) ON DELETE CASCADE` | Parent match |
| `player_id` | `UUID` | `NULL`, `FK → player(player_id) ON DELETE RESTRICT` | Individual competitor (XOR with `team_id`) |
| `team_id` | `UUID` | `NULL`, `FK → team(team_id) ON DELETE RESTRICT` | Team competitor (XOR with `player_id`) |
| `frames_won` | `SMALLINT` | `NULL`, `CHECK (>= 0)` | Frames won (XOR with `points`) |
| `points` | `SMALLINT` | `NULL`, `CHECK (>= 0)` | Total points scored (XOR with `frames_won`) |
| `race_to_frames` | `SMALLINT` | `NULL`, `CHECK (> 0)` | Sparse override of `match.race_to_frames` |
| `race_to_points` | `SMALLINT` | `NULL`, `CHECK (> 0)` | Sparse override of `match.race_to_points` |
| `frame_points_target` | `SMALLINT` | `NULL`, `CHECK (> 0)` | Per-frame target balls/points (e.g., Pyramid `9–7`) |
| `frame_points_bonus` | `SMALLINT` | `NULL`, `CHECK (> 0)` | Per-frame starting bonus points (e.g., Snooker `+28`) |
| `side` | `participant_side` | `NOT NULL` | `SIDE_1`, `SIDE_2`, `SIDE_3`, or `SIDE_4` |
| `is_winner` | `BOOLEAN` | `NOT NULL`, `DEFAULT false` | Winner flag (at most one `true` per match) |
| `created_at` | `TIMESTAMPTZ(6)` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` | Creation timestamp |
| `updated_at` | `TIMESTAMPTZ(6)` | `NOT NULL` | Last update timestamp |

- **Table CHECKs:**
  - `chk_match_participant`: `num_nonnulls(player_id, team_id) = 1`
  - `chk_participant_score_target`: `num_nonnulls(frames_won, points) <= 1`
  - `chk_participant_race_override`: `num_nonnulls(race_to_frames, race_to_points) <= 1`
  - `chk_participant_frame_points_mode`: `num_nonnulls(frame_points_target, frame_points_bonus) <= 1`
  - `chk_participant_handicap_positive`: all 4 override columns `IS NULL OR > 0`
- **Indexes:**
  - Partial unique index `uq_match_single_winner` on `(match_id) WHERE is_winner = true`
  - Unique `(match_id, side)`, `(match_id, player_id)`, `(match_id, team_id)`
  - B-tree indexes on `player_id` and `team_id`
- **Relationships:** N:1 with `match`; optional N:1 (XOR) with `player` or `team`.

---

## 4. Design Decisions & Normalization Rationale

### 4.1 Third Normal Form (3NF)
- **1NF:** Every column holds atomic values (no arrays/CSV lists for team rosters, sponsors, or match participants). Multi-valued relationships are decomposed into `team_member`, `tournament_sponsor`, and `match_participant`.
- **2NF:** All non-key attributes in composite-PK join tables (`team_member.joined_at`, `tournament_sponsor.contribution_amount`, `tournament_sponsor.sponsored_at`) depend on the full composite key, not on a partial key.
- **3NF:** No transitive dependencies exist:
  - User identity (`users`) is separated from competitive attributes (`player`) so non-playing directors/admins and player profiles remain decoupled.
  - Refresh token families (`refresh_session`) are separated from individual rotated tokens (`refresh_token`), eliminating the transitive dependency `token_id → session_id → user_id` and allowing single-row session revocation.
  - Club address/city live strictly in `club`, referenced by `billiard_table` and `tournament`.
  - Match participants are normalized out of `match` into `match_participant`, supporting 2–4 sides cleanly and eliminating repeating `player1_id`/`player2_id`/`score1`/`score2` columns.

### 4.2 Hybrid UUIDv4 / UUIDv7 Key Strategy (PostgreSQL 18)
- **UUIDv4 (`gen_random_uuid()`):** Used on privacy- and security-sensitive tables (`users`, `player`, `refresh_session`, `refresh_token`, `auth_token`) so public identifiers never leak creation timestamps or total user counts.
- **UUIDv7 (`uuidv7()`):** Used on operational and high-write tables (`club`, `billiard_table`, `sponsor`, `team`, `tournament`, `tournament_registration`, `match`, `match_participant`). Because UUIDv7 prefixes a 48-bit millisecond timestamp, B-tree inserts stay monotonically ordered—preventing random page splits and index bloat while remaining globally unique and non-enumerable.
- **Composite PKs:** `team_member` and `tournament_sponsor` use natural composite primary keys `(team_id, player_id)` and `(tournament_id, sponsor_id)`, avoiding an unnecessary surrogate column.

### 4.3 Sparse Explicit Per-Participant Handicap Overrides
To support all 4 billiard handicap scenarios—(1) frames handicap (`3 vs 2`), (2) per-frame points handicap inside a frames match (Pyramid `9–7` or Snooker `+28`), (3) asymmetric long-game points (`27 vs 21` or `30 vs 21`), and (4) combined frames + per-frame handicap—without sign-convention bugs or semantic overload:
- `match` retains `race_to_frames` XOR `race_to_points` as the scratch baseline and unit discriminator.
- `match_participant` stores 4 nullable `SMALLINT` override columns (`race_to_frames`, `race_to_points`, `frame_points_target`, `frame_points_bonus`). `NULL` means *"inherit match baseline (even match)"*, costing 0 extra storage bytes via PostgreSQL's null bitmap.
- Effective targets resolve cleanly via `COALESCE(mp.race_to_frames, m.race_to_frames)` and `COALESCE(mp.race_to_points, m.race_to_points)` with strictly positive DB `CHECK` constraints (`> 0`).
- Separating `frame_points_target` (Pyramid: balls to win a rack) from `frame_points_bonus` (Snooker: starting point head start) keeps column semantics unambiguous across disciplines.

### 4.4 Referential Integrity, Partial Indexes & Soft Delete
- **Single-winner guarantee:** Partial unique index `uq_match_single_winner ON match_participant (match_id) WHERE is_winner = true` enforces at most one winner per match at the database level while allowing any number of `is_winner = false` rows.
- **Polymorphic XOR arcs:** `num_nonnulls(player_id, team_id) = 1` on `tournament_registration` and `match_participant` guarantees every entry belongs to either an individual player or a team—never both and never neither.
- **Soft delete vs Hard delete:** `users.deleted_at` preserves historical match/tournament integrity for analytics (`ON DELETE RESTRICT` on `match_participant.player_id` and `tournament_registration.player_id`), while unpaid `PENDING` registrations and `SCHEDULED` matches support clean hard deletion (`ON DELETE CASCADE` to `match_participant`).

### 4.5 Indexing Strategy
- **Foreign keys:** PostgreSQL does not auto-index FK columns; explicit B-tree indexes are created on all high-cardinality FK columns that are not already the leading column of a PK or `UNIQUE` constraint (`tournament.club_id`, `tournament.director_id`, `match.tournament_id`, `match.table_id`, `tournament_registration.player_id/team_id`, `match_participant.player_id/team_id`, `team.captain_id`, `team_member.player_id`, `tournament_sponsor.sponsor_id`, `refresh_session.user_id`, `refresh_token.session_id`, `auth_token.(user_id, type)`) to accelerate `JOIN`s, `ON DELETE` checks, and analytical queries. Standalone indexes on leading composite-key columns (`tournament_registration.tournament_id`, `team_member.team_id`, `tournament_sponsor.tournament_id`, `match_participant.match_id`, `billiard_table.club_id`) are intentionally omitted to avoid redundant write/memory overhead.
- **Composite unique indexes:** `(club_id, table_number)`, `(tournament_id, player_id)`, `(tournament_id, team_id)`, `(tournament_id, seed_number)`, and `(match_id, side/player_id/team_id)` simultaneously enforce business invariants and serve lookup queries.
