import { Injectable } from '@nestjs/common';
import {
  discipline,
  format,
  payment_status,
  Prisma,
  tournament_status,
} from '../../generated/prisma/client';
import { SortOrder } from '../common/dto/pagination.dto';
import { PrismaService } from '../prisma/prisma.service';
import { TournamentSortField } from './dto/list-tournaments-query.dto';

export const tournamentRegistrationSelect = {
  tournament_registration_id: true,
  tournament_id: true,
  player_id: true,
  team_id: true,
  seed_number: true,
  payment_status: true,
  hold_expires_at: true,
  hold_generation: true,
  final_placement: true,
  prize_won: true,
  registered_at: true,
  player: {
    select: {
      player_id: true,
      users: {
        select: {
          first_name: true,
          last_name: true,
          email: true,
        },
      },
    },
  },
  team: {
    select: {
      team_id: true,
      team_name: true,
      captain_id: true,
      player: {
        select: {
          users: {
            select: {
              email: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.tournament_registrationSelect;

export const tournamentListSelect = {
  tournament_id: true,
  tournament_name: true,
  max_participants: true,
  entry_fee: true,
  prize_pool: true,
  discipline: true,
  format: true,
  tournament_status: true,
  registration_deadline: true,
  start_date: true,
  end_date: true,
  version: true,
  created_at: true,
  club: {
    select: {
      club_id: true,
      club_name: true,
      city: true,
    },
  },
  users: {
    select: {
      user_id: true,
      first_name: true,
      last_name: true,
    },
  },
  _count: {
    select: {
      tournament_registration: true,
    },
  },
} satisfies Prisma.tournamentSelect;

export const tournamentDetailSelect = {
  ...tournamentListSelect,
  tournament_sponsor: {
    orderBy: { sponsored_at: 'asc' as const },
    select: {
      contribution_amount: true,
      sponsored_at: true,
      sponsor: {
        select: {
          sponsor_id: true,
          sponsor_name: true,
        },
      },
    },
  },
  tournament_registration: {
    orderBy: { registered_at: 'asc' as const },
    select: tournamentRegistrationSelect,
  },
} satisfies Prisma.tournamentSelect;

export type TournamentRegistrationRow =
  Prisma.tournament_registrationGetPayload<{
    select: typeof tournamentRegistrationSelect;
  }>;

export type TournamentListRow = Prisma.tournamentGetPayload<{
  select: typeof tournamentListSelect;
}>;

export type TournamentDetailRow = Prisma.tournamentGetPayload<{
  select: typeof tournamentDetailSelect;
}>;

export interface LockedTournamentRow {
  tournament_id: string;
  tournament_name: string;
  tournament_status: tournament_status;
  max_participants: number;
  entry_fee: Prisma.Decimal;
  registration_deadline: Date;
  director_id: string;
  db_now: Date;
}

export interface TournamentOwnershipInfo {
  tournament_id: string;
  club_id: string;
  director_id: string;
  tournament_name: string;
  tournament_status: tournament_status;
  registration_deadline: Date;
  start_date: Date;
  end_date: Date | null;
  version: number;
}

export interface ListTournamentsFilter {
  clubId?: string;
  discipline?: discipline;
  format?: format;
  status?: tournament_status;
  search?: string;
}

@Injectable()
export class TournamentsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findManyPaginated(params: {
    filter: ListTournamentsFilter;
    sortBy: TournamentSortField;
    sortOrder: SortOrder;
    skip: number;
    take: number;
  }): Promise<{ rows: TournamentListRow[]; total: number }> {
    const where = this.buildWhere(params.filter);
    const orderBy = this.buildOrderBy(params.sortBy, params.sortOrder);

    const [rows, total] = await Promise.all([
      this.prisma.tournament.findMany({
        where,
        select: tournamentListSelect,
        orderBy,
        skip: params.skip,
        take: params.take,
      }),
      this.prisma.tournament.count({ where }),
    ]);

    return { rows, total };
  }

  findByIdDetailed(
    tournamentId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<TournamentDetailRow | null> {
    const client = tx ?? this.prisma;
    return client.tournament.findUnique({
      where: { tournament_id: tournamentId },
      select: tournamentDetailSelect,
    });
  }

  findOwnershipInfo(
    tournamentId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<TournamentOwnershipInfo | null> {
    const client = tx ?? this.prisma;
    return client.tournament.findUnique({
      where: { tournament_id: tournamentId },
      select: {
        tournament_id: true,
        club_id: true,
        director_id: true,
        tournament_name: true,
        tournament_status: true,
        registration_deadline: true,
        start_date: true,
        end_date: true,
        version: true,
      },
    });
  }

  async findExistingSponsorIds(
    sponsorIds: string[],
    tx: Prisma.TransactionClient,
  ): Promise<Set<string>> {
    if (sponsorIds.length === 0) {
      return new Set();
    }
    const rows = await tx.sponsor.findMany({
      where: { sponsor_id: { in: sponsorIds } },
      select: { sponsor_id: true },
    });
    return new Set(rows.map(r => r.sponsor_id));
  }

  async createWithSponsors(
    data: {
      club_id: string;
      director_id: string;
      tournament_name: string;
      max_participants: number;
      entry_fee: number;
      prize_pool: number;
      discipline: discipline;
      format: format;
      registration_deadline: Date;
      start_date: Date;
      end_date: Date | null;
    },
    sponsors: Array<{ sponsor_id: string; contribution_amount: number }>,
    tx: Prisma.TransactionClient,
  ): Promise<TournamentDetailRow> {
    const created = await tx.tournament.create({
      data: {
        ...data,
        ...(sponsors.length > 0
          ? {
              tournament_sponsor: {
                createMany: { data: sponsors },
              },
            }
          : {}),
      },
      select: tournamentDetailSelect,
    });
    return created;
  }

  async updateOptimistic(
    tournamentId: string,
    version: number,
    data: Prisma.tournamentUpdateManyMutationInput,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const client = tx ?? this.prisma;
    const result = await client.tournament.updateMany({
      where: {
        tournament_id: tournamentId,
        version,
      },
      data: {
        ...data,
        version: { increment: 1 },
      },
    });
    return result.count === 1;
  }

  async lockTournamentForRegistration(
    tournamentId: string,
    tx: Prisma.TransactionClient,
  ): Promise<LockedTournamentRow | null> {
    const rows = await tx.$queryRaw<LockedTournamentRow[]>(Prisma.sql`
      SELECT
        tournament_id,
        tournament_name,
        tournament_status,
        max_participants,
        entry_fee,
        registration_deadline,
        director_id,
        NOW() AS db_now
      FROM tournament
      WHERE tournament_id = ${tournamentId}::uuid
      FOR NO KEY UPDATE
    `);
    return rows[0] ?? null;
  }

  async countActiveRegistrations(
    tournamentId: string,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const rows = await tx.$queryRaw<Array<{ active_count: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS active_count
      FROM tournament_registration
      WHERE tournament_id = ${tournamentId}::uuid
        AND (
          payment_status IN ('PAID', 'WAIVED')
          OR (payment_status = 'PENDING' AND hold_expires_at > NOW())
        )
    `);
    return rows[0]?.active_count ?? 0;
  }

  findExistingRegistrationForEntrant(
    tournamentId: string,
    playerId: string | null,
    teamId: string | null,
    tx: Prisma.TransactionClient,
  ): Promise<TournamentRegistrationRow | null> {
    return tx.tournament_registration.findFirst({
      where: {
        tournament_id: tournamentId,
        ...(playerId !== null ? { player_id: playerId } : { team_id: teamId }),
      },
      select: tournamentRegistrationSelect,
    });
  }

  createRegistration(
    data: {
      tournament_id: string;
      player_id: string | null;
      team_id: string | null;
      payment_status: payment_status;
      hold_expires_at?: Date | null;
      hold_generation?: number;
    },
    tx: Prisma.TransactionClient,
  ): Promise<TournamentRegistrationRow> {
    return tx.tournament_registration.create({
      data,
      select: tournamentRegistrationSelect,
    });
  }

  reopenRegistrationHold(
    registrationId: string,
    holdExpiresAt: Date,
    tx: Prisma.TransactionClient,
  ): Promise<TournamentRegistrationRow> {
    return tx.tournament_registration.update({
      where: { tournament_registration_id: registrationId },
      data: {
        payment_status: payment_status.PENDING,
        hold_generation: { increment: 1 },
        hold_expires_at: holdExpiresAt,
      },
      select: tournamentRegistrationSelect,
    });
  }

  findRegistrationInTournament(
    tournamentId: string,
    registrationId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<TournamentRegistrationRow | null> {
    const client = tx ?? this.prisma;
    return client.tournament_registration.findFirst({
      where: {
        tournament_registration_id: registrationId,
        tournament_id: tournamentId,
      },
      select: tournamentRegistrationSelect,
    });
  }

  async updateRegistrationPaymentConditional(
    registrationId: string,
    expectedStatus: payment_status,
    data: Prisma.tournament_registrationUpdateManyMutationInput,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const client = tx ?? this.prisma;
    const result = await client.tournament_registration.updateMany({
      where: {
        tournament_registration_id: registrationId,
        payment_status: expectedStatus,
      },
      data,
    });
    return result.count === 1;
  }

  updateRegistrationFields(
    registrationId: string,
    data: Prisma.tournament_registrationUpdateInput,
    tx?: Prisma.TransactionClient,
  ): Promise<TournamentRegistrationRow> {
    const client = tx ?? this.prisma;
    return client.tournament_registration.update({
      where: { tournament_registration_id: registrationId },
      data,
      select: tournamentRegistrationSelect,
    });
  }

  async deletePendingRegistration(
    tournamentId: string,
    registrationId: string,
  ): Promise<boolean> {
    const result = await this.prisma.tournament_registration.deleteMany({
      where: {
        tournament_registration_id: registrationId,
        tournament_id: tournamentId,
        payment_status: payment_status.PENDING,
      },
    });
    return result.count === 1;
  }

  private buildWhere(
    filter: ListTournamentsFilter,
  ): Prisma.tournamentWhereInput {
    const where: Prisma.tournamentWhereInput = {};
    if (filter.clubId !== undefined) where.club_id = filter.clubId;
    if (filter.discipline !== undefined) where.discipline = filter.discipline;
    if (filter.format !== undefined) where.format = filter.format;
    if (filter.status !== undefined) where.tournament_status = filter.status;
    if (filter.search && filter.search.length > 0) {
      where.tournament_name = { contains: filter.search, mode: 'insensitive' };
    }
    return where;
  }

  private buildOrderBy(
    sortBy: TournamentSortField,
    sortOrder: SortOrder,
  ): Prisma.tournamentOrderByWithRelationInput[] {
    switch (sortBy) {
      case 'startDate':
        return [{ start_date: sortOrder }];
      case 'prizePool':
        return [{ prize_pool: sortOrder }];
      case 'entryFee':
        return [{ entry_fee: sortOrder }];
      case 'createdAt':
        return [{ created_at: sortOrder }];
    }
  }
}
