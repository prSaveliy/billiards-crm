import { Injectable } from '@nestjs/common';
import { Prisma, sports_title } from '../../generated/prisma/client';
import { SortOrder } from '../common/dto/pagination.dto';
import { PrismaService } from '../prisma/prisma.service';
import { PlayerSortField } from './dto/list-players-query.dto';

export const playerListSelect = {
  player_id: true,
  person_id: true,
  rating: true,
  sports_title: true,
  created_at: true,
  users: {
    select: {
      first_name: true,
      last_name: true,
    },
  },
} satisfies Prisma.playerSelect;

export const playerDetailSelect = {
  ...playerListSelect,
  team_member: {
    orderBy: { joined_at: 'desc' as const },
    select: {
      joined_at: true,
      team: {
        select: {
          team_id: true,
          team_name: true,
          captain_id: true,
        },
      },
    },
  },
} satisfies Prisma.playerSelect;

export type PlayerListRow = Prisma.playerGetPayload<{
  select: typeof playerListSelect;
}>;

export type PlayerDetailRow = Prisma.playerGetPayload<{
  select: typeof playerDetailSelect;
}>;

export interface ListPlayersFilter {
  sportsTitle?: sports_title;
  minRating?: number;
  maxRating?: number;
  search?: string;
}

@Injectable()
export class PlayersRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findManyPaginated(params: {
    filter: ListPlayersFilter;
    sortBy: PlayerSortField;
    sortOrder: SortOrder;
    skip: number;
    take: number;
  }): Promise<{ rows: PlayerListRow[]; total: number }> {
    const where = this.buildWhere(params.filter);
    const orderBy = this.buildOrderBy(params.sortBy, params.sortOrder);

    const [rows, total] = await Promise.all([
      this.prisma.player.findMany({
        where,
        select: playerListSelect,
        orderBy,
        skip: params.skip,
        take: params.take,
      }),
      this.prisma.player.count({ where }),
    ]);

    return { rows, total };
  }

  findActiveById(
    playerId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<PlayerDetailRow | null> {
    const client = tx ?? this.prisma;
    return client.player.findFirst({
      where: {
        player_id: playerId,
        users: { deleted_at: null },
      },
      select: playerDetailSelect,
    });
  }

  updatePlayer(
    playerId: string,
    data: { rating?: number | null; sports_title?: sports_title },
    tx?: Prisma.TransactionClient,
  ): Promise<PlayerDetailRow> {
    const client = tx ?? this.prisma;
    return client.player.update({
      where: { player_id: playerId },
      data,
      select: playerDetailSelect,
    });
  }

  private buildWhere(filter: ListPlayersFilter): Prisma.playerWhereInput {
    const userFilter: Prisma.usersWhereInput = { deleted_at: null };
    if (filter.search && filter.search.length > 0) {
      userFilter.OR = [
        { first_name: { contains: filter.search, mode: 'insensitive' } },
        { last_name: { contains: filter.search, mode: 'insensitive' } },
      ];
    }

    const where: Prisma.playerWhereInput = {
      users: userFilter,
    };

    if (filter.sportsTitle !== undefined) {
      where.sports_title = filter.sportsTitle;
    }

    if (filter.minRating !== undefined || filter.maxRating !== undefined) {
      where.rating = {
        ...(filter.minRating !== undefined ? { gte: filter.minRating } : {}),
        ...(filter.maxRating !== undefined ? { lte: filter.maxRating } : {}),
      };
    }

    return where;
  }

  private buildOrderBy(
    sortBy: PlayerSortField,
    sortOrder: SortOrder,
  ): Prisma.playerOrderByWithRelationInput[] {
    switch (sortBy) {
      case 'rating':
        return [
          { rating: { sort: sortOrder, nulls: 'last' } },
          { created_at: 'asc' },
        ];
      case 'lastName':
        return [
          { users: { last_name: sortOrder } },
          { users: { first_name: sortOrder } },
        ];
      case 'createdAt':
        return [{ created_at: sortOrder }];
    }
  }
}
