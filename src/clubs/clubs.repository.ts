import { Injectable } from '@nestjs/common';
import {
  Prisma,
  table_status,
  table_type,
} from '../../generated/prisma/client';
import { SortOrder } from '../common/dto/pagination.dto';
import { PrismaService } from '../prisma/prisma.service';
import { ClubSortField } from './dto/list-clubs-query.dto';

export const billiardTableSelect = {
  table_id: true,
  club_id: true,
  table_number: true,
  table_type: true,
  table_status: true,
  created_at: true,
} satisfies Prisma.billiard_tableSelect;

export const clubListSelect = {
  club_id: true,
  club_name: true,
  city: true,
  address: true,
  is_active: true,
  created_at: true,
  _count: {
    select: {
      billiard_table: true,
    },
  },
} satisfies Prisma.clubSelect;

export const clubDetailSelect = {
  club_id: true,
  club_name: true,
  city: true,
  address: true,
  is_active: true,
  created_at: true,
  billiard_table: {
    orderBy: { table_number: 'asc' as const },
    select: billiardTableSelect,
  },
} satisfies Prisma.clubSelect;

export type BilliardTableRow = Prisma.billiard_tableGetPayload<{
  select: typeof billiardTableSelect;
}>;

export type ClubListRow = Prisma.clubGetPayload<{
  select: typeof clubListSelect;
}>;

export type ClubDetailRow = Prisma.clubGetPayload<{
  select: typeof clubDetailSelect;
}>;

export interface ListClubsFilter {
  city?: string;
  isActive?: boolean;
  search?: string;
}

export interface ListTablesFilter {
  tableType?: table_type;
  tableStatus?: table_status;
}

@Injectable()
export class ClubsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findManyPaginated(params: {
    filter: ListClubsFilter;
    sortBy: ClubSortField;
    sortOrder: SortOrder;
    skip: number;
    take: number;
  }): Promise<{ rows: ClubListRow[]; total: number }> {
    const where = this.buildWhere(params.filter);
    const orderBy = this.buildOrderBy(params.sortBy, params.sortOrder);

    const [rows, total] = await Promise.all([
      this.prisma.club.findMany({
        where,
        select: clubListSelect,
        orderBy,
        skip: params.skip,
        take: params.take,
      }),
      this.prisma.club.count({ where }),
    ]);

    return { rows, total };
  }

  findByIdWithTables(
    clubId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<ClubDetailRow | null> {
    const client = tx ?? this.prisma;
    return client.club.findUnique({
      where: { club_id: clubId },
      select: clubDetailSelect,
    });
  }

  async exists(
    clubId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const client = tx ?? this.prisma;
    const row = await client.club.findUnique({
      where: { club_id: clubId },
      select: { club_id: true },
    });
    return row !== null;
  }

  createClub(data: {
    club_name: string;
    city: string;
    address: string;
    is_active: boolean;
  }): Promise<ClubDetailRow> {
    return this.prisma.club.create({
      data,
      select: clubDetailSelect,
    });
  }

  updateClub(
    clubId: string,
    data: {
      club_name?: string;
      city?: string;
      address?: string;
      is_active?: boolean;
    },
  ): Promise<ClubDetailRow> {
    return this.prisma.club.update({
      where: { club_id: clubId },
      data,
      select: clubDetailSelect,
    });
  }

  findTablesByClub(
    clubId: string,
    filter: ListTablesFilter,
  ): Promise<BilliardTableRow[]> {
    return this.prisma.billiard_table.findMany({
      where: {
        club_id: clubId,
        ...(filter.tableType !== undefined
          ? { table_type: filter.tableType }
          : {}),
        ...(filter.tableStatus !== undefined
          ? { table_status: filter.tableStatus }
          : {}),
      },
      orderBy: { table_number: 'asc' },
      select: billiardTableSelect,
    });
  }

  findTableInClub(
    clubId: string,
    tableId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<BilliardTableRow | null> {
    const client = tx ?? this.prisma;
    return client.billiard_table.findFirst({
      where: {
        table_id: tableId,
        club_id: clubId,
      },
      select: billiardTableSelect,
    });
  }

  createTable(data: {
    club_id: string;
    table_number: number;
    table_type: table_type;
    table_status: table_status;
  }): Promise<BilliardTableRow> {
    return this.prisma.billiard_table.create({
      data,
      select: billiardTableSelect,
    });
  }

  updateTable(
    tableId: string,
    data: {
      table_number?: number;
      table_type?: table_type;
      table_status?: table_status;
    },
  ): Promise<BilliardTableRow> {
    return this.prisma.billiard_table.update({
      where: { table_id: tableId },
      data,
      select: billiardTableSelect,
    });
  }

  private buildWhere(filter: ListClubsFilter): Prisma.clubWhereInput {
    const where: Prisma.clubWhereInput = {};
    if (filter.city && filter.city.length > 0) {
      where.city = { contains: filter.city, mode: 'insensitive' };
    }
    if (filter.isActive !== undefined) {
      where.is_active = filter.isActive;
    }
    if (filter.search && filter.search.length > 0) {
      where.OR = [
        { club_name: { contains: filter.search, mode: 'insensitive' } },
        { city: { contains: filter.search, mode: 'insensitive' } },
        { address: { contains: filter.search, mode: 'insensitive' } },
      ];
    }
    return where;
  }

  private buildOrderBy(
    sortBy: ClubSortField,
    sortOrder: SortOrder,
  ): Prisma.clubOrderByWithRelationInput[] {
    switch (sortBy) {
      case 'clubName':
        return [{ club_name: sortOrder }];
      case 'city':
        return [{ city: sortOrder }, { club_name: 'asc' }];
      case 'createdAt':
        return [{ created_at: sortOrder }];
    }
  }
}
