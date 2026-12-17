# Billiard Tournament & Club CRM — Backend API

A production-grade **Billiard Tournament & Club CRM** backend built with **NestJS**, **TypeScript**, **PostgreSQL 18**, **Prisma v7**, **BullMQ**, and **Redis 7** for the Databases university coursework.

---

## Tech Stack

- **Framework:** NestJS 11 + TypeScript (`strict: true`)
- **Database & ORM:** PostgreSQL 18 + Prisma v7 (`@prisma/adapter-pg`, multi-file schema in `prisma/`, raw SQL `CHECK` constraints & partial indexes)
- **Authentication & Security:** Email + Password (`bcrypt`, timing-safe login), stateful `HttpOnly` refresh cookie rotation with reuse detection, RBAC (`PLAYER`, `DIRECTOR`, `ADMIN`), ownership enforcement, Redis Sliding Window Log rate limiting, `helmet`
- **Payments:** Ports & Adapters (`PaymentGatewayPort`) with `StubPaymentGatewayAdapter` (HMAC-signed dev/test) and `StripePaymentGatewayAdapter` (Stripe Checkout & Webhooks), pessimistic capacity locking, bounded retries, and automatic late-webhook refunds
- **Async Jobs & Mail:** BullMQ + Redis 7 (`email`, `token-cleanup`, `payment-holds`, `payment-refunds`, `payment-reconcile`), Nodemailer + Mailpit (`:8025` dev inbox)
- **Observability & Docs:** `nestjs-pino` structured JSON logging, `/health` & `/ready` probes, Swagger/OpenAPI at `/api/docs`
- **Testing:** Jest unit tests + Supertest real-PostgreSQL (`testdb`) integration suites

---

## Quick Start

### 1. Environment Setup
```bash
cp .env.example .env
```

### 2. Run with Docker Compose (Recommended)
```bash
docker compose up --build
```
This starts:
- **PostgreSQL 18** (`localhost:5432`, auto-creates `billiard_crm` and `testdb`)
- **Redis 7** (`localhost:6379`)
- **Mailpit** (`localhost:1025` SMTP, `http://localhost:8025` web inbox)
- **One-shot `migrate` service** (`prisma migrate deploy`)
- **NestJS API** (`http://localhost:3000`, Swagger UI at `http://localhost:3000/api/docs`)

### 3. Local Development (Infra in Docker, API on Host)
```bash
docker compose up -d postgres redis mailpit
pnpm install
pnpm db:migrate
pnpm db:generate
pnpm db:seed
pnpm start:dev
```

Default seeded accounts (password `DemoPassword123!`):
- `admin@billiard-crm.local` (`ADMIN`)
- `director@billiard-crm.local` (`DIRECTOR`)
- `alice@billiard-crm.local`, `bohdan@billiard-crm.local`, `daria@billiard-crm.local`, `taras@billiard-crm.local` (`PLAYER`)

---

## Scripts & Testing

| Command | Description |
|---|---|
| `pnpm start:dev` | Run API in watch mode |
| `pnpm db:validate` | Validate multi-file Prisma schema |
| `pnpm db:migrate` | Create/apply Prisma migrations in dev |
| `pnpm db:seed` | Run idempotent demo seed (`prisma/seed.ts`) |
| `pnpm test` | Run unit tests (25 suites, 126 tests) |
| `pnpm test:e2e` | Run real-`testdb` integration tests (8 suites, 41 tests) |
| `pnpm check` | Prettier + ESLint + `tsc --noEmit` + `nest build` + unit tests |
| `pnpm check:all` | `db:validate` + `check` + `test:e2e` |

---

## Directory Structure

```text
.
├── docs/
│   ├── ARCHITECTURE.md               # Top-level architecture overview
│   ├── architecture/                 # Feature specs, sequence & BPMN diagrams
│   ├── schema.md                     # 17-table, 13-enum schema & 3NF rationale
│   ├── erd.mmd / erd.png             # Entity-Relationship Diagram
│   └── queries.md                    # Complex analytical SQL queries & outputs
├── prisma/
│   ├── enums/                        # 13 PostgreSQL enum files
│   ├── models/                       # 17 Prisma model files
│   ├── migrations/                   # Incremental SQL migrations + CHECK constraints
│   └── seed.ts                       # Idempotent demo seed
├── src/
│   ├── auth/                         # Signup, email verify, login, refresh rotation, reset
│   ├── users/                        # Profile, role management, soft delete
│   ├── players/                      # Player directory & Elo ratings
│   ├── teams/                        # Team creation & roster management
│   ├── clubs/                        # Clubs & billiard tables inventory
│   ├── sponsors/                     # Sponsor directory
│   ├── payments/                     # PaymentGatewayPort, Stub & Stripe adapters, webhooks, queues
│   ├── tournaments/                  # Tournaments, sponsors, paid holds, retry-payment
│   ├── matches/                      # Table locking, handicaps, scoring, Elo K=32
│   ├── analytics/                    # 4 complex parameterized SQL analytical endpoints
│   ├── mailer/                       # BullMQ email queue + Nodemailer
│   ├── token-cleanup/                # Hourly expired-token BullMQ scheduler
│   └── health/                       # /health & /ready probes
└── test/
    ├── helpers/                      # test-app.ts, global-setup.ts, truncate.ts
    └── integration/                  # Serial real-DB Supertest suites
```

---

## Key API Examples

### Register & Pay for a Tournament (Stripe or Stub)
```bash
# 1. Login
curl -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"alice@billiard-crm.local","password":"DemoPassword123!"}'

# 2. Register for an open paid tournament (returns checkoutUrl + holdExpiresAt)
curl -X POST http://localhost:3000/api/tournaments/<tournamentId>/registrations \
  -H "Authorization: Bearer <accessToken>" \
  -H "Content-Type: application/json" \
  -d '{}'

# 3. Retry payment within active hold window (max 3 attempts)
curl -X POST http://localhost:3000/api/tournaments/<tournamentId>/registrations/<regId>/retry-payment \
  -H "Authorization: Bearer <accessToken>"
```

### Analytical Queries
```bash
curl "http://localhost:3000/api/analytics/leaderboard?minMatches=1&limit=10"
curl "http://localhost:3000/api/analytics/clubs/financials?city=Kyiv"
curl "http://localhost:3000/api/analytics/disciplines/top-players?topN=3"
curl "http://localhost:3000/api/analytics/trends/monthly?months=12"
```

---

## Documentation

- **Architecture & Feature Specs:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- **Database Schema & ERD:** [docs/schema.md](docs/schema.md) · [docs/erd.png](docs/erd.png)
- **Database ADRs (Locking, Transactions, Schema):** [docs/database-adrs.md](docs/database-adrs.md)
- **Analytical SQL Queries:** [docs/queries.md](docs/queries.md)
- **Payment System & Stripe Test Mode:** [docs/architecture/tournament-registration-and-payments/README.md](docs/architecture/tournament-registration-and-payments/README.md)
