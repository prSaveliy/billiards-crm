# Architecture — Analytics Module

> **Status:** Locked  
> **SQL Reference & Sample Outputs:** [docs/queries.md](../queries.md)

## 1. Purpose & Design Rules

`AnalyticsModule` implements four complex, read-only analytical SQL queries required by the Databases coursework rubric ([docs/course_work.md](../course_work.md)):

- **100% Parameterized `Prisma.sql`:** Every query runs through `prisma.$queryRaw(Prisma.sql\`...\`)` — never `$queryRawUnsafe` or string interpolation.
- **Public Read-Only Endpoints:** All 4 endpoints are `@Public()` `GET` routes with validated query DTOs (`class-validator` + `@Type(() => Number)`).
- **Explicit Response DTOs:** Raw SQL rows (which return `bigint`/`string`/`Decimal` for PostgreSQL `COUNT`/`SUM`/`NUMERIC`) are explicitly mapped into typed Swagger response DTOs in `AnalyticsService`.
- **Historical Data Preservation:** Soft-deleted users (`deleted_at IS NOT NULL`) remain included in historical match & tournament analytics (per `AGENTS.md` §6), while exposing `isActive` or filtering only where appropriate.

## 2. Endpoints

| Method | Path | Query Params | SQL Techniques Used |
|---|---|---|---|
| `GET` | `/api/analytics/leaderboard` | `minMatches` (default `1`), `limit` (default `20`, max `100`) | 4-table `JOIN` (`users`, `player`, `match_participant`, `match`), `GROUP BY ... HAVING`, `RANK() OVER`, win-rate & avg-frames aggregation |
| `GET` | `/api/analytics/clubs/financials` | `city` (optional) | Multi-CTE (`entry_revenue`, `sponsor_revenue`), 4-table `JOIN` (`club`, `tournament`, `tournament_registration`, `tournament_sponsor`), `AVG() OVER()` global benchmark, net balance |
| `GET` | `/api/analytics/disciplines/top-players` | `topN` (default `3`, max `20`), `minMatches` (default `1`) | CTE + 5-table `JOIN` (`tournament`, `match`, `match_participant`, `player`, `users`), `ROW_NUMBER() OVER (PARTITION BY discipline ORDER BY ...)` |
| `GET` | `/api/analytics/trends/monthly` | `months` (default `12`, max `36`) | CTE + `DATE_TRUNC('month', m.finished_at)`, `COUNT(DISTINCT ...)`, `LAG() OVER (ORDER BY month)` month-over-month delta |

## 3. Module Layout

```text
src/analytics/
├── analytics.module.ts
├── analytics.controller.ts
├── analytics.service.ts
├── analytics.service.spec.ts
├── analytics.repository.ts
└── dto/
    ├── analytics-query.dto.ts
    └── analytics-response.dto.ts
```
