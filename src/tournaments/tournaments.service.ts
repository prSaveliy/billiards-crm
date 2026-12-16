import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  payment_status,
  Prisma,
  tournament_status,
  user_role,
} from '../../generated/prisma/client';
import { ClubsRepository } from '../clubs/clubs.repository';
import {
  buildPaginatedResponse,
  getPaginationOffset,
} from '../common/dto/pagination.dto';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type';
import { EmailQueueService } from '../mailer/email-queue.service';
import { RetryPaymentResponseDto } from '../payments/dto/payment-response.dto';
import { PaymentsService } from '../payments/payments.service';
import { PlayersRepository } from '../players/players.repository';
import { PrismaService } from '../prisma/prisma.service';
import { TeamsRepository } from '../teams/teams.repository';
import { CreateRegistrationDto } from './dto/create-registration.dto';
import { CreateTournamentDto } from './dto/create-tournament.dto';
import { ListTournamentsQueryDto } from './dto/list-tournaments-query.dto';
import {
  PaginatedTournamentsResponseDto,
  TournamentDetailResponseDto,
  TournamentListItemDto,
  TournamentRegistrationResponseDto,
} from './dto/tournament-response.dto';
import { UpdateRegistrationPaymentDto } from './dto/update-registration-payment.dto';
import { UpdateTournamentStatusDto } from './dto/update-tournament-status.dto';
import { UpdateTournamentDto } from './dto/update-tournament.dto';
import {
  TournamentDetailRow,
  TournamentListRow,
  TournamentOwnershipInfo,
  TournamentRegistrationRow,
  TournamentsRepository,
} from './tournaments.repository';

const ALLOWED_TOURNAMENT_TRANSITIONS: Record<
  tournament_status,
  tournament_status | null
> = {
  [tournament_status.ANNOUNCED]: tournament_status.REGISTRATION_OPEN,
  [tournament_status.REGISTRATION_OPEN]: tournament_status.ONGOING,
  [tournament_status.ONGOING]: tournament_status.FINISHED,
  [tournament_status.FINISHED]: null,
};

const ALLOWED_PAYMENT_TRANSITIONS: Record<payment_status, payment_status[]> = {
  [payment_status.PENDING]: [payment_status.PAID, payment_status.WAIVED],
  [payment_status.PAID]: [payment_status.REFUNDED],
  [payment_status.WAIVED]: [],
  [payment_status.REFUNDED]: [],
};

@Injectable()
export class TournamentsService {
  constructor(
    private readonly tournamentsRepository: TournamentsRepository,
    private readonly clubsRepository: ClubsRepository,
    private readonly playersRepository: PlayersRepository,
    private readonly teamsRepository: TeamsRepository,
    private readonly emailQueueService: EmailQueueService,
    private readonly paymentsService: PaymentsService,
    private readonly prisma: PrismaService,
  ) {}

  async listTournaments(
    query: ListTournamentsQueryDto,
  ): Promise<PaginatedTournamentsResponseDto> {
    const { rows, total } = await this.tournamentsRepository.findManyPaginated({
      filter: {
        clubId: query.clubId,
        discipline: query.discipline,
        format: query.format,
        status: query.status,
        search: query.search,
      },
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      skip: getPaginationOffset(query.page, query.limit),
      take: query.limit,
    });

    return buildPaginatedResponse(
      rows.map(row => this.toListItem(row)),
      total,
      query.page,
      query.limit,
    );
  }

  async getTournamentById(
    tournamentId: string,
  ): Promise<TournamentDetailResponseDto> {
    const tournament =
      await this.tournamentsRepository.findByIdDetailed(tournamentId);
    if (!tournament) {
      throw new NotFoundException('Tournament not found');
    }
    return this.toDetailResponse(tournament);
  }

  async createTournament(
    actor: AuthenticatedUser,
    dto: CreateTournamentDto,
  ): Promise<TournamentDetailResponseDto> {
    const registrationDeadline = new Date(dto.registrationDeadline);
    const startDate = new Date(dto.startDate);
    const endDate = dto.endDate ? new Date(dto.endDate) : null;
    this.validateTournamentDates(registrationDeadline, startDate, endDate);

    const sponsorsInput = dto.sponsors ?? [];
    const sponsorIds = sponsorsInput.map(s => s.sponsorId);
    if (new Set(sponsorIds).size !== sponsorIds.length) {
      throw new BadRequestException('Duplicate sponsorId in sponsors list');
    }

    const created = await this.prisma.$transaction(async tx => {
      const club = await this.clubsRepository.findByIdWithTables(
        dto.clubId,
        tx,
      );
      if (!club) {
        throw new NotFoundException('Club not found');
      }
      if (!club.is_active) {
        throw new BadRequestException(
          'Cannot create a tournament in an inactive club',
        );
      }

      if (sponsorIds.length > 0) {
        const existingIds =
          await this.tournamentsRepository.findExistingSponsorIds(
            sponsorIds,
            tx,
          );
        const missing = sponsorIds.filter(id => !existingIds.has(id));
        if (missing.length > 0) {
          throw new NotFoundException(
            `Sponsor(s) not found: ${missing.join(', ')}`,
          );
        }
      }

      return this.tournamentsRepository.createWithSponsors(
        {
          club_id: dto.clubId,
          director_id: actor.userId,
          tournament_name: dto.tournamentName,
          max_participants: dto.maxParticipants,
          entry_fee: dto.entryFee ?? 0,
          prize_pool: dto.prizePool ?? 0,
          discipline: dto.discipline,
          format: dto.format,
          registration_deadline: registrationDeadline,
          start_date: startDate,
          end_date: endDate,
        },
        sponsorsInput.map(s => ({
          sponsor_id: s.sponsorId,
          contribution_amount: s.contributionAmount ?? 0,
        })),
        tx,
      );
    });

    return this.toDetailResponse(created);
  }

  async updateTournament(
    tournamentId: string,
    actor: AuthenticatedUser,
    dto: UpdateTournamentDto,
  ): Promise<TournamentDetailResponseDto> {
    if (
      dto.tournamentName === undefined &&
      dto.maxParticipants === undefined &&
      dto.entryFee === undefined &&
      dto.prizePool === undefined &&
      dto.registrationDeadline === undefined &&
      dto.startDate === undefined &&
      dto.endDate === undefined
    ) {
      throw new BadRequestException(
        'At least one tournament field must be provided',
      );
    }

    const existing =
      await this.tournamentsRepository.findOwnershipInfo(tournamentId);
    if (!existing) {
      throw new NotFoundException('Tournament not found');
    }
    this.assertCanManageTournament(existing, actor);

    if (existing.tournament_status === tournament_status.FINISHED) {
      throw new BadRequestException('Cannot modify a finished tournament');
    }

    const nextDeadline =
      dto.registrationDeadline !== undefined
        ? new Date(dto.registrationDeadline)
        : existing.registration_deadline;
    const nextStart =
      dto.startDate !== undefined
        ? new Date(dto.startDate)
        : existing.start_date;
    const nextEnd =
      dto.endDate !== undefined
        ? dto.endDate === null
          ? null
          : new Date(dto.endDate)
        : existing.end_date;

    this.validateTournamentDates(nextDeadline, nextStart, nextEnd);

    const data: Prisma.tournamentUpdateManyMutationInput = {
      ...(dto.tournamentName !== undefined
        ? { tournament_name: dto.tournamentName }
        : {}),
      ...(dto.maxParticipants !== undefined
        ? { max_participants: dto.maxParticipants }
        : {}),
      ...(dto.entryFee !== undefined ? { entry_fee: dto.entryFee } : {}),
      ...(dto.prizePool !== undefined ? { prize_pool: dto.prizePool } : {}),
      ...(dto.registrationDeadline !== undefined
        ? { registration_deadline: nextDeadline }
        : {}),
      ...(dto.startDate !== undefined ? { start_date: nextStart } : {}),
      ...(dto.endDate !== undefined ? { end_date: nextEnd } : {}),
    };

    const updated = await this.tournamentsRepository.updateOptimistic(
      tournamentId,
      dto.version,
      data,
    );
    if (!updated) {
      throw new ConflictException(
        'Tournament was modified concurrently; refresh and retry with the latest version',
      );
    }

    return this.getTournamentById(tournamentId);
  }

  async updateTournamentStatus(
    tournamentId: string,
    actor: AuthenticatedUser,
    dto: UpdateTournamentStatusDto,
  ): Promise<TournamentDetailResponseDto> {
    const existing =
      await this.tournamentsRepository.findOwnershipInfo(tournamentId);
    if (!existing) {
      throw new NotFoundException('Tournament not found');
    }
    this.assertCanManageTournament(existing, actor);

    const allowedNext =
      ALLOWED_TOURNAMENT_TRANSITIONS[existing.tournament_status];
    if (allowedNext !== dto.status) {
      throw new BadRequestException(
        `Invalid tournament status transition: ${existing.tournament_status} -> ${dto.status}`,
      );
    }

    const updated = await this.tournamentsRepository.updateOptimistic(
      tournamentId,
      dto.version,
      { tournament_status: dto.status },
    );
    if (!updated) {
      throw new ConflictException(
        'Tournament was modified concurrently; refresh and retry with the latest version',
      );
    }

    return this.getTournamentById(tournamentId);
  }

  async register(
    tournamentId: string,
    actor: AuthenticatedUser,
    dto: CreateRegistrationDto,
  ): Promise<TournamentRegistrationResponseDto> {
    if (dto.playerId !== undefined && dto.teamId !== undefined) {
      throw new BadRequestException(
        'Provide either playerId or teamId, not both',
      );
    }

    const targetPlayerId =
      dto.playerId === undefined && dto.teamId === undefined
        ? actor.playerId
        : (dto.playerId ?? null);
    const targetTeamId = dto.teamId ?? null;

    if (!targetPlayerId && !targetTeamId) {
      throw new BadRequestException(
        'Provide playerId or teamId (or register with an account that has a player profile)',
      );
    }

    const txResult = await this.prisma.$transaction(async tx => {
      const locked =
        await this.tournamentsRepository.lockTournamentForRegistration(
          tournamentId,
          tx,
        );
      if (!locked) {
        throw new NotFoundException('Tournament not found');
      }

      const isAdminOrOwnerDirector =
        actor.role === user_role.ADMIN ||
        (actor.role === user_role.DIRECTOR &&
          locked.director_id === actor.userId);

      if (targetPlayerId) {
        if (!isAdminOrOwnerDirector && actor.playerId !== targetPlayerId) {
          throw new ForbiddenException(
            'Players can only register themselves for a tournament',
          );
        }
        const player = await this.playersRepository.findActiveById(
          targetPlayerId,
          tx,
        );
        if (!player) {
          throw new NotFoundException('Player not found');
        }
      } else if (targetTeamId) {
        const team = await this.teamsRepository.findByIdWithMembers(
          targetTeamId,
          tx,
        );
        if (!team) {
          throw new NotFoundException('Team not found');
        }
        if (
          !isAdminOrOwnerDirector &&
          (actor.playerId === null || team.captain_id !== actor.playerId)
        ) {
          throw new ForbiddenException(
            'Only the team captain, tournament director, or admin can register a team',
          );
        }
      }

      if (locked.tournament_status !== tournament_status.REGISTRATION_OPEN) {
        throw new BadRequestException(
          'Tournament is not open for registration',
        );
      }

      if (locked.db_now.getTime() > locked.registration_deadline.getTime()) {
        throw new ForbiddenException('Registration deadline has passed');
      }

      const isPaidTournament = Number(locked.entry_fee) > 0;
      const existing =
        await this.tournamentsRepository.findExistingRegistrationForEntrant(
          tournamentId,
          targetPlayerId,
          targetTeamId,
          tx,
        );

      if (existing) {
        if (
          existing.payment_status === payment_status.PAID ||
          existing.payment_status === payment_status.WAIVED
        ) {
          throw new ConflictException(
            'Entrant is already registered for this tournament',
          );
        }

        const hasActiveHold =
          existing.payment_status === payment_status.PENDING &&
          existing.hold_expires_at !== null &&
          existing.hold_expires_at.getTime() > locked.db_now.getTime();

        if (hasActiveHold && isPaidTournament) {
          const email =
            existing.player?.users.email ??
            existing.team?.player.users.email ??
            null;
          return {
            mode: 'reuse' as const,
            registration: existing,
            tournamentName: locked.tournament_name,
            entryFee: locked.entry_fee.toFixed(2),
            registrationDeadline: locked.registration_deadline,
            isPaidTournament,
            recipientEmail: email,
          };
        }

        const activeCount =
          await this.tournamentsRepository.countActiveRegistrations(
            tournamentId,
            tx,
          );
        if (activeCount >= locked.max_participants) {
          throw new ConflictException(
            'Tournament has reached max participants',
          );
        }

        const { holdExpiresAt } = this.paymentsService.computeHoldDeadlines(
          locked.db_now,
          locked.registration_deadline,
        );
        const reopened =
          await this.tournamentsRepository.reopenRegistrationHold(
            existing.tournament_registration_id,
            holdExpiresAt,
            tx,
          );
        const email =
          reopened.player?.users.email ??
          reopened.team?.player.users.email ??
          null;
        return {
          mode: 'reopened' as const,
          registration: reopened,
          tournamentName: locked.tournament_name,
          entryFee: locked.entry_fee.toFixed(2),
          registrationDeadline: locked.registration_deadline,
          isPaidTournament,
          recipientEmail: email,
        };
      }

      const activeCount =
        await this.tournamentsRepository.countActiveRegistrations(
          tournamentId,
          tx,
        );
      if (activeCount >= locked.max_participants) {
        throw new ConflictException('Tournament has reached max participants');
      }

      const initialStatus = isPaidTournament
        ? payment_status.PENDING
        : payment_status.PAID;
      const holdExpiresAt = isPaidTournament
        ? this.paymentsService.computeHoldDeadlines(
            locked.db_now,
            locked.registration_deadline,
          ).holdExpiresAt
        : null;

      const created = await this.tournamentsRepository.createRegistration(
        {
          tournament_id: tournamentId,
          player_id: targetPlayerId,
          team_id: targetTeamId,
          payment_status: initialStatus,
          hold_expires_at: holdExpiresAt,
          hold_generation: 1,
        },
        tx,
      );

      const email =
        created.player?.users.email ?? created.team?.player.users.email ?? null;

      return {
        mode: 'created' as const,
        registration: created,
        tournamentName: locked.tournament_name,
        entryFee: locked.entry_fee.toFixed(2),
        registrationDeadline: locked.registration_deadline,
        isPaidTournament,
        recipientEmail: email,
      };
    });

    let checkoutUrl: string | undefined;
    if (
      txResult.isPaidTournament &&
      txResult.registration.hold_expires_at !== null
    ) {
      const checkout =
        await this.paymentsService.initiateCheckoutForRegistration({
          registrationId: txResult.registration.tournament_registration_id,
          tournamentId,
          tournamentName: txResult.tournamentName,
          entryFee: txResult.entryFee,
          holdGeneration: txResult.registration.hold_generation,
          holdExpiresAt: txResult.registration.hold_expires_at,
          registrationDeadline: txResult.registrationDeadline,
          customerEmail: txResult.recipientEmail ?? actor.email,
        });
      checkoutUrl = checkout.checkoutUrl;
    }

    if (txResult.mode === 'created' && txResult.recipientEmail) {
      await this.emailQueueService.enqueueTournamentRegistrationEmail(
        txResult.recipientEmail,
        txResult.tournamentName,
        txResult.registration.tournament_registration_id,
      );
    }

    return this.toRegistrationResponse(txResult.registration, checkoutUrl);
  }

  retryPayment(
    tournamentId: string,
    registrationId: string,
    actor: AuthenticatedUser,
  ): Promise<RetryPaymentResponseDto> {
    return this.paymentsService.retryPayment(
      actor,
      tournamentId,
      registrationId,
    );
  }

  async updateRegistrationPayment(
    tournamentId: string,
    registrationId: string,
    actor: AuthenticatedUser,
    dto: UpdateRegistrationPaymentDto,
  ): Promise<TournamentRegistrationResponseDto> {
    if (
      dto.paymentStatus === undefined &&
      dto.seedNumber === undefined &&
      dto.finalPlacement === undefined &&
      dto.prizeWon === undefined
    ) {
      throw new BadRequestException(
        'At least one registration field must be provided',
      );
    }

    const tournament =
      await this.tournamentsRepository.findOwnershipInfo(tournamentId);
    if (!tournament) {
      throw new NotFoundException('Tournament not found');
    }
    this.assertCanManageTournament(tournament, actor);

    const existing =
      await this.tournamentsRepository.findRegistrationInTournament(
        tournamentId,
        registrationId,
      );
    if (!existing) {
      throw new NotFoundException('Registration not found in this tournament');
    }

    const nextPlacement =
      dto.finalPlacement !== undefined
        ? dto.finalPlacement
        : existing.final_placement;
    const nextPrize =
      dto.prizeWon !== undefined ? dto.prizeWon : Number(existing.prize_won);

    if (nextPrize > 0 && nextPlacement === null) {
      throw new BadRequestException(
        'finalPlacement is required when prizeWon is greater than 0',
      );
    }

    let shouldSendPaymentEmail = false;
    let updatedRow: TournamentRegistrationRow;

    if (
      dto.paymentStatus !== undefined &&
      dto.paymentStatus !== existing.payment_status
    ) {
      const allowed = ALLOWED_PAYMENT_TRANSITIONS[existing.payment_status];
      if (!allowed.includes(dto.paymentStatus)) {
        throw new BadRequestException(
          `Invalid payment status transition: ${existing.payment_status} -> ${dto.paymentStatus}`,
        );
      }

      const applied =
        await this.tournamentsRepository.updateRegistrationPaymentConditional(
          registrationId,
          existing.payment_status,
          {
            payment_status: dto.paymentStatus,
            hold_expires_at: null,
            ...(dto.seedNumber !== undefined
              ? { seed_number: dto.seedNumber }
              : {}),
            ...(dto.finalPlacement !== undefined
              ? { final_placement: dto.finalPlacement }
              : {}),
            ...(dto.prizeWon !== undefined ? { prize_won: dto.prizeWon } : {}),
          },
        );
      if (!applied) {
        throw new ConflictException(
          'Registration payment status was modified concurrently',
        );
      }

      shouldSendPaymentEmail =
        dto.paymentStatus === payment_status.PAID ||
        dto.paymentStatus === payment_status.WAIVED ||
        dto.paymentStatus === payment_status.REFUNDED;

      const reloaded =
        await this.tournamentsRepository.findRegistrationInTournament(
          tournamentId,
          registrationId,
        );
      if (!reloaded) {
        throw new NotFoundException('Registration not found');
      }
      updatedRow = reloaded;
    } else {
      updatedRow = await this.tournamentsRepository.updateRegistrationFields(
        registrationId,
        {
          ...(dto.seedNumber !== undefined
            ? { seed_number: dto.seedNumber }
            : {}),
          ...(dto.finalPlacement !== undefined
            ? { final_placement: dto.finalPlacement }
            : {}),
          ...(dto.prizeWon !== undefined ? { prize_won: dto.prizeWon } : {}),
        },
      );
    }

    if (shouldSendPaymentEmail) {
      const recipientEmail =
        updatedRow.player?.users.email ??
        updatedRow.team?.player.users.email ??
        null;
      if (recipientEmail) {
        await this.emailQueueService.enqueuePaymentConfirmationEmail(
          recipientEmail,
          tournament.tournament_name,
          updatedRow.payment_status,
          updatedRow.tournament_registration_id,
        );
      }
    }

    return this.toRegistrationResponse(updatedRow);
  }

  async cancelRegistration(
    tournamentId: string,
    registrationId: string,
    actor: AuthenticatedUser,
  ): Promise<void> {
    const tournament =
      await this.tournamentsRepository.findOwnershipInfo(tournamentId);
    if (!tournament) {
      throw new NotFoundException('Tournament not found');
    }

    const registration =
      await this.tournamentsRepository.findRegistrationInTournament(
        tournamentId,
        registrationId,
      );
    if (!registration) {
      throw new NotFoundException('Registration not found in this tournament');
    }

    const isAdmin = actor.role === user_role.ADMIN;
    const isDirectorOwner =
      actor.role === user_role.DIRECTOR &&
      tournament.director_id === actor.userId;
    const isPlayerOwner =
      actor.playerId !== null && registration.player_id === actor.playerId;
    const isTeamCaptainOwner =
      actor.playerId !== null &&
      registration.team?.captain_id === actor.playerId;

    if (!isAdmin && !isDirectorOwner && !isPlayerOwner && !isTeamCaptainOwner) {
      throw new ForbiddenException(
        'You do not have permission to cancel this registration',
      );
    }

    if (registration.payment_status !== payment_status.PENDING) {
      throw new BadRequestException(
        'Only PENDING registrations can be cancelled',
      );
    }

    const hasAttempts =
      await this.paymentsService.hasPaymentAttempts(registrationId);
    if (hasAttempts) {
      await this.paymentsService.cancelHoldPreservingAudit(registrationId);
      return;
    }

    const deleted = await this.tournamentsRepository.deletePendingRegistration(
      tournamentId,
      registrationId,
    );
    if (!deleted) {
      throw new ConflictException(
        'Registration could not be cancelled because its status changed',
      );
    }
  }

  private assertCanManageTournament(
    tournament: Pick<TournamentOwnershipInfo, 'director_id'>,
    actor: AuthenticatedUser,
  ): void {
    const isAdmin = actor.role === user_role.ADMIN;
    const isOwnerDirector =
      actor.role === user_role.DIRECTOR &&
      tournament.director_id === actor.userId;
    if (!isAdmin && !isOwnerDirector) {
      throw new ForbiddenException(
        'Only the tournament director or an administrator can manage this tournament',
      );
    }
  }

  private validateTournamentDates(
    registrationDeadline: Date,
    startDate: Date,
    endDate: Date | null,
  ): void {
    if (registrationDeadline > startDate) {
      throw new BadRequestException(
        'registrationDeadline must be on or before startDate',
      );
    }
    if (endDate !== null && startDate > endDate) {
      throw new BadRequestException('startDate must be on or before endDate');
    }
  }

  private toListItem(row: TournamentListRow): TournamentListItemDto {
    return {
      tournamentId: row.tournament_id,
      tournamentName: row.tournament_name,
      club: {
        clubId: row.club.club_id,
        clubName: row.club.club_name,
        city: row.club.city,
      },
      director: {
        userId: row.users.user_id,
        firstName: row.users.first_name,
        lastName: row.users.last_name,
      },
      maxParticipants: row.max_participants,
      registrationCount: row._count.tournament_registration,
      entryFee: Number(row.entry_fee),
      prizePool: Number(row.prize_pool),
      discipline: row.discipline,
      format: row.format,
      status: row.tournament_status,
      registrationDeadline: row.registration_deadline,
      startDate: row.start_date,
      endDate: row.end_date,
      version: row.version,
      createdAt: row.created_at,
    };
  }

  private toDetailResponse(
    row: TournamentDetailRow,
  ): TournamentDetailResponseDto {
    return {
      ...this.toListItem(row),
      sponsors: row.tournament_sponsor.map(s => ({
        sponsorId: s.sponsor.sponsor_id,
        sponsorName: s.sponsor.sponsor_name,
        contributionAmount: Number(s.contribution_amount),
        sponsoredAt: s.sponsored_at,
      })),
      registrations: row.tournament_registration.map(reg =>
        this.toRegistrationResponse(reg),
      ),
    };
  }

  private toRegistrationResponse(
    row: TournamentRegistrationRow,
    checkoutUrl?: string,
  ): TournamentRegistrationResponseDto {
    return {
      registrationId: row.tournament_registration_id,
      tournamentId: row.tournament_id,
      playerId: row.player_id,
      playerName: row.player
        ? `${row.player.users.first_name} ${row.player.users.last_name}`
        : null,
      teamId: row.team_id,
      teamName: row.team ? row.team.team_name : null,
      seedNumber: row.seed_number,
      paymentStatus: row.payment_status,
      holdExpiresAt: row.hold_expires_at,
      holdGeneration: row.hold_generation,
      ...(checkoutUrl !== undefined ? { checkoutUrl } : {}),
      finalPlacement: row.final_placement,
      prizeWon: Number(row.prize_won),
      registeredAt: row.registered_at,
    };
  }
}
