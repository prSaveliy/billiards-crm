import { Injectable } from '@nestjs/common';
import { AnalyticsRepository } from './analytics.repository';
import {
  ClubFinancialsQueryDto,
  DisciplineTopPlayersQueryDto,
  LeaderboardQueryDto,
  MonthlyTrendsQueryDto,
} from './dto/analytics-query.dto';
import {
  ClubFinancialEntryDto,
  DisciplineTopPlayerDto,
  LeaderboardEntryDto,
  MonthlyTrendEntryDto,
} from './dto/analytics-response.dto';

@Injectable()
export class AnalyticsService {
  constructor(private readonly analyticsRepository: AnalyticsRepository) {}

  async getLeaderboard(
    query: LeaderboardQueryDto,
  ): Promise<LeaderboardEntryDto[]> {
    const rows = await this.analyticsRepository.getLeaderboard(
      query.minMatches,
      query.limit,
    );

    return rows.map(row => ({
      rank: Number(row.rank),
      playerId: row.player_id,
      playerName: row.player_name,
      eloRating: Number(row.elo_rating),
      sportsTitle: row.sports_title,
      matchesPlayed: Number(row.matches_played),
      wins: Number(row.wins),
      winRatePct: Number(row.win_rate_pct),
      avgFramesWon: Number(row.avg_frames_won),
    }));
  }

  async getClubFinancials(
    query: ClubFinancialsQueryDto,
  ): Promise<ClubFinancialEntryDto[]> {
    const rows = await this.analyticsRepository.getClubFinancials(query.city);

    return rows.map(row => ({
      clubId: row.club_id,
      clubName: row.club_name,
      city: row.city,
      tournamentsHosted: Number(row.tournaments_hosted),
      paidRegistrations: Number(row.paid_registrations),
      totalEntryRevenue: Number(row.total_entry_revenue),
      totalSponsorRevenue: Number(row.total_sponsor_revenue),
      totalPrizePool: Number(row.total_prize_pool),
      netBalance: Number(row.net_balance),
      avgClubNetBalance: Number(row.avg_club_net_balance),
      netBalanceVsAvg: Number(row.net_balance_vs_avg),
    }));
  }

  async getDisciplineTopPlayers(
    query: DisciplineTopPlayersQueryDto,
  ): Promise<DisciplineTopPlayerDto[]> {
    const rows = await this.analyticsRepository.getDisciplineTopPlayers(
      query.topN,
      query.minMatches,
    );

    return rows.map(row => ({
      discipline: row.discipline,
      disciplineRank: Number(row.discipline_rank),
      playerId: row.player_id,
      playerName: row.player_name,
      eloRating: Number(row.elo_rating),
      matchesPlayed: Number(row.matches_played),
      wins: Number(row.wins),
      winRatePct: Number(row.win_rate_pct),
    }));
  }

  async getMonthlyTrends(
    query: MonthlyTrendsQueryDto,
  ): Promise<MonthlyTrendEntryDto[]> {
    const rows = await this.analyticsRepository.getMonthlyTrends(query.months);

    return rows.map(row => ({
      month: row.month,
      completedMatches: Number(row.completed_matches),
      activeTournaments: Number(row.active_tournaments),
      uniquePlayers: Number(row.unique_players),
      avgFramesPerMatch: Number(row.avg_frames_per_match),
      prevMonthMatches:
        row.prev_month_matches === null ? null : Number(row.prev_month_matches),
      matchesMomDelta:
        row.matches_mom_delta === null ? null : Number(row.matches_mom_delta),
    }));
  }
}
