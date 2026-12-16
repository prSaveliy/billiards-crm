import { Injectable } from '@nestjs/common';
import {
  match_stage,
  match_status,
  participant_side,
  Prisma,
  table_status,
} from '../../generated/prisma/client';
import { SortOrder } from '../common/dto/pagination.dto';
import { PrismaService } from '../prisma/prisma.service';
import { MatchSortField } from './dto/list-matches-query.dto';

export const matchDetailSelect = {
  match_id: true,
  tournament_id: true,
  table_id: true,
  stage: true,
  race_to_frames: true,
  race_to_points: true,
  match_status: true,
  scheduled_at: true,
  started_at: true,
  finished_at: true,
  version: true,
  created_at: true,
  tournament: {
    select: {
      director_id: true,
      club_id: true,
      tournament_status: true,
    },
  },
  billiard_table: {
    select: {
      table_id: true,
      table_number: true,
      table_type: true,
      table_status: true,
    },
  },
  match_participant: {
    orderBy: { side: 'asc' as const },
    select: {
      match_participant_id: true,
      side: true,
      player_id: true,
      team_id: true,
      frames_won: true,
      points: true,
      race_to_frames: true,
      race_to_points: true,
      frame_points_target: true,
      frame_points_bonus: true,
      is_winner: true,
      player: {
        select: {
          player_id: true,
          rating: true,
          users: {
            select: {
              first_name: true,
              last_name: true,
            },
          },
        },
      },
      team: {
        select: {
          team_id: true,
          team_name: true,
        },
      },
    },
  },
} satisfies Prisma.matchSelect;

export type MatchDetailRow = Prisma.matchGetPayload<{
  select: typeof matchDetailSelect;
}>;

export interface LockedTableRow {
  table_id: string;
  club_id: string;
  table_status: table_status;
}

export interface ListMatchesFilter {
  stage?: match_stage;
  status?: match_status;
  tableId?: string;
}

@Injectable()
export class MatchesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findManyByTournamentPaginated(params: {
    tournamentId: string;
    filter: ListMatchesFilter;
    sortBy: MatchSortField;
    sortOrder: SortOrder;
    skip: number;
    take: number;
  }): Promise<{ rows: MatchDetailRow[]; total: number }> {
    const where: Prisma.matchWhereInput = {
      tournament_id: params.tournamentId,
      ...(params.filter.stage !== undefined
        ? { stage: params.filter.stage }
        : {}),
      ...(params.filter.status !== undefined
        ? { match_status: params.filter.status }
        : {}),
      ...(params.filter.tableId !== undefined
        ? { table_id: params.filter.tableId }
        : {}),
    };

    const orderBy: Prisma.matchOrderByWithRelationInput[] =
      params.sortBy === 'scheduledAt'
        ? [{ scheduled_at: { sort: params.sortOrder, nulls: 'last' } }]
        : [{ created_at: params.sortOrder }];

    const [rows, total] = await Promise.all([
      this.prisma.match.findMany({
        where,
        select: matchDetailSelect,
        orderBy,
        skip: params.skip,
        take: params.take,
      }),
      this.prisma.match.count({ where }),
    ]);

    return { rows, total };
  }

  findByIdDetailed(
    matchId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<MatchDetailRow | null> {
    const client = tx ?? this.prisma;
    return client.match.findUnique({
      where: { match_id: matchId },
      select: matchDetailSelect,
    });
  }

  async lockTableForReservation(
    tableId: string,
    tx: Prisma.TransactionClient,
  ): Promise<LockedTableRow | null> {
    const rows = await tx.$queryRaw<LockedTableRow[]>(Prisma.sql`
      SELECT table_id, club_id, table_status
      FROM billiard_table
      WHERE table_id = ${tableId}::uuid
      FOR NO KEY UPDATE
    `);
    return rows[0] ?? null;
  }

  updateTableStatus(
    tableId: string,
    status: table_status,
    tx: Prisma.TransactionClient,
  ): Promise<unknown> {
    return tx.billiard_table.update({
      where: { table_id: tableId },
      data: { table_status: status },
      select: { table_id: true },
    });
  }

  createMatchWithParticipants(
    matchData: {
      tournament_id: string;
      table_id: string | null;
      stage: match_stage;
      race_to_frames: number | null;
      race_to_points: number | null;
      scheduled_at: Date | null;
    },
    participants: Array<{
      side: participant_side;
      player_id: string | null;
      team_id: string | null;
      race_to_frames: number | null;
      race_to_points: number | null;
      frame_points_target: number | null;
      frame_points_bonus: number | null;
    }>,
    tx: Prisma.TransactionClient,
  ): Promise<MatchDetailRow> {
    return tx.match.create({
      data: {
        ...matchData,
        match_status: match_status.SCHEDULED,
        match_participant: {
          createMany: { data: participants },
        },
      },
      select: matchDetailSelect,
    });
  }

  async updateMatchOptimistic(
    matchId: string,
    version: number,
    data: Prisma.matchUpdateManyMutationInput,
    tx: Prisma.TransactionClient,
  ): Promise<boolean> {
    const result = await tx.match.updateMany({
      where: {
        match_id: matchId,
        version,
      },
      data: {
        ...data,
        version: { increment: 1 },
      },
    });
    return result.count === 1;
  }

  updateParticipantBySide(
    matchId: string,
    side: participant_side,
    data: Prisma.match_participantUpdateManyMutationInput,
    tx: Prisma.TransactionClient,
  ): Promise<Prisma.BatchPayload> {
    return tx.match_participant.updateMany({
      where: {
        match_id: matchId,
        side,
      },
      data,
    });
  }

  updatePlayerRating(
    playerId: string,
    rating: number,
    tx: Prisma.TransactionClient,
  ): Promise<unknown> {
    return tx.player.update({
      where: { player_id: playerId },
      data: { rating },
      select: { player_id: true },
    });
  }

  deleteMatch(matchId: string, tx: Prisma.TransactionClient): Promise<unknown> {
    return tx.match.delete({
      where: { match_id: matchId },
      select: { match_id: true },
    });
  }
}
