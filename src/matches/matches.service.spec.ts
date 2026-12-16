import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  match_stage,
  match_status,
  participant_side,
  table_status,
  table_type,
  tournament_status,
  user_role,
} from '../../generated/prisma/client';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type';
import type { PrismaService } from '../prisma/prisma.service';
import type { TournamentsRepository } from '../tournaments/tournaments.repository';
import { calculateEloRatings } from './elo.util';
import type { MatchDetailRow, MatchesRepository } from './matches.repository';
import { MatchesService } from './matches.service';

const DIRECTOR_ID = '11111111-1111-4111-8111-111111111111';
const MATCH_ID = '22222222-2222-4222-8222-222222222222';
const TOURNAMENT_ID = '33333333-3333-4333-8333-333333333333';
const P1_ID = '44444444-4444-4444-8444-444444444444';
const P2_ID = '55555555-5555-4555-8555-555555555555';

function makeActor(
  overrides: Partial<AuthenticatedUser> = {},
): AuthenticatedUser {
  return {
    userId: DIRECTOR_ID,
    email: 'dir@club.local',
    role: user_role.DIRECTOR,
    playerId: null,
    ...overrides,
  };
}

function makeMatchRow(overrides: Partial<MatchDetailRow> = {}): MatchDetailRow {
  return {
    match_id: MATCH_ID,
    tournament_id: TOURNAMENT_ID,
    table_id: '66666666-6666-4666-8666-666666666666',
    stage: match_stage.FINAL,
    race_to_frames: 5,
    race_to_points: null,
    match_status: match_status.IN_PROGRESS,
    scheduled_at: null,
    started_at: new Date('2026-05-02T10:00:00.000Z'),
    finished_at: null,
    version: 2,
    created_at: new Date('2026-05-02T09:00:00.000Z'),
    tournament: {
      director_id: DIRECTOR_ID,
      club_id: '77777777-7777-4777-8777-777777777777',
      tournament_status: tournament_status.ONGOING,
    },
    billiard_table: {
      table_id: '66666666-6666-4666-8666-666666666666',
      table_number: 1,
      table_type: table_type.PYRAMID_12FT,
      table_status: table_status.OCCUPIED,
    },
    match_participant: [
      {
        match_participant_id: 'mp-1',
        side: participant_side.SIDE_1,
        player_id: P1_ID,
        team_id: null,
        frames_won: 4,
        points: null,
        race_to_frames: null,
        race_to_points: null,
        frame_points_target: null,
        frame_points_bonus: null,
        is_winner: false,
        player: {
          player_id: P1_ID,
          rating: 1600,
          users: { first_name: 'Anna', last_name: 'Kovalenko' },
        },
        team: null,
      },
      {
        match_participant_id: 'mp-2',
        side: participant_side.SIDE_2,
        player_id: P2_ID,
        team_id: null,
        frames_won: 3,
        points: null,
        race_to_frames: null,
        race_to_points: null,
        frame_points_target: null,
        frame_points_bonus: null,
        is_winner: false,
        player: {
          player_id: P2_ID,
          rating: 1600,
          users: { first_name: 'Bohdan', last_name: 'Shevchenko' },
        },
        team: null,
      },
    ],
    ...overrides,
  };
}

describe('Elo K=32 calculation', () => {
  it('computes symmetric +/-16 delta for equal ratings and uses 1200 default for unrated players', () => {
    expect(calculateEloRatings(1600, 1600, true)).toEqual({
      newRatingA: 1616,
      newRatingB: 1584,
    });
    expect(calculateEloRatings(null, null, false)).toEqual({
      newRatingA: 1184,
      newRatingB: 1216,
    });
  });

  it('rewards upsets with larger Elo swings and floors at 0', () => {
    const upset = calculateEloRatings(1200, 1600, true);
    expect(upset.newRatingA).toBeGreaterThan(1225);
    expect(upset.newRatingB).toBeLessThan(1575);

    const floor = calculateEloRatings(5, 1600, false);
    expect(floor.newRatingA).toBeGreaterThanOrEqual(0);
  });
});

describe('MatchesService', () => {
  let service: MatchesService;
  let matchesRepo: jest.Mocked<MatchesRepository>;
  let tournamentsRepo: jest.Mocked<TournamentsRepository>;
  let prisma: { $transaction: jest.Mock };

  beforeEach(() => {
    matchesRepo = {
      findManyByTournamentPaginated: jest.fn(),
      findByIdDetailed: jest.fn(),
      lockTableForReservation: jest.fn(),
      updateTableStatus: jest.fn(),
      createMatchWithParticipants: jest.fn(),
      updateMatchOptimistic: jest.fn(),
      updateParticipantBySide: jest.fn(),
      updatePlayerRating: jest.fn(),
      deleteMatch: jest.fn(),
    } as unknown as jest.Mocked<MatchesRepository>;

    tournamentsRepo = {
      findOwnershipInfo: jest.fn(),
    } as unknown as jest.Mocked<TournamentsRepository>;

    prisma = {
      $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) => fn({})),
    };

    service = new MatchesService(
      matchesRepo,
      tournamentsRepo,
      prisma as unknown as PrismaService,
    );
  });

  it('rejects match creation if neither or both raceToFrames and raceToPoints are set', async () => {
    await expect(
      service.createMatch(TOURNAMENT_ID, makeActor(), {
        stage: match_stage.FINAL,
        participants: [
          { side: participant_side.SIDE_1, playerId: P1_ID },
          { side: participant_side.SIDE_2, playerId: P2_ID },
        ],
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.createMatch(TOURNAMENT_ID, makeActor(), {
        stage: match_stage.FINAL,
        raceToFrames: 5,
        raceToPoints: 100,
        participants: [
          { side: participant_side.SIDE_1, playerId: P1_ID },
          { side: participant_side.SIDE_2, playerId: P2_ID },
        ],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects conflicting handicap overrides (framePointsTarget + framePointsBonus)', async () => {
    await expect(
      service.createMatch(TOURNAMENT_ID, makeActor(), {
        stage: match_stage.FINAL,
        raceToFrames: 5,
        participants: [
          {
            side: participant_side.SIDE_1,
            playerId: P1_ID,
            framePointsTarget: 9,
            framePointsBonus: 14,
          },
          { side: participant_side.SIDE_2, playerId: P2_ID },
        ],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws ConflictException on stale optimistic lock version', async () => {
    matchesRepo.findByIdDetailed.mockResolvedValue(makeMatchRow());
    matchesRepo.updateMatchOptimistic.mockResolvedValue(false);

    await expect(
      service.updateMatch(MATCH_ID, makeActor(), {
        version: 1,
        participants: [{ side: participant_side.SIDE_1, framesWon: 5 }],
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('allows score/target correction on COMPLETED match but forbids flipping isWinner', async () => {
    const completed = makeMatchRow({
      match_status: match_status.COMPLETED,
      finished_at: new Date('2026-05-02T12:00:00.000Z'),
    });
    completed.match_participant[0].is_winner = true;
    matchesRepo.findByIdDetailed.mockResolvedValue(completed);
    matchesRepo.updateMatchOptimistic.mockResolvedValue(true);

    // Score correction is allowed and does NOT re-run Elo
    await service.updateMatch(MATCH_ID, makeActor(), {
      version: 2,
      raceToFrames: 6,
      participants: [{ side: participant_side.SIDE_1, framesWon: 6 }],
    });
    expect(matchesRepo.updatePlayerRating.mock.calls).toHaveLength(0);

    // Flipping winner on COMPLETED match is rejected
    await expect(
      service.updateMatch(MATCH_ID, makeActor(), {
        version: 2,
        participants: [
          { side: participant_side.SIDE_1, isWinner: false },
          { side: participant_side.SIDE_2, isWinner: true },
        ],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects hard delete when match is not SCHEDULED', async () => {
    matchesRepo.findByIdDetailed.mockResolvedValue(
      makeMatchRow({ match_status: match_status.IN_PROGRESS }),
    );

    await expect(service.deleteMatch(MATCH_ID, makeActor())).rejects.toThrow(
      BadRequestException,
    );
  });
});
