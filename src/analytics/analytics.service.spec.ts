import { discipline, sports_title } from '../../generated/prisma/client';
import type { AnalyticsRepository } from './analytics.repository';
import { AnalyticsService } from './analytics.service';

describe('AnalyticsService', () => {
  const makeService = () => {
    const repo = {
      getLeaderboard: jest.fn(),
      getClubFinancials: jest.fn(),
      getDisciplineTopPlayers: jest.fn(),
      getMonthlyTrends: jest.fn(),
    } as unknown as jest.Mocked<AnalyticsRepository>;

    return { service: new AnalyticsService(repo), repo };
  };

  it('maps leaderboard SQL rows into LeaderboardEntryDto', async () => {
    const { service, repo } = makeService();
    repo.getLeaderboard.mockResolvedValue([
      {
        rank: 1,
        player_id: 'p-1',
        player_name: 'Alice Cue',
        elo_rating: 1720,
        sports_title: sports_title.MASTER_OF_SPORTS,
        matches_played: 10,
        wins: 8,
        win_rate_pct: 80,
        avg_frames_won: 4.5,
      },
    ]);

    const res = await service.getLeaderboard({ minMatches: 2, limit: 10 });

    expect(repo.getLeaderboard.mock.calls).toEqual([[2, 10]]);
    expect(res).toEqual([
      {
        rank: 1,
        playerId: 'p-1',
        playerName: 'Alice Cue',
        eloRating: 1720,
        sportsTitle: sports_title.MASTER_OF_SPORTS,
        matchesPlayed: 10,
        wins: 8,
        winRatePct: 80,
        avgFramesWon: 4.5,
      },
    ]);
  });

  it('maps club financials, discipline top players, and monthly trends with nullable deltas', async () => {
    const { service, repo } = makeService();
    repo.getClubFinancials.mockResolvedValue([
      {
        club_id: 'c-1',
        club_name: 'Kyiv Club',
        city: 'Kyiv',
        tournaments_hosted: 2,
        paid_registrations: 10,
        total_entry_revenue: 5000,
        total_sponsor_revenue: 3000,
        total_prize_pool: 6000,
        net_balance: 2000,
        avg_club_net_balance: 1500,
        net_balance_vs_avg: 500,
      },
    ]);
    repo.getDisciplineTopPlayers.mockResolvedValue([
      {
        discipline: discipline.POOL_9_BALL,
        discipline_rank: 1,
        player_id: 'p-1',
        player_name: 'Alice Cue',
        elo_rating: 1720,
        matches_played: 5,
        wins: 4,
        win_rate_pct: 80,
      },
    ]);
    repo.getMonthlyTrends.mockResolvedValue([
      {
        month: '2026-11',
        completed_matches: 4,
        active_tournaments: 1,
        unique_players: 6,
        avg_frames_per_match: 7.5,
        prev_month_matches: null,
        matches_mom_delta: null,
      },
      {
        month: '2026-12',
        completed_matches: 7,
        active_tournaments: 2,
        unique_players: 8,
        avg_frames_per_match: 8,
        prev_month_matches: 4,
        matches_mom_delta: 3,
      },
    ]);

    const financials = await service.getClubFinancials({ city: 'Kyiv' });
    const topPlayers = await service.getDisciplineTopPlayers({
      topN: 3,
      minMatches: 1,
    });
    const trends = await service.getMonthlyTrends({ months: 6 });

    expect(financials[0]?.netBalanceVsAvg).toBe(500);
    expect(topPlayers[0]?.disciplineRank).toBe(1);
    expect(trends[0]?.matchesMomDelta).toBeNull();
    expect(trends[1]?.matchesMomDelta).toBe(3);
  });
});
