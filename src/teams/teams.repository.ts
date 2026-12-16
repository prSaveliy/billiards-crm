import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { SortOrder } from '../common/dto/pagination.dto';
import { PrismaService } from '../prisma/prisma.service';
import { TeamSortField } from './dto/list-teams-query.dto';

const captainPlayerSelect = {
  player_id: true,
  rating: true,
  sports_title: true,
  users: {
    select: {
      first_name: true,
      last_name: true,
    },
  },
} satisfies Prisma.playerSelect;

export const teamListSelect = {
  team_id: true,
  team_name: true,
  captain_id: true,
  created_at: true,
  player: {
    select: captainPlayerSelect,
  },
  _count: {
    select: {
      team_member: {
        where: {
          player: { users: { deleted_at: null } },
        },
      },
    },
  },
} satisfies Prisma.teamSelect;

export const teamDetailSelect = {
  team_id: true,
  team_name: true,
  captain_id: true,
  created_at: true,
  player: {
    select: captainPlayerSelect,
  },
  team_member: {
    where: {
      player: { users: { deleted_at: null } },
    },
    orderBy: { joined_at: 'asc' as const },
    select: {
      joined_at: true,
      player: {
        select: captainPlayerSelect,
      },
    },
  },
} satisfies Prisma.teamSelect;

export type TeamListRow = Prisma.teamGetPayload<{
  select: typeof teamListSelect;
}>;

export type TeamDetailRow = Prisma.teamGetPayload<{
  select: typeof teamDetailSelect;
}>;

export interface ListTeamsFilter {
  search?: string;
  captainId?: string;
}

@Injectable()
export class TeamsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findManyPaginated(params: {
    filter: ListTeamsFilter;
    sortBy: TeamSortField;
    sortOrder: SortOrder;
    skip: number;
    take: number;
  }): Promise<{ rows: TeamListRow[]; total: number }> {
    const where = this.buildWhere(params.filter);
    const orderBy = this.buildOrderBy(params.sortBy, params.sortOrder);

    const [rows, total] = await Promise.all([
      this.prisma.team.findMany({
        where,
        select: teamListSelect,
        orderBy,
        skip: params.skip,
        take: params.take,
      }),
      this.prisma.team.count({ where }),
    ]);

    return { rows, total };
  }

  findByIdWithMembers(
    teamId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<TeamDetailRow | null> {
    const client = tx ?? this.prisma;
    return client.team.findUnique({
      where: { team_id: teamId },
      select: teamDetailSelect,
    });
  }

  createWithCaptain(
    teamName: string,
    captainPlayerId: string,
  ): Promise<TeamDetailRow> {
    return this.prisma.team.create({
      data: {
        team_name: teamName,
        captain_id: captainPlayerId,
        team_member: {
          create: {
            player_id: captainPlayerId,
          },
        },
      },
      select: teamDetailSelect,
    });
  }

  addMember(teamId: string, playerId: string): Promise<TeamDetailRow> {
    return this.prisma.team.update({
      where: { team_id: teamId },
      data: {
        team_member: {
          create: {
            player_id: playerId,
          },
        },
      },
      select: teamDetailSelect,
    });
  }

  async removeMember(teamId: string, playerId: string): Promise<boolean> {
    const result = await this.prisma.team_member.deleteMany({
      where: {
        team_id: teamId,
        player_id: playerId,
      },
    });
    return result.count === 1;
  }

  private buildWhere(filter: ListTeamsFilter): Prisma.teamWhereInput {
    const where: Prisma.teamWhereInput = {};
    if (filter.search && filter.search.length > 0) {
      where.team_name = { contains: filter.search, mode: 'insensitive' };
    }
    if (filter.captainId !== undefined) {
      where.captain_id = filter.captainId;
    }
    return where;
  }

  private buildOrderBy(
    sortBy: TeamSortField,
    sortOrder: SortOrder,
  ): Prisma.teamOrderByWithRelationInput[] {
    switch (sortBy) {
      case 'teamName':
        return [{ team_name: sortOrder }];
      case 'createdAt':
        return [{ created_at: sortOrder }];
    }
  }
}
