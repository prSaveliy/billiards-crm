import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { SortOrder } from '../common/dto/pagination.dto';
import { PrismaService } from '../prisma/prisma.service';
import { SponsorSortField } from './dto/list-sponsors-query.dto';

export const sponsorSelect = {
  sponsor_id: true,
  sponsor_name: true,
  website_url: true,
  contact_email: true,
  created_at: true,
  _count: {
    select: {
      tournament_sponsor: true,
    },
  },
} satisfies Prisma.sponsorSelect;

export type SponsorRow = Prisma.sponsorGetPayload<{
  select: typeof sponsorSelect;
}>;

@Injectable()
export class SponsorsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findManyPaginated(params: {
    search?: string;
    sortBy: SponsorSortField;
    sortOrder: SortOrder;
    skip: number;
    take: number;
  }): Promise<{ rows: SponsorRow[]; total: number }> {
    const where: Prisma.sponsorWhereInput =
      params.search && params.search.length > 0
        ? { sponsor_name: { contains: params.search, mode: 'insensitive' } }
        : {};

    const orderBy: Prisma.sponsorOrderByWithRelationInput[] =
      params.sortBy === 'sponsorName'
        ? [{ sponsor_name: params.sortOrder }]
        : [{ created_at: params.sortOrder }];

    const [rows, total] = await Promise.all([
      this.prisma.sponsor.findMany({
        where,
        select: sponsorSelect,
        orderBy,
        skip: params.skip,
        take: params.take,
      }),
      this.prisma.sponsor.count({ where }),
    ]);

    return { rows, total };
  }

  findById(
    sponsorId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<SponsorRow | null> {
    const client = tx ?? this.prisma;
    return client.sponsor.findUnique({
      where: { sponsor_id: sponsorId },
      select: sponsorSelect,
    });
  }

  async exists(
    sponsorId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const client = tx ?? this.prisma;
    const row = await client.sponsor.findUnique({
      where: { sponsor_id: sponsorId },
      select: { sponsor_id: true },
    });
    return row !== null;
  }

  createSponsor(data: {
    sponsor_name: string;
    website_url?: string | null;
    contact_email?: string | null;
  }): Promise<SponsorRow> {
    return this.prisma.sponsor.create({
      data,
      select: sponsorSelect,
    });
  }

  updateSponsor(
    sponsorId: string,
    data: {
      sponsor_name?: string;
      website_url?: string | null;
      contact_email?: string | null;
    },
  ): Promise<SponsorRow> {
    return this.prisma.sponsor.update({
      where: { sponsor_id: sponsorId },
      data,
      select: sponsorSelect,
    });
  }
}
