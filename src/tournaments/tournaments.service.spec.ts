import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import {
  discipline,
  format,
  payment_status,
  tournament_status,
  user_role,
} from '../../generated/prisma/client';
import type { ClubsRepository } from '../clubs/clubs.repository';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type';
import type { EmailQueueService } from '../mailer/email-queue.service';
import type { PaymentsService } from '../payments/payments.service';
import type { PlayersRepository } from '../players/players.repository';
import type { PrismaService } from '../prisma/prisma.service';
import type { TeamsRepository } from '../teams/teams.repository';
import type {
  TournamentOwnershipInfo,
  TournamentsRepository,
} from './tournaments.repository';
import { TournamentsService } from './tournaments.service';

const DIRECTOR_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_DIRECTOR_ID = '22222222-2222-4222-8222-222222222222';
const TOURNAMENT_ID = '33333333-3333-4333-8333-333333333333';
const CLUB_ID = '44444444-4444-4444-8444-444444444444';

function makeActor(
  overrides: Partial<AuthenticatedUser> = {},
): AuthenticatedUser {
  return {
    userId: DIRECTOR_ID,
    email: 'dir@club.local',
    role: user_role.DIRECTOR,
    playerId: '55555555-5555-4555-8555-555555555555',
    ...overrides,
  };
}

function makeOwnership(
  overrides: Partial<TournamentOwnershipInfo> = {},
): TournamentOwnershipInfo {
  return {
    tournament_id: TOURNAMENT_ID,
    club_id: CLUB_ID,
    director_id: DIRECTOR_ID,
    tournament_name: 'Kyiv Open',
    tournament_status: tournament_status.ANNOUNCED,
    registration_deadline: new Date('2026-05-01T18:00:00.000Z'),
    start_date: new Date('2026-05-02T09:00:00.000Z'),
    end_date: new Date('2026-05-03T18:00:00.000Z'),
    version: 1,
    ...overrides,
  };
}

describe('TournamentsService', () => {
  let service: TournamentsService;
  let tournamentsRepo: jest.Mocked<TournamentsRepository>;
  let clubsRepo: jest.Mocked<ClubsRepository>;
  let playersRepo: jest.Mocked<PlayersRepository>;
  let teamsRepo: jest.Mocked<TeamsRepository>;
  let emailQueue: jest.Mocked<EmailQueueService>;
  let paymentsService: jest.Mocked<PaymentsService>;
  let prisma: { $transaction: jest.Mock };

  beforeEach(() => {
    tournamentsRepo = {
      findManyPaginated: jest.fn(),
      findByIdDetailed: jest.fn(),
      findOwnershipInfo: jest.fn(),
      findExistingSponsorIds: jest.fn(),
      createWithSponsors: jest.fn(),
      updateOptimistic: jest.fn(),
      lockTournamentForRegistration: jest.fn(),
      countActiveRegistrations: jest.fn(),
      findExistingRegistrationForEntrant: jest.fn(),
      createRegistration: jest.fn(),
      reopenRegistrationHold: jest.fn(),
      findRegistrationInTournament: jest.fn(),
      updateRegistrationPaymentConditional: jest.fn(),
      updateRegistrationFields: jest.fn(),
      deletePendingRegistration: jest.fn(),
    } as unknown as jest.Mocked<TournamentsRepository>;

    clubsRepo = {
      findByIdWithTables: jest.fn(),
    } as unknown as jest.Mocked<ClubsRepository>;

    playersRepo = {
      findActiveById: jest.fn(),
    } as unknown as jest.Mocked<PlayersRepository>;

    teamsRepo = {
      findByIdWithMembers: jest.fn(),
    } as unknown as jest.Mocked<TeamsRepository>;

    emailQueue = {
      enqueueTournamentRegistrationEmail: jest
        .fn()
        .mockResolvedValue(undefined),
      enqueuePaymentConfirmationEmail: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<EmailQueueService>;

    paymentsService = {
      computeHoldDeadlines: jest.fn(),
      initiateCheckoutForRegistration: jest.fn(),
      retryPayment: jest.fn(),
      hasPaymentAttempts: jest.fn(),
      cancelHoldPreservingAudit: jest.fn(),
    } as unknown as jest.Mocked<PaymentsService>;

    prisma = {
      $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) => fn({})),
    };

    service = new TournamentsService(
      tournamentsRepo,
      clubsRepo,
      playersRepo,
      teamsRepo,
      emailQueue,
      paymentsService,
      prisma as unknown as PrismaService,
    );
  });

  it('rejects tournament creation when registrationDeadline > startDate', async () => {
    await expect(
      service.createTournament(makeActor(), {
        clubId: CLUB_ID,
        tournamentName: 'Bad Dates Open',
        maxParticipants: 16,
        discipline: discipline.FREE_PYRAMID,
        format: format.SINGLE_ELIMINATION,
        registrationDeadline: '2026-05-05T10:00:00.000Z',
        startDate: '2026-05-02T10:00:00.000Z',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('forbids another director from updating a tournament they do not own', async () => {
    tournamentsRepo.findOwnershipInfo.mockResolvedValue(makeOwnership());

    await expect(
      service.updateTournament(
        TOURNAMENT_ID,
        makeActor({ userId: OTHER_DIRECTOR_ID }),
        { version: 1, tournamentName: 'Hijacked' },
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('throws ConflictException when optimistic lock version mismatches', async () => {
    tournamentsRepo.findOwnershipInfo.mockResolvedValue(makeOwnership());
    tournamentsRepo.updateOptimistic.mockResolvedValue(false);

    await expect(
      service.updateTournament(TOURNAMENT_ID, makeActor(), {
        version: 1,
        tournamentName: 'Stale Write',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('rejects invalid tournament status transitions', async () => {
    tournamentsRepo.findOwnershipInfo.mockResolvedValue(
      makeOwnership({ tournament_status: tournament_status.ANNOUNCED }),
    );

    await expect(
      service.updateTournamentStatus(TOURNAMENT_ID, makeActor(), {
        status: tournament_status.FINISHED,
        version: 1,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects registration when both playerId and teamId are provided', async () => {
    await expect(
      service.register(TOURNAMENT_ID, makeActor(), {
        playerId: '11111111-1111-4111-8111-111111111111',
        teamId: '22222222-2222-4222-8222-222222222222',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects prizeWon > 0 when finalPlacement is null', async () => {
    tournamentsRepo.findOwnershipInfo.mockResolvedValue(makeOwnership());
    tournamentsRepo.findRegistrationInTournament.mockResolvedValue({
      tournament_registration_id: 'reg-1',
      tournament_id: TOURNAMENT_ID,
      player_id: 'p-1',
      team_id: null,
      seed_number: null,
      payment_status: payment_status.PAID,
      hold_expires_at: null,
      hold_generation: 1,
      final_placement: null,
      prize_won: { toString: () => '0' } as never,
      registered_at: new Date(),
      player: null,
      team: null,
    });

    await expect(
      service.updateRegistrationPayment(TOURNAMENT_ID, 'reg-1', makeActor(), {
        prizeWon: 5000,
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
