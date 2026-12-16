# Analytical SQL Queries — Billiard CRM Backend

This document details all four complex analytical queries implemented in [`src/analytics/analytics.repository.ts`](../src/analytics/analytics.repository.ts) using parameterized `Prisma.sql` templates (never `$queryRawUnsafe`).

---

## 1. Ranked Player Leaderboard (`GET /api/analytics/leaderboard`)

### Business Question
> Which active and historical players rank highest by Elo rating and match victories among entrants who have completed at least `N` matches, and what are their win rates and average frames won per match?

### SQL Query
```sql
SELECT
  RANK() OVER (
    ORDER BY
      COALESCE(p.rating, 0) DESC,
      COUNT(*) FILTER (WHERE mp.is_winner = true) DESC
  )::int AS rank,
  p.player_id,
  CONCAT(u.first_name, ' ', u.last_name) AS player_name,
  COALESCE(p.rating, 0)::int AS elo_rating,
  p.sports_title,
  COUNT(mp.match_participant_id)::int AS matches_played,
  COUNT(*) FILTER (WHERE mp.is_winner = true)::int AS wins,
  ROUND(
    100.0 * COUNT(*) FILTER (WHERE mp.is_winner = true)
      / NULLIF(COUNT(mp.match_participant_id), 0),
    2
  )::float8 AS win_rate_pct,
  ROUND(COALESCE(AVG(mp.frames_won), 0), 2)::float8 AS avg_frames_won
FROM player p
INNER JOIN users u
  ON u.user_id = p.person_id
INNER JOIN match_participant mp
  ON mp.player_id = p.player_id
INNER JOIN match m
  ON m.match_id = mp.match_id
WHERE m.match_status = 'COMPLETED'
GROUP BY
  p.player_id,
  u.first_name,
  u.last_name,
  p.rating,
  p.sports_title
HAVING COUNT(mp.match_participant_id) >= $1
ORDER BY rank ASC, player_name ASC
LIMIT $2;
```

### Step-by-Step Explanation
1. **4-Table `INNER JOIN`:** Links `player` → `users` (display name) → `match_participant` (per-match performance) → `match` (status filter).
2. **Completed Matches Only:** `WHERE m.match_status = 'COMPLETED'` excludes scheduled, in-progress, or cancelled matches.
3. **Conditional Aggregation:** PostgreSQL's `COUNT(*) FILTER (WHERE mp.is_winner = true)` computes wins cleanly alongside total matches and `AVG(mp.frames_won)`.
4. **Post-Aggregation Filter (`HAVING`):** Excludes players with fewer than `minMatches` (`$1`) completed matches.
5. **Window Function (`RANK()`):** Assigns tied ranks ordered by `elo_rating DESC`, breaking ties by total wins.

### Sample Output
```json
[
  {
    "rank": 1,
    "playerId": "019b2a10-...",
    "playerName": "Alice Pro",
    "eloRating": 1750,
    "sportsTitle": "MASTER_OF_SPORTS",
    "matchesPlayed": 3,
    "wins": 2,
    "winRatePct": 66.67,
    "avgFramesWon": 4
  },
  {
    "rank": 2,
    "playerId": "019b2a11-...",
    "playerName": "Bob Mid",
    "eloRating": 1620,
    "sportsTitle": "FIRST_CATEGORY",
    "matchesPlayed": 2,
    "wins": 1,
    "winRatePct": 50,
    "avgFramesWon": 3.5
  }
]
```

---

## 2. Club Financial Performance vs. Network Average (`GET /api/analytics/clubs/financials`)

### Business Question
> For each billiard club (optionally filtered by city), how much revenue did it generate from paid tournament entry fees and sponsor contributions compared to prize pools paid out, and how does its net balance compare against the network-wide club average?

### SQL Query
```sql
WITH entry_revenue AS (
  SELECT
    t.club_id,
    COUNT(tr.tournament_registration_id)::int AS paid_registrations,
    COALESCE(SUM(t.entry_fee), 0)::numeric(12, 2) AS total_entry_revenue
  FROM tournament t
  INNER JOIN tournament_registration tr
    ON tr.tournament_id = t.tournament_id
  WHERE tr.payment_status = 'PAID'
  GROUP BY t.club_id
),
sponsor_revenue AS (
  SELECT
    t.club_id,
    COALESCE(SUM(ts.contribution_amount), 0)::numeric(12, 2) AS total_sponsor_revenue
  FROM tournament t
  INNER JOIN tournament_sponsor ts
    ON ts.tournament_id = t.tournament_id
  GROUP BY t.club_id
),
club_summary AS (
  SELECT
    c.club_id,
    c.club_name,
    c.city,
    COUNT(t.tournament_id)::int AS tournaments_hosted,
    COALESCE(er.paid_registrations, 0)::int AS paid_registrations,
    COALESCE(er.total_entry_revenue, 0)::numeric(12, 2) AS total_entry_revenue,
    COALESCE(sr.total_sponsor_revenue, 0)::numeric(12, 2) AS total_sponsor_revenue,
    COALESCE(SUM(t.prize_pool), 0)::numeric(12, 2) AS total_prize_pool,
    (
      COALESCE(er.total_entry_revenue, 0)
      + COALESCE(sr.total_sponsor_revenue, 0)
      - COALESCE(SUM(t.prize_pool), 0)
    )::numeric(12, 2) AS net_balance
  FROM club c
  LEFT JOIN tournament t
    ON t.club_id = c.club_id
  LEFT JOIN entry_revenue er
    ON er.club_id = c.club_id
  LEFT JOIN sponsor_revenue sr
    ON sr.club_id = c.club_id
  -- Optional: WHERE c.city ILIKE $1
  GROUP BY
    c.club_id,
    c.club_name,
    c.city,
    er.paid_registrations,
    er.total_entry_revenue,
    sr.total_sponsor_revenue
)
SELECT
  club_id,
  club_name,
  city,
  tournaments_hosted,
  paid_registrations,
  total_entry_revenue::float8 AS total_entry_revenue,
  total_sponsor_revenue::float8 AS total_sponsor_revenue,
  total_prize_pool::float8 AS total_prize_pool,
  net_balance::float8 AS net_balance,
  ROUND(AVG(net_balance) OVER (), 2)::float8 AS avg_club_net_balance,
  ROUND(net_balance - AVG(net_balance) OVER (), 2)::float8 AS net_balance_vs_avg
FROM club_summary
ORDER BY net_balance DESC, club_name ASC;
```

### Step-by-Step Explanation
1. **Fan-Out Prevention via Separate CTEs:** Aggregating `tournament_registration` (`entry_revenue`) and `tournament_sponsor` (`sponsor_revenue`) in independent CTEs prevents the classic SQL M:N join multiplication bug (where joining both directly would multiply entry fees by sponsor count).
2. **Paid-Only Entry Fees:** `WHERE tr.payment_status = 'PAID'` excludes unpaid `PENDING`, `WAIVED`, and `REFUNDED` registrations.
3. **4-Table Coverage + Zero-Tournament Clubs:** `LEFT JOIN` from `club` ensures newly opened clubs with zero tournaments still appear with `0` totals.
4. **Window Benchmark (`AVG(net_balance) OVER ()`):** Computes the overall average net balance across all matched clubs and each club's variance from that benchmark in a single pass.

### Sample Output
```json
[
  {
    "clubId": "019b2a20-...",
    "clubName": "Kyiv Grand Cue",
    "city": "Kyiv",
    "tournamentsHosted": 1,
    "paidRegistrations": 2,
    "totalEntryRevenue": 1000,
    "totalSponsorRevenue": 1000,
    "totalPrizePool": 1500,
    "netBalance": 500,
    "avgClubNetBalance": -100,
    "netBalanceVsAvg": 600
  }
]
```

---

## 3. Top-N Players per Billiard Discipline (`GET /api/analytics/disciplines/top-players`)

### Business Question
> Who are the top `N` performers within each billiard discipline (`POOL_8_BALL`, `POOL_9_BALL`, `SNOOKER`, `FREE_PYRAMID`, etc.) based on completed match wins, win rate, and Elo rating?

### SQL Query
```sql
WITH discipline_stats AS (
  SELECT
    t.discipline,
    p.player_id,
    CONCAT(u.first_name, ' ', u.last_name) AS player_name,
    COALESCE(p.rating, 0)::int AS elo_rating,
    COUNT(mp.match_participant_id)::int AS matches_played,
    COUNT(*) FILTER (WHERE mp.is_winner = true)::int AS wins,
    ROUND(
      100.0 * COUNT(*) FILTER (WHERE mp.is_winner = true)
        / NULLIF(COUNT(mp.match_participant_id), 0),
      2
    )::float8 AS win_rate_pct
  FROM tournament t
  INNER JOIN match m
    ON m.tournament_id = t.tournament_id
  INNER JOIN match_participant mp
    ON mp.match_id = m.match_id
  INNER JOIN player p
    ON p.player_id = mp.player_id
  INNER JOIN users u
    ON u.user_id = p.person_id
  WHERE m.match_status = 'COMPLETED'
  GROUP BY
    t.discipline,
    p.player_id,
    u.first_name,
    u.last_name,
    p.rating
  HAVING COUNT(mp.match_participant_id) >= $1
),
ranked AS (
  SELECT
    discipline,
    ROW_NUMBER() OVER (
      PARTITION BY discipline
      ORDER BY wins DESC, win_rate_pct DESC, elo_rating DESC, player_id ASC
    )::int AS discipline_rank,
    player_id,
    player_name,
    elo_rating,
    matches_played,
    wins,
    win_rate_pct
  FROM discipline_stats
)
SELECT
  discipline,
  discipline_rank,
  player_id,
  player_name,
  elo_rating,
  matches_played,
  wins,
  win_rate_pct
FROM ranked
WHERE discipline_rank <= $2
ORDER BY discipline ASC, discipline_rank ASC;
```

### Step-by-Step Explanation
1. **5-Table Join:** Traverses `tournament` → `match` → `match_participant` → `player` → `users` to associate each completed match performance with its tournament's `discipline`.
2. **Per-Discipline Aggregation (`GROUP BY` + `HAVING`):** Summarizes matches played, wins, and win percentage per `(discipline, player)`.
3. **Partitioned Top-N (`ROW_NUMBER() OVER (PARTITION BY discipline ...)`):** Ranks players independently inside each discipline and filters `WHERE discipline_rank <= $2` in the outer query.

### Sample Output
```json
[
  {
    "discipline": "POOL_9_BALL",
    "disciplineRank": 1,
    "playerId": "019b2a10-...",
    "playerName": "Alice Pro",
    "eloRating": 1750,
    "matchesPlayed": 2,
    "wins": 2,
    "winRatePct": 100
  },
  {
    "discipline": "SNOOKER",
    "disciplineRank": 1,
    "playerId": "019b2a11-...",
    "playerName": "Bob Mid",
    "eloRating": 1620,
    "matchesPlayed": 1,
    "wins": 1,
    "winRatePct": 100
  }
]
```

---

## 4. Monthly Match Activity & Month-over-Month Growth (`GET /api/analytics/trends/monthly`)

### Business Question
> How many matches, active tournaments, and unique players completed play each month over the trailing `N` months, and what is the month-over-month change in match volume?

### SQL Query
```sql
WITH monthly_activity AS (
  SELECT
    DATE_TRUNC('month', m.finished_at) AS month_start,
    COUNT(DISTINCT m.match_id)::int AS completed_matches,
    COUNT(DISTINCT m.tournament_id)::int AS active_tournaments,
    COUNT(DISTINCT mp.player_id)::int AS unique_players,
    ROUND(
      COALESCE(
        SUM(COALESCE(mp.frames_won, 0))::numeric
          / NULLIF(COUNT(DISTINCT m.match_id), 0),
        0
      ),
      2
    )::float8 AS avg_frames_per_match
  FROM match m
  LEFT JOIN match_participant mp
    ON mp.match_id = m.match_id
  WHERE m.match_status = 'COMPLETED'
    AND m.finished_at IS NOT NULL
    AND m.finished_at >= DATE_TRUNC('month', NOW()) - ($1 * INTERVAL '1 month')
  GROUP BY DATE_TRUNC('month', m.finished_at)
)
SELECT
  TO_CHAR(month_start, 'YYYY-MM') AS month,
  completed_matches,
  active_tournaments,
  unique_players,
  avg_frames_per_match,
  LAG(completed_matches) OVER (ORDER BY month_start)::int AS prev_month_matches,
  (
    completed_matches - LAG(completed_matches) OVER (ORDER BY month_start)
  )::int AS matches_mom_delta
FROM monthly_activity
ORDER BY month_start ASC;
```

### Step-by-Step Explanation
1. **Time Bucketing (`DATE_TRUNC`):** Groups completed matches into calendar months over the trailing window.
2. **Distinct Counts & Frame Intensity:** Uses `COUNT(DISTINCT ...)` to prevent participant-row fan-out while summing total frames per match.
3. **Time-Series Delta (`LAG() OVER`):** Compares each month's completed match volume to the immediately preceding active month (`null` for the first month in the window).

### Sample Output
```json
[
  {
    "month": "2026-11",
    "completedMatches": 1,
    "activeTournaments": 1,
    "uniquePlayers": 2,
    "avgFramesPerMatch": 8,
    "prevMonthMatches": null,
    "matchesMomDelta": null
  },
  {
    "month": "2026-12",
    "completedMatches": 2,
    "activeTournaments": 2,
    "uniquePlayers": 3,
    "avgFramesPerMatch": 6,
    "prevMonthMatches": 1,
    "matchesMomDelta": 1
  }
]
```
