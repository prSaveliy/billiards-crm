import { Injectable } from '@nestjs/common';
import {
  discipline,
  Prisma,
  sports_title,
} from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface LeaderboardSqlRow {
  rank: number;
  player_id: string;
  player_name: string;
  elo_rating: number;
  sports_title: sports_title;
  matches_played: number;
  wins: number;
  win_rate_pct: number;
  avg_frames_won: number;
}

export interface ClubFinancialSqlRow {
  club_id: string;
  club_name: string;
  city: string;
  tournaments_hosted: number;
  paid_registrations: number;
  total_entry_revenue: number;
  total_sponsor_revenue: number;
  total_prize_pool: number;
  net_balance: number;
  avg_club_net_balance: number;
  net_balance_vs_avg: number;
}

export interface DisciplineTopPlayerSqlRow {
  discipline: discipline;
  discipline_rank: number;
  player_id: string;
  player_name: string;
  elo_rating: number;
  matches_played: number;
  wins: number;
  win_rate_pct: number;
}

export interface MonthlyTrendSqlRow {
  month: string;
  completed_matches: number;
  active_tournaments: number;
  unique_players: number;
  avg_frames_per_match: number;
  prev_month_matches: number | null;
  matches_mom_delta: number | null;
}

@Injectable()
export class AnalyticsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async getLeaderboard(
    minMatches: number,
    limit: number,
  ): Promise<LeaderboardSqlRow[]> {
    return this.prisma.$queryRaw<LeaderboardSqlRow[]>(Prisma.sql`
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
      HAVING COUNT(mp.match_participant_id) >= ${minMatches}
      ORDER BY rank ASC, player_name ASC
      LIMIT ${limit}
    `);
  }

  async getClubFinancials(city?: string): Promise<ClubFinancialSqlRow[]> {
    const cityFilter =
      city && city.trim().length > 0
        ? Prisma.sql`WHERE c.city ILIKE ${city.trim()}`
        : Prisma.empty;

    return this.prisma.$queryRaw<ClubFinancialSqlRow[]>(Prisma.sql`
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
        ${cityFilter}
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
      ORDER BY net_balance DESC, club_name ASC
    `);
  }

  async getDisciplineTopPlayers(
    topN: number,
    minMatches: number,
  ): Promise<DisciplineTopPlayerSqlRow[]> {
    return this.prisma.$queryRaw<DisciplineTopPlayerSqlRow[]>(Prisma.sql`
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
        HAVING COUNT(mp.match_participant_id) >= ${minMatches}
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
      WHERE discipline_rank <= ${topN}
      ORDER BY discipline ASC, discipline_rank ASC
    `);
  }

  async getMonthlyTrends(months: number): Promise<MonthlyTrendSqlRow[]> {
    const offsetMonths = Math.max(0, months - 1);

    return this.prisma.$queryRaw<MonthlyTrendSqlRow[]>(Prisma.sql`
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
          AND m.finished_at >= DATE_TRUNC('month', NOW()) - (${offsetMonths} * INTERVAL '1 month')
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
      ORDER BY month_start ASC
    `);
  }
}
