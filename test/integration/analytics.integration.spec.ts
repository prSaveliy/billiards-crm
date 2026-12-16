import type { Server } from 'node:http';
import request from 'supertest';
import {
  discipline,
  format,
  match_stage,
  match_status,
  participant_side,
  payment_status,
  sports_title,
  tournament_status,
  user_role,
} from '../../generated/prisma/client';
import { createTestApp, TestAppContext } from '../helpers/test-app';
import { truncateAllTables } from '../helpers/truncate';

describe('Analytics (integration)', () => {
  let ctx: TestAppContext;
  let httpServer: Server;

  beforeAll(async () => {
    ctx = await createTestApp();
    httpServer = ctx.app.getHttpServer() as Server;
  });

  beforeEach(async () => {
    await truncateAllTables(ctx.prisma);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  async function seedAnalyticalDataset() {
    const director = await ctx.prisma.users.create({
      data: {
        first_name: 'Oleg',
        last_name: 'Director',
        email: 'director-ana@club.local',
        password_hash: 'hash',
        date_of_birth: new Date('1985-01-01'),
        role: user_role.DIRECTOR,
        email_verified_at: new Date(),
      },
    });

    const p1User = await ctx.prisma.users.create({
      data: {
        first_name: 'Alice',
        last_name: 'Pro',
        email: 'alice-ana@club.local',
        password_hash: 'hash',
        date_of_birth: new Date('1992-03-15'),
        email_verified_at: new Date(),
      },
    });
    const p1 = await ctx.prisma.player.create({
      data: {
        person_id: p1User.user_id,
        rating: 1750,
        sports_title: sports_title.MASTER_OF_SPORTS,
      },
    });

    const p2User = await ctx.prisma.users.create({
      data: {
        first_name: 'Bob',
        last_name: 'Mid',
        email: 'bob-ana@club.local',
        password_hash: 'hash',
        date_of_birth: new Date('1994-06-20'),
        email_verified_at: new Date(),
      },
    });
    const p2 = await ctx.prisma.player.create({
      data: {
        person_id: p2User.user_id,
        rating: 1620,
        sports_title: sports_title.FIRST_CATEGORY,
      },
    });

    const p3User = await ctx.prisma.users.create({
      data: {
        first_name: 'Carl',
        last_name: 'Rookie',
        email: 'carl-ana@club.local',
        password_hash: 'hash',
        date_of_birth: new Date('1998-09-10'),
        email_verified_at: new Date(),
      },
    });
    const p3 = await ctx.prisma.player.create({
      data: {
        person_id: p3User.user_id,
        rating: 1500,
        sports_title: sports_title.NONE,
      },
    });

    const clubKyiv = await ctx.prisma.club.create({
      data: {
        club_name: 'Kyiv Grand Cue',
        city: 'Kyiv',
        address: '10 Khreshchatyk St',
      },
    });
    const clubLviv = await ctx.prisma.club.create({
      data: {
        club_name: 'Lviv Snooker Hall',
        city: 'Lviv',
        address: '5 Rynok Sq',
      },
    });

    const sponsor = await ctx.prisma.sponsor.create({
      data: {
        sponsor_name: 'Predator Cues',
        contact_email: 'sponsor@predator.example',
      },
    });

    const now = new Date();
    const prevMonthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 10, 10, 0, 0),
    );
    const prevMonthEnd = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 10, 12, 0, 0),
    );
    const currMonthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 5, 10, 0, 0),
    );
    const currMonthEnd = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 5, 12, 0, 0),
    );

    // Tournament 1 (Kyiv, POOL_9_BALL): entry_fee=500, prize_pool=1500, sponsor=1000, 2 PAID -> net = 1000 + 1000 - 1500 = 500
    const t1 = await ctx.prisma.tournament.create({
      data: {
        club_id: clubKyiv.club_id,
        director_id: director.user_id,
        tournament_name: 'Kyiv 9-Ball Open',
        max_participants: 8,
        entry_fee: 500,
        prize_pool: 1500,
        discipline: discipline.POOL_9_BALL,
        format: format.SINGLE_ELIMINATION,
        tournament_status: tournament_status.FINISHED,
        registration_deadline: prevMonthStart,
        start_date: prevMonthStart,
        end_date: prevMonthEnd,
        tournament_sponsor: {
          create: {
            sponsor_id: sponsor.sponsor_id,
            contribution_amount: 1000,
          },
        },
        tournament_registration: {
          create: [
            {
              player_id: p1.player_id,
              payment_status: payment_status.PAID,
            },
            {
              player_id: p2.player_id,
              payment_status: payment_status.PAID,
            },
            {
              player_id: p3.player_id,
              payment_status: payment_status.PENDING,
            },
          ],
        },
      },
    });

    // Tournament 2 (Lviv, SNOOKER): entry_fee=300, prize_pool=1000, 1 PAID -> net = 300 + 0 - 1000 = -700
    const t2 = await ctx.prisma.tournament.create({
      data: {
        club_id: clubLviv.club_id,
        director_id: director.user_id,
        tournament_name: 'Lviv Snooker Masters',
        max_participants: 8,
        entry_fee: 300,
        prize_pool: 1000,
        discipline: discipline.SNOOKER,
        format: format.SINGLE_ELIMINATION,
        tournament_status: tournament_status.FINISHED,
        registration_deadline: currMonthStart,
        start_date: currMonthStart,
        end_date: currMonthEnd,
        tournament_registration: {
          create: [
            {
              player_id: p1.player_id,
              payment_status: payment_status.PAID,
            },
          ],
        },
      },
    });

    // Match 1 (prev month, POOL_9_BALL): Alice beats Bob 5-3
    await ctx.prisma.match.create({
      data: {
        tournament_id: t1.tournament_id,
        stage: match_stage.FINAL,
        race_to_frames: 5,
        match_status: match_status.COMPLETED,
        started_at: prevMonthStart,
        finished_at: prevMonthEnd,
        match_participant: {
          create: [
            {
              player_id: p1.player_id,
              side: participant_side.SIDE_1,
              frames_won: 5,
              is_winner: true,
            },
            {
              player_id: p2.player_id,
              side: participant_side.SIDE_2,
              frames_won: 3,
              is_winner: false,
            },
          ],
        },
      },
    });

    // Match 2 (curr month, POOL_9_BALL): Alice beats Carl 5-1
    await ctx.prisma.match.create({
      data: {
        tournament_id: t1.tournament_id,
        stage: match_stage.SEMIFINAL,
        race_to_frames: 5,
        match_status: match_status.COMPLETED,
        started_at: currMonthStart,
        finished_at: currMonthEnd,
        match_participant: {
          create: [
            {
              player_id: p1.player_id,
              side: participant_side.SIDE_1,
              frames_won: 5,
              is_winner: true,
            },
            {
              player_id: p3.player_id,
              side: participant_side.SIDE_2,
              frames_won: 1,
              is_winner: false,
            },
          ],
        },
      },
    });

    // Match 3 (curr month, SNOOKER): Bob beats Alice 4-2
    await ctx.prisma.match.create({
      data: {
        tournament_id: t2.tournament_id,
        stage: match_stage.FINAL,
        race_to_frames: 4,
        match_status: match_status.COMPLETED,
        started_at: currMonthStart,
        finished_at: currMonthEnd,
        match_participant: {
          create: [
            {
              player_id: p2.player_id,
              side: participant_side.SIDE_1,
              frames_won: 4,
              is_winner: true,
            },
            {
              player_id: p1.player_id,
              side: participant_side.SIDE_2,
              frames_won: 2,
              is_winner: false,
            },
          ],
        },
      },
    });

    return {
      p1Id: p1.player_id,
      p2Id: p2.player_id,
      p3Id: p3.player_id,
    };
  }

  it('computes ranked leaderboard with win rate, avg frames, and HAVING minMatches filter', async () => {
    const { p1Id, p2Id } = await seedAnalyticalDataset();

    const res = await request(httpServer)
      .get('/api/analytics/leaderboard?minMatches=2&limit=10')
      .expect(200);

    const rows = res.body as Array<{
      rank: number;
      playerId: string;
      matchesPlayed: number;
      wins: number;
      winRatePct: number;
      avgFramesWon: number;
    }>;

    // Carl only played 1 match -> excluded by HAVING minMatches >= 2
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      rank: 1,
      playerId: p1Id,
      matchesPlayed: 3,
      wins: 2,
      winRatePct: 66.67,
      avgFramesWon: 4,
    });
    expect(rows[1]).toMatchObject({
      rank: 2,
      playerId: p2Id,
      matchesPlayed: 2,
      wins: 1,
      winRatePct: 50,
      avgFramesWon: 3.5,
    });
  });

  it('computes club financials with CTEs and AVG() OVER global benchmark', async () => {
    await seedAnalyticalDataset();

    const res = await request(httpServer)
      .get('/api/analytics/clubs/financials')
      .expect(200);

    const rows = res.body as Array<{
      clubName: string;
      paidRegistrations: number;
      totalEntryRevenue: number;
      totalSponsorRevenue: number;
      totalPrizePool: number;
      netBalance: number;
      avgClubNetBalance: number;
      netBalanceVsAvg: number;
    }>;

    // Kyiv net = 500, Lviv net = -700 -> avg = -100
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      clubName: 'Kyiv Grand Cue',
      paidRegistrations: 2,
      totalEntryRevenue: 1000,
      totalSponsorRevenue: 1000,
      totalPrizePool: 1500,
      netBalance: 500,
      avgClubNetBalance: -100,
      netBalanceVsAvg: 600,
    });
    expect(rows[1]).toMatchObject({
      clubName: 'Lviv Snooker Hall',
      paidRegistrations: 1,
      totalEntryRevenue: 300,
      totalSponsorRevenue: 0,
      totalPrizePool: 1000,
      netBalance: -700,
      avgClubNetBalance: -100,
      netBalanceVsAvg: -600,
    });

    // City filter
    const kyivOnly = await request(httpServer)
      .get('/api/analytics/clubs/financials?city=kyiv')
      .expect(200);
    expect(kyivOnly.body as unknown[]).toHaveLength(1);
  });

  it('computes top-N players per discipline using ROW_NUMBER() PARTITION BY', async () => {
    const { p1Id, p2Id } = await seedAnalyticalDataset();

    const res = await request(httpServer)
      .get('/api/analytics/disciplines/top-players?topN=1&minMatches=1')
      .expect(200);

    const rows = res.body as Array<{
      discipline: discipline;
      disciplineRank: number;
      playerId: string;
      wins: number;
    }>;

    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          discipline: discipline.POOL_9_BALL,
          disciplineRank: 1,
          playerId: p1Id,
          wins: 2,
        }),
        expect.objectContaining({
          discipline: discipline.SNOOKER,
          disciplineRank: 1,
          playerId: p2Id,
          wins: 1,
        }),
      ]),
    );
  });

  it('computes monthly match trends with DATE_TRUNC and LAG month-over-month delta', async () => {
    await seedAnalyticalDataset();

    const res = await request(httpServer)
      .get('/api/analytics/trends/monthly?months=6')
      .expect(200);

    const rows = res.body as Array<{
      month: string;
      completedMatches: number;
      activeTournaments: number;
      uniquePlayers: number;
      prevMonthMatches: number | null;
      matchesMomDelta: number | null;
    }>;

    // Prev month: 1 match; Curr month: 2 matches -> delta = +1
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      completedMatches: 1,
      activeTournaments: 1,
      uniquePlayers: 2,
      prevMonthMatches: null,
      matchesMomDelta: null,
    });
    expect(rows[1]).toMatchObject({
      completedMatches: 2,
      activeTournaments: 2,
      uniquePlayers: 3,
      prevMonthMatches: 1,
      matchesMomDelta: 1,
    });
  });
});
