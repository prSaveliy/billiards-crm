# Architecture & Autonomous Execution Specification — Billiard CRM Backend

This document is the top-level architectural specification for the **Billiard Tournament & Club CRM** backend built for the Databases university coursework ([docs/course_work.md](course_work.md)).

Feature-level API contracts, transaction flows, and locking rules are organized modularly under [`docs/architecture/`](architecture/):

| Feature Spec | Scope | Status |
|---|---|---|
| [auth-and-mailer.md](architecture/auth-and-mailer.md) | Registration, email verification, timing-safe login, stateful `HttpOnly` refresh cookie, password reset/change, throttling, Mailpit/Nodemailer, RBAC & ownership matrix | Locked |
| [users-players-teams.md](architecture/users-players-teams.md) | Shared pagination DTO, user profile/role/soft-delete, player directory & ratings, team creation & roster management | Locked |
| [clubs-and-sponsors.md](architecture/clubs-and-sponsors.md) | Club directory, billiard table inventory & statuses, sponsor directory & contact management | Locked |
| [tournaments-and-matches-domain.md](architecture/tournaments-and-matches-domain.md) | Pure domain spec for `tournament`, `tournament_sponsor`, `tournament_registration`, `match`, `match_participant` (payment-ready, no gateway/webhooks yet) | Locked |
| [tournament-registration-and-payments/](architecture/tournament-registration-and-payments/README.md) | Production-grade payment system spec + 3 fixed sequence diagrams + re-rendered BPMN 2.0 model (`payment_attempt`, `webhook_event`, out-of-TX checkout, DB-commit-before-200-OK, late-webhook auto-refund) | Locked (Implemented) |
| [analytics.md](architecture/analytics.md) | 4 read-only complex analytical SQL endpoints (`leaderboard`, `clubs/financials`, `disciplines/top-players`, `trends/monthly`) with CTEs, window functions, `HAVING`, and multi-table `JOIN`s | Locked |

Database schema, ERD, and database ADRs live in [docs/schema.md](schema.md), [docs/erd.mmd](erd.mmd), [docs/erd.png](erd.png), and [docs/database-adrs.md](database-adrs.md).

---

## 1. System Overview & Tech Stack

| Layer | Technology | Notes |
|---|---|---|
| Framework | **NestJS** (TypeScript) | Scaffolded via `npx @nestjs/cli new . --skip-git --package-manager pnpm` |
| Package Manager | **pnpm** | Strict lockfile (`pnpm-lock.yaml`) |
| Database | **PostgreSQL 18** (`postgres:18-alpine`) | Native `gen_random_uuid()` (v4) & `uuidv7()` (v7); separate `testdb` via `scripts/docker/init-db.sh` |
| ORM & Migrations | **Prisma v7** (`7.10.x` + `@prisma/adapter-pg`) | Multi-file schema in `prisma/`, `prisma.config.ts`, `previewFeatures = ["partialIndexes"]` |
| Logging | **Pino** (`nestjs-pino`) | Structured JSON to stdout, redacting auth headers, cookies & passwords |
| Validation & Docs | `class-validator` + `class-transformer` + `@nestjs/swagger` | Swagger UI at `/api/docs`, global `ValidationPipe` |
| Auth | Email + Password (`bcrypt`) + **Stateful JWT** | Access JWT (`HS256`, `iss`/`aud`, `ver`) + Refresh JWT (`HttpOnly` cookie, `refresh_session` + rotated `refresh_token`) |
| Queues & Cache | **BullMQ** + **Redis 7** (`ioredis`) | Async email dispatch, hourly expired-token cleanup scheduler, Sliding Window Log rate limiting |
| Mailer | **Nodemailer** + **Mailpit** (`v1.24` dev) | Dev inbox at `:8025`; `InMemoryMailerSpy` in tests |
| Testing | Nest CLI runner (Vitest/Jest) + **Supertest** | Real `testdb` integration tests + mocked unit tests (≥ 70% business logic coverage) |
| Containerization | **Docker Compose** (`Dockerfile.dev` & `Dockerfile.prod`) | Dedicated one-shot `migrate` service, direct `node` PID 1, `USER node` |

---

## 2. Repository Directory Structure

```text
.
├── AGENTS.md
├── README.md
├── Dockerfile.dev
├── Dockerfile.prod
├── .dockerignore
├── docker-compose.yml
├── docker-compose.prod.yml
├── .env.example
├── .env.test
├── prisma.config.ts
├── docs/
│   ├── course_work.md
│   ├── ARCHITECTURE.md              # Top-level architecture & execution roadmap (this file)
│   ├── architecture/                # Feature specifications (auth, users/players/teams, clubs/sponsors, tournaments, matches, analytics)
│   ├── schema.md                    # Full 14-table, 12-enum reference & 3NF design decisions
│   ├── erd.mmd                      # Declarative Mermaid ER diagram source
│   ├── erd.png                      # Rendered ER diagram
│   └── queries.md                   # Analytical SQL queries, explanations, sample outputs
├── scripts/
│   └── docker/
│       └── init-db.sh               # Creates testdb in PostgreSQL container
├── prisma/
│   ├── schema.prisma                # Generator + datasource config
│   ├── enums/                       # 12 PostgreSQL enum files
│   ├── models/                      # 14 model files
│   ├── migrations/                  # 3 incremental SQL migrations (including CHECK constraints)
│   └── seed.ts                      # Idempotent demo data script (`pnpm db:seed`)
├── src/
│   ├── main.ts                      # Bootstraps Nest app using configureApp(app)
│   ├── app.setup.ts                 # Shared configureApp(app) for main.ts and integration tests
│   ├── app.module.ts                # Root module wiring Config, Pino, Prisma, Mailer, Auth, Features
│   ├── common/                      # Decorators, Pagination DTOs, PrismaExceptionFilter, Guards
│   ├── prisma/                      # PrismaModule & PrismaService (@prisma/adapter-pg + onModuleDestroy)
│   ├── mailer/                      # MailerModule & MailerService (Nodemailer)
│   ├── health/                      # GET /health (liveness) & GET /ready (DB readiness)
│   ├── auth/
│   ├── users/
│   ├── players/
│   ├── teams/
│   ├── clubs/
│   ├── sponsors/
│   ├── payments/                    # PaymentGatewayPort, StubAdapter, WebhooksController, BullMQ queues
│   ├── tournaments/
│   ├── matches/
│   └── analytics/
└── test/
    ├── helpers/                     # test-app.ts (configureApp + NODE_ENV guard), truncate.ts
    └── integration/                 # Serial real-DB Supertest suites per domain
```

### Feature Module Layering Contract
Every feature module strictly follows **Controller → Service → Repository**:
- **Controller:** HTTP routes, DTO validation, cookies, status codes, Swagger decorators; delegates to one service method.
- **Service:** Business rules, RBAC/ownership checks, `$transaction` orchestration, response DTO mapping (never returning raw Prisma rows), post-commit email dispatch, Nest `HttpException`s.
- **Repository:** Pure Prisma ORM and parameterized `$queryRaw` data access, accepting optional `Prisma.TransactionClient` (`tx`).

---

## 3. Layered Prisma Migrations Plan

Schema changes are built cleanly on top of the Lab 6 base schema via **3 incremental migrations** (`pnpm prisma migrate dev --create-only`, adding PostgreSQL `CHECK` constraints and partial indexes to `migration.sql` before applying):

1. **`init_base_schema`** — Base 12 tables and 10 enums from Lab 6 (`db-intro-course`), migrated to the hybrid PostgreSQL 18 UUIDv4/UUIDv7 key strategy, plus all original `CHECK` constraints and partial unique index `uq_match_single_winner`.
2. **`add_auth_versions_and_audit`** — Adds `user_role`, `auth_token_type`, `users.role`, `users.email_verified_at`, `refresh_token`, `auth_token`, `tournament.version` + `match.version` (`CHECK (version >= 1)`), `updated_at` timestamps, and `chk_sponsor_contribution_non_negative`.
3. **`add_match_participant_handicaps`** — Adds the 4 sparse explicit override columns on `match_participant` (`race_to_frames`, `race_to_points`, `frame_points_target`, `frame_points_bonus`) and their 3 PostgreSQL `CHECK` constraints (`chk_participant_race_override`, `chk_participant_frame_points_mode`, `chk_participant_handicap_positive`).

See [docs/schema.md](schema.md) for the complete column, constraint, index, and 3NF specification.

---

## 4. Cross-Cutting Infrastructure

### 4.1 Environment Configuration
Validated at boot in `ConfigModule.forRoot({ isGlobal: true })` (single validated `EnvConfig` source consumed by all `registerAs` factories; production enforces `COOKIE_SECURE=true` and `https://` for `APP_URL`/`FRONTEND_URL`):
- `NODE_ENV` (`development` | `test` | `production`), `PORT` (`3000`), `APP_URL` (`http://localhost:3000`), `FRONTEND_URL` (`http://localhost:5173`), `CORS_ORIGINS`
- `DATABASE_URL` (PostgreSQL URI), `REDIS_URL` (`redis://localhost:6379`)
- `JWT_ACCESS_SECRET` (≥ 32 bytes), `JWT_REFRESH_SECRET` (≥ 32 bytes), `JWT_ACCESS_TTL` (`15m`), `JWT_REFRESH_TTL` (`7d`), `JWT_ISSUER`, `JWT_AUDIENCE`, `REFRESH_REUSE_GRACE_MS` (`5000`)
- `COOKIE_SECURE` (defaults `true` in prod, `false` in dev/test), `TOKEN_CLEANUP_ENABLED` (`true` in dev/prod, `false` in test), `BCRYPT_ROUNDS` (`12` prod/dev, `4` test)
- `SMTP_HOST` (`mailpit` in Docker), `SMTP_PORT` (`1025`), `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`

### 4.2 Shared `configureApp(app)` (`src/app.setup.ts`)
Called by both `src/main.ts` and integration tests:
- `helmet()` + CORS + `cookie-parser()` middleware
- Global prefix `api` excluding `['health', 'ready']`
- Global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`
- Global `AllExceptionsFilter` + `PrismaExceptionFilter` returning consistent `{ statusCode, error, message, requestId, timestamp }`:
  - `P2002` / PG `23505` → `409 Conflict`
  - `P2003` / PG `23514` / PG `23503` → `400 Bad Request`
  - `P2025` → `404 Not Found`
  - Unmapped `P2010` & unknown errors → `500 Internal Server Error` (logged with metadata + stack)
- `app.enableShutdownHooks()` in `src/main.ts` + Swagger UI at `/api/docs`

### 4.3 Health, Request IDs & Logging
- `GET /health` (`@Public()`, `@SkipThrottle()`, `200`, no DB touch) & `GET /ready` (`@Public()`, `@SkipThrottle()`, `200`/`503`, `SELECT 1`).
- `nestjs-pino` structured JSON logs to stdout with `genReqId` (propagates or generates `X-Request-Id` header), redacting `req.headers.authorization`, `req.headers.cookie`, `res.headers['set-cookie']`, and password fields; `/health` and `/ready` excluded from request logs.

---

## 5. Docker, Seed & Testing Strategy

### 5.1 Docker Compose Topology
Follows `.agents/skills/docker-dev-prod-setup/SKILL.md`:
- **`postgres`** (`postgres:18-alpine`): volume `/var/lib/postgresql`, `pg_isready` healthcheck, `./scripts/docker/init-db.sh:/docker-entrypoint-initdb.d/init-db.sh:ro` creating `testdb`.
- **`mailpit`** (`axllent/mailpit`, dev `docker-compose.yml` only): SMTP `:1025`, web inbox UI `:8025`.
- **`migrate`** (`Dockerfile.prod`, `target: migrate`, `restart: "no"`): runs `pnpm prisma migrate deploy` once `postgres` is healthy.
- **`api`**: `Dockerfile.dev` + `develop.watch` in dev; `Dockerfile.prod` (`target: release`, direct `node dist/main.js` PID 1, `USER node`, no `pnpm`/`prisma` CLI) in prod; waits on `migrate: service_completed_successfully`.

### 5.2 Demo Seed Script (`prisma/seed.ts`)
- Explicit, idempotent (`pnpm db:seed`).
- Seeds pre-verified `ADMIN`, 2 `DIRECTOR`s, 10+ `PLAYER`s across `sports_title` tiers, 3 `club`s with `billiard_table`s, 3 `sponsor`s, 3 `tournament`s (`FINISHED`, `ONGOING`, `REGISTRATION_OPEN`), `team`s + `team_member`s, `tournament_registration`s, and completed/scheduled `match`es (including handicap matches).

### 5.3 Testing Strategy
- **Unit tests (`src/**/*.spec.ts`):** Mocked repositories testing business rules, Elo `K=32` math, handicap validation, state machines, ownership checks, and DTO mappers (target **70%+** business logic coverage).
- **Integration tests (`test/integration/*.integration.spec.ts`):**
  - Guarded by `if (process.env.NODE_ENV !== 'test') throw new Error(...)`.
  - Overrides `MailerService` with an in-memory spy.
  - Runs `pnpm prisma migrate deploy` once against `testdb` (`.env.test`), truncates all tables via `TRUNCATE ... RESTART IDENTITY CASCADE` between tests, executes serially.
  - Covers: full auth/cookie/verification/reset flows, soft & hard deletes, transaction rollbacks, DB constraint error mapping, `Promise.all` pessimistic lock race tests (tournament capacity & table booking), optimistic lock `409` conflict tests, handicap + Elo match completion, and exact analytical query math.

---

## 6. Autonomous Execution Roadmap

Execute phases sequentially and verify each phase before advancing:

1. **Phase 1 — Documentation Foundation:** *(Done)* `docs/erd.mmd`, `docs/erd.png`, `docs/schema.md`, `docs/ARCHITECTURE.md`, and `docs/architecture/*.md`.
2. **Phase 2 — NestJS CLI Scaffold & Core Infrastructure:**
   - Scaffold with `npx @nestjs/cli new . --skip-git --package-manager pnpm` (preserving `AGENTS.md`, `.agents/`, `.gitignore`, `docs/`).
   - Install Prisma v7 (`prisma`, `@prisma/client`, `@prisma/adapter-pg`, `pg`), `nestjs-pino`, `@nestjs/config`, `@nestjs/jwt`, `bcrypt`, `cookie-parser`, `nodemailer`, `class-validator`, `class-transformer`, `@nestjs/swagger`.
   - Implement `PrismaModule`, `MailerModule`, `app.setup.ts`, `PrismaExceptionFilter`, `HealthModule`, and Swagger.
   - Verify: `pnpm build` passes.
3. **Phase 3 — Prisma Schema, 3 Layered Migrations, Docker & Seed:**
   - Write multi-file Prisma schema and create the 3 incremental migrations (`init_base_schema` → `add_auth_versions_and_audit` → `add_match_participant_handicaps`) with all PostgreSQL `CHECK` constraints via `--create-only`.
   - Create `scripts/docker/init-db.sh`, `Dockerfile.dev`, `Dockerfile.prod`, `.dockerignore`, `docker-compose.yml`, `docker-compose.prod.yml`, and `prisma/seed.ts`.
   - Verify: `docker compose up -d postgres mailpit`, `pnpm prisma migrate deploy`, `pnpm db:seed`.
4. **Phase 4 — Auth, Users, Players & Teams Modules:**
   - Implement Auth & Mailer per [auth-and-mailer.md](architecture/auth-and-mailer.md) and Users/Players/Teams per their upcoming feature spec.
   - Verify: unit tests + `auth` & `users-players` integration tests pass.
5. **Phase 5 — Clubs, Sponsors, Tournaments & Matches Modules:**
   - Implement per their upcoming feature specs in `docs/architecture/`.
   - Verify: unit tests + `clubs-teams`, `tournaments`, `matches` integration tests (including `Promise.all` race tests) pass.
6. **Phase 6 — Analytics Module & `docs/queries.md`:**
   - Implement per upcoming analytics spec + integration tests validating exact math/rankings.
   - Document all 4 queries with SQL, explanations, and real sample outputs in `docs/queries.md`.
7. **Phase 7 — Final Verification & `README.md`:**
   - Write complete `README.md` (overview, stack, `docker compose up`, seed, tests, structure, API examples).
   - Run full verification: `pnpm build`, unit coverage (≥ 70%), full integration test suite against `testdb`, and `docker compose up --build` smoke test on `/health`, `/ready`, `/api/docs`, and Mailpit (`:8025`).
