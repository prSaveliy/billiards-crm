# AGENTS.md — Billiard CRM Backend (DB Coursework)

This repository contains the backend application for a **Billiard Tournament & Club CRM** built for the Databases university course (see [docs/course_work.md](docs/course_work.md)).

## 1. Authoritative Skills & Standards

This project follows the installed agent skills in `.agents/skills/`. Read the relevant `SKILL.md` before working in that area:

- **NestJS Official Skills (core framework standards):**
  - `.agents/skills/nestjs/SKILL.md` — Nest CLI scaffolding, ESM/module layout, DI metadata rules, common pitfalls
  - `.agents/skills/nestjs-feature/SKILL.md` — Feature module structure, controllers/services/repositories, validation, status codes, error handling
  - `.agents/skills/nestjs-auth/SKILL.md` — Timing-safe password hashing, global auth guard, `@Public()`, refresh token rotation, policies/RBAC
  - `.agents/skills/nestjs-production/SKILL.md` — `@nestjs/config` validation, structured logging, `/health` & `/ready`, Swagger/OpenAPI, graceful shutdown
  - `.agents/skills/nestjs-testing/SKILL.md` — `@nestjs/testing`, shared `configureApp()`, unit & E2E/integration test patterns
- **Project & Engineering Skills:**
  - `.agents/skills/docker-dev-prod-setup/SKILL.md` — Multi-stage `Dockerfile.dev` / `Dockerfile.prod`, one-shot `migrate` service, BuildKit pnpm caching, non-root containers, `init-db.sh` for `testdb`
  - `.agents/skills/db-migrate/SKILL.md` — Prisma v7 migrations (including PostgreSQL `CHECK` constraints via `--create-only`)
  - `.agents/skills/write-integration-tests/SKILL.md` — Real PostgreSQL `testdb` integration tests with `NODE_ENV === 'test'` safety guard
  - `.agents/skills/commit-and-push/SKILL.md` — Commit workflow

## 2. Tech Stack & Scaffolding

- **Scaffolding:** Created with the Nest CLI (`npx @nestjs/cli new . --skip-git --package-manager pnpm`).
  - Always follow the module format (ESM vs CJS) and test runner (Vitest vs Jest) configured in the generated `package.json` and `tsconfig.json`.
  - If Nest CLI generates an ESM project (`"type": "module"`), use `.js` extensions on relative imports and `import.meta.dirname` instead of `__dirname`.
- **Framework:** NestJS + TypeScript
- **Package Manager:** `pnpm`
- **Database & ORM:** PostgreSQL 18 + **Prisma v7** (`7.10.x` + `@prisma/adapter-pg`), multi-file schema in `prisma/` + `prisma.config.ts`
- **Logger:** Pino (`nestjs-pino`, structured JSON logs; never log secrets/passwords/tokens)
- **Validation & API Docs:** `class-validator` + `class-transformer` + `@nestjs/swagger` (Swagger UI at `/api/docs`)
- **Language:** All code, comments, Swagger docs, `README.md`, `docs/schema.md`, and `docs/queries.md` are in **English**.

## 3. Architecture & Layering Rules

Organize code by **feature module** (never by top-level technical layer). Each feature module (`src/<feature>/` or `src/modules/<feature>/`) enforces strict separation of concerns:

```
<feature>/
├── <feature>.module.ts       # Registers controller, service, repository; exports only what others inject
├── <feature>.controller.ts   # HTTP only: routes, params, DTOs, status codes, one service call
├── <feature>.service.ts      # Business rules, validation, transaction orchestration, Nest exceptions
├── <feature>.repository.ts   # Prisma ORM & parameterized $queryRaw data access only
├── dto/                      # Create*, Update*, Query*, Response* DTOs
└── *.spec.ts                 # Co-located unit tests for service/policy logic
```

### Key Architectural Conventions
- **Never return raw ORM/Prisma rows** from controllers or services — always map to explicit response DTOs/types so sensitive fields (`password_hash`, `token_hash`) can never leak.
- **Keep `PrismaModule` clean** — inject `PrismaService` into repositories (and services only when coordinating `$transaction`), and close connections in `onModuleDestroy`.
- **Shared `configureApp(app)` helper** — place global pipes, filters, interceptors, prefix, and shutdown hooks in one `configureApp(app)` function called by both `src/main.ts` and integration tests (tests do not execute `main.ts`).
- **Avoid `@Global()` for feature modules** and avoid catch-all `SharedModule`s; break circular dependencies by extracting shared providers instead of `forwardRef()`.

## 4. NestJS Best Practices & Pitfalls to Avoid

From the official NestJS skills:
- **Never `import type` a class injected via constructor DI** — TypeScript erases runtime metadata and Nest fails at startup (`Nest can't resolve dependencies`). Use `import type` only for plain interfaces/types in decorated signatures.
- **Never run NestJS via `tsx`** — `tsx` does not emit decorator metadata. Always build/run via Nest CLI (`pnpm start:dev`, `pnpm build`) or `tsc`.
- **HTTP status codes:** `@Post()` returns `201` by default — explicitly add `@HttpCode(200)` on `POST` routes that don't create a resource (sign-in, token refresh, logout, actions) and `@HttpCode(204)` on bodyless `DELETE` routes.
- **`class-validator` gotchas:**
  - Configure `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`.
  - `@IsOptional()` skips validation for `null` as well as `undefined`. For fields that may be omitted but must **not** be `null`, use `@ValidateIf((_, value) => value !== undefined)`.
  - Nested objects/arrays require both `@ValidateNested()` and `@Type(() => ChildDto)`.
- **Route ordering:** Declare static routes (`@Get('search')`, `@Get('me')`) before parameterized routes (`@Get(':id')`).
- **Config & startup:** Validate environment variables at boot in `ConfigModule.forRoot({ isGlobal: true, ... })` and use `forRootAsync({ inject: [ConfigService], ... })` for dependent modules.
- **Global guards & testing:** Register global guards as `GuardClass` + `{ provide: APP_GUARD, useExisting: GuardClass }` so tests can override them with `.overrideProvider(GuardClass)`.
- **Health & shutdown:** Expose `@Public()` `GET /health` (liveness, no DB touch) and `GET /ready` (readiness, verifies DB connectivity). Call `app.enableShutdownHooks()` in `src/main.ts`.
- **Stopping background servers:** Always stop by PID or port (`lsof -ti tcp:3000 -sTCP:LISTEN`) — never `pkill -f nest`.

## 5. Authentication & Authorization

- **Email + Password + Access/Refresh JWT:**
  - Passwords hashed with `scrypt`/`bcrypt` (high cost in prod, overridable to low cost in tests).
  - **Timing-safe sign-in:** Always verify the password against a dummy hash when the email is not found so unknown emails do not respond faster than wrong passwords.
  - **Refresh tokens:** Stored hashed in the `refresh_token` table with rotation on refresh and revocation on logout/soft-delete (reuse of a spent token revokes the user's active tokens and returns `401`).
  - **JWT secrets:** Must be at least 32 bytes for HS256; never pad or hash a short secret.
- **RBAC & Ownership:**
  - `user_role` enum on `users`: `PLAYER`, `DIRECTOR`, `ADMIN`.
  - Load the user on every authenticated request (rejecting soft-deleted users where `deleted_at IS NOT NULL`) so role changes and deactivations take effect immediately.
  - Enforce resource ownership in services/policies (e.g., only a tournament's `director_id` or `ADMIN` can manage that tournament's matches, tables, and payments; only a team's `captain_id` or `ADMIN` can manage team roster).

## 6. Database Schema & Coursework Operations

Base 12 tables imported from `db-intro-course` (`feature/add-lab-6`):
`users`, `player`, `team`, `team_member`, `club`, `billiard_table`, `tournament`, `tournament_registration`, `match`, `match_participant`, `sponsor`, `tournament_sponsor`.

Schema additions (remaining ~5%):
- `user_role` enum (`PLAYER`, `DIRECTOR`, `ADMIN`) on `users`
- `refresh_token` table (`token_id`, `user_id`, `token_hash`, `expires_at`, `revoked_at`, `created_at`)
- `version Int @default(1)` on `match` and `tournament` for optimistic locking
- `updated_at` timestamps on mutable tables
- All PostgreSQL `CHECK` constraints, indexes, and the partial unique index `uq_match_single_winner` preserved in Prisma SQL migrations

### Required Database Patterns (Coursework Rubric)
1. **Complex Transactional Creates:** Multi-table `INSERT`s inside `prisma.$transaction(...)` (or a single atomic Prisma nested write) with pre-insert validation, FK/unique error mapping (`P2002` → `409`, `P2003` → `400`/`404`, `P2025` → `404`), and full rollback on failure (e.g., user + player signup, tournament + sponsors creation, match + participants + table reservation). **Do not wrap a single Prisma nested write in an outer `prisma.$transaction(...)`** — Prisma already executes nested writes inside an implicit database transaction; reserve explicit `prisma.$transaction(...)` for coordinating multiple separate queries, multiple repositories, or `SELECT ... FOR NO KEY UPDATE` locks.
2. **Hybrid Concurrency Control (Updates):**
   - **Pessimistic locking (`SELECT ... FOR NO KEY UPDATE`)** via `$queryRaw` inside a transaction for atomic slot/resource allocation: tournament registration (`max_participants` check) and billiard table assignment (`table_status = 'AVAILABLE'`). Prefer `FOR NO KEY UPDATE` over `FOR UPDATE` in PostgreSQL whenever we are not deleting the locked row or mutating its PK/UNIQUE columns, so concurrent child-table FK checks (`FOR KEY SHARE`) are not unnecessarily blocked. Keep locked transactions short and lock rows in deterministic order.
   - **Optimistic locking (`version` column)** for client-driven `GET → PATCH` edits on `match` and `tournament`: conditional `UPDATE ... SET version = version + 1 WHERE id = $1 AND version = $2` — return `409 Conflict` if 0 rows affected.
3. **Hard & Soft Deletions:**
   - **Soft delete:** Deactivating a user sets `users.deleted_at = NOW()` and revokes all `refresh_token`s; regular queries filter `deleted_at IS NULL` while preserving historical match/tournament analytics.
   - **Hard delete:** Cancelling unpaid (`PENDING`) tournament registrations or `SCHEDULED` matches (cascading `match_participant` and releasing `billiard_table` back to `AVAILABLE`).
4. **Simple `SELECT`s:** Filtered, joined (1–2 tables), sorted, paginated (`LIMIT`/`OFFSET`) list endpoints for tournaments, players, clubs/tables, and matches.
5. **Complex Analytical Queries:** Implemented in `AnalyticsRepository` using **parameterized** `prisma.$queryRaw` (`Prisma.sql` tagged templates — never `$queryRawUnsafe` or string interpolation) featuring CTEs, window functions (`RANK()`, `ROW_NUMBER()`, `AVG() OVER`, `LAG()`), `GROUP BY ... HAVING`, and 3+ table `JOIN`s. Every analytical query is documented in `docs/queries.md`.

## 7. Docker, Migrations & Testing

- **Docker Compose** (follow `.agents/skills/docker-dev-prod-setup/SKILL.md`):
  - `postgres` (`postgres:18-alpine`, volume `/var/lib/postgresql`, healthcheck, `./scripts/docker/init-db.sh:/docker-entrypoint-initdb.d/init-db.sh:ro` creating `testdb`)
  - Dedicated one-shot `migrate` service (`restart: "no"`, `prisma migrate deploy`)
  - `api` service (`depends_on: migrate: condition: service_completed_successfully`, direct `node` PID 1 in `Dockerfile.prod`, non-root `USER node`)
  - Explicit idempotent demo seed script (`pnpm db:seed`)
- **Testing:**
  - **Unit tests (`*.spec.ts`):** Test business rules, mappers, and services with mocked repositories (target 70%+ business logic coverage).
  - **Integration tests (`test/`):** Hit real NestJS HTTP endpoints via `supertest` against `testdb` (`.env.test`). Guard cleanup with `if (process.env.NODE_ENV !== 'test') throw ...`, run `prisma migrate deploy` once in global setup, and `TRUNCATE ... RESTART IDENTITY CASCADE` between tests (running integration files serially). Cover happy paths, rollbacks, DB constraint errors, optimistic `409` conflicts, concurrent `Promise.all` race conditions, and analytical query results.

## 8. Documentation Deliverables

Keep these up to date as features are implemented:
- `README.md` — Project overview, tech stack, setup (`docker compose up`), running app/seed/tests, directory structure, API examples
- `docs/schema.md` — ERD (Mermaid), table/column/constraint/index reference, 3NF normalization & indexing rationale
- `docs/queries.md` — Business question, exact SQL, step-by-step explanation, and sample output for every analytical query

## 9. Mandatory Code Quality Checks & Atomic Commit Workflow

### Always-Required Quality Gate
After every implementation step, run the mandatory checks before considering the step done:
- **Code style (Prettier):** `pnpm format:check` (`.prettierrc`: `singleQuote: true`, `arrowParens: "avoid"`)
- **Linting (ESLint):** `pnpm lint` (check-only, no `--fix`; `pnpm lint:fix` for auto-fixes)
- **Typecheck:** `pnpm typecheck` (`tsc --noEmit`)
- **Prisma schema validation:** `pnpm db:validate` (whenever `prisma/` exists or changes)
- **Build:** `pnpm build` (`nest build`)
- **Unit tests:** `pnpm test`
- **Integration tests:** `pnpm test:e2e` (against `testdb`, required whenever DB, migrations, or HTTP routes are added/changed)

Shortcut scripts in `package.json`:
- `pnpm check` → `format:check && lint && typecheck && build && test`
- `pnpm check:all` → `db:validate && check && test:e2e`

If any check fails, inspect and fix the issue immediately, re-run the checks until green, and record a follow-up `fix(...)` commit if the failure was discovered after a prior commit.

### Atomic Commit Workflow
Follow the Conventional Commits rules in `.agents/skills/commit-and-push/SKILL.md` (`<type>(<scope>): <imperative lowercase description>`, no trailing period, stage explicit file paths — never `git add -A` or `git add .`, never add AI co-author trailers):
1. **Plan commits up front:** Before executing a multi-step feature or task, present the ordered list of planned self-contained commits to the user for one-time approval.
2. **Commit per logical step:** Once the plan is approved, execute each step, verify the mandatory quality checks pass, and create the local commit for that step (do **not** `git push` unless the user explicitly asks).
3. **Fix commits:** If post-execution verification uncovers a lint, type, build, or test failure, fix it immediately and produce a dedicated `fix(<scope>): ...` commit so the branch always ends completely green.
