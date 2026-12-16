import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { table_status } from '../../generated/prisma/client';
import {
  buildPaginatedResponse,
  getPaginationOffset,
} from '../common/dto/pagination.dto';
import {
  BilliardTableRow,
  ClubDetailRow,
  ClubListRow,
  ClubsRepository,
} from './clubs.repository';
import {
  BilliardTableResponseDto,
  ClubDetailResponseDto,
  ClubListItemDto,
  PaginatedClubsResponseDto,
} from './dto/club-response.dto';
import { CreateClubDto } from './dto/create-club.dto';
import { CreateTableDto } from './dto/create-table.dto';
import { ListClubsQueryDto } from './dto/list-clubs-query.dto';
import { ListTablesQueryDto } from './dto/list-tables-query.dto';
import { UpdateClubDto } from './dto/update-club.dto';
import { UpdateTableDto } from './dto/update-table.dto';

@Injectable()
export class ClubsService {
  constructor(private readonly clubsRepository: ClubsRepository) {}

  async listClubs(
    query: ListClubsQueryDto,
  ): Promise<PaginatedClubsResponseDto> {
    const { rows, total } = await this.clubsRepository.findManyPaginated({
      filter: {
        city: query.city,
        isActive: query.isActive,
        search: query.search,
      },
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      skip: getPaginationOffset(query.page, query.limit),
      take: query.limit,
    });

    return buildPaginatedResponse(
      rows.map(row => this.toClubListItem(row)),
      total,
      query.page,
      query.limit,
    );
  }

  async getClubById(clubId: string): Promise<ClubDetailResponseDto> {
    const club = await this.clubsRepository.findByIdWithTables(clubId);
    if (!club) {
      throw new NotFoundException('Club not found');
    }
    return this.toClubDetail(club);
  }

  async createClub(dto: CreateClubDto): Promise<ClubDetailResponseDto> {
    const created = await this.clubsRepository.createClub({
      club_name: dto.clubName,
      city: dto.city,
      address: dto.address,
      is_active: dto.isActive ?? true,
    });
    return this.toClubDetail(created);
  }

  async updateClub(
    clubId: string,
    dto: UpdateClubDto,
  ): Promise<ClubDetailResponseDto> {
    if (
      dto.clubName === undefined &&
      dto.city === undefined &&
      dto.address === undefined &&
      dto.isActive === undefined
    ) {
      throw new BadRequestException('At least one club field must be provided');
    }

    const exists = await this.clubsRepository.exists(clubId);
    if (!exists) {
      throw new NotFoundException('Club not found');
    }

    const updated = await this.clubsRepository.updateClub(clubId, {
      ...(dto.clubName !== undefined ? { club_name: dto.clubName } : {}),
      ...(dto.city !== undefined ? { city: dto.city } : {}),
      ...(dto.address !== undefined ? { address: dto.address } : {}),
      ...(dto.isActive !== undefined ? { is_active: dto.isActive } : {}),
    });
    return this.toClubDetail(updated);
  }

  async listClubTables(
    clubId: string,
    query: ListTablesQueryDto,
  ): Promise<BilliardTableResponseDto[]> {
    const exists = await this.clubsRepository.exists(clubId);
    if (!exists) {
      throw new NotFoundException('Club not found');
    }

    const rows = await this.clubsRepository.findTablesByClub(clubId, {
      tableType: query.tableType,
      tableStatus: query.tableStatus,
    });
    return rows.map(row => this.toTableResponse(row));
  }

  async createClubTable(
    clubId: string,
    dto: CreateTableDto,
  ): Promise<BilliardTableResponseDto> {
    const exists = await this.clubsRepository.exists(clubId);
    if (!exists) {
      throw new NotFoundException('Club not found');
    }

    const created = await this.clubsRepository.createTable({
      club_id: clubId,
      table_number: dto.tableNumber,
      table_type: dto.tableType,
      table_status: dto.tableStatus ?? table_status.AVAILABLE,
    });
    return this.toTableResponse(created);
  }

  async updateClubTable(
    clubId: string,
    tableId: string,
    dto: UpdateTableDto,
  ): Promise<BilliardTableResponseDto> {
    if (
      dto.tableNumber === undefined &&
      dto.tableType === undefined &&
      dto.tableStatus === undefined
    ) {
      throw new BadRequestException(
        'At least one table field must be provided',
      );
    }

    const existing = await this.clubsRepository.findTableInClub(
      clubId,
      tableId,
    );
    if (!existing) {
      throw new NotFoundException('Billiard table not found in this club');
    }

    const updated = await this.clubsRepository.updateTable(tableId, {
      ...(dto.tableNumber !== undefined
        ? { table_number: dto.tableNumber }
        : {}),
      ...(dto.tableType !== undefined ? { table_type: dto.tableType } : {}),
      ...(dto.tableStatus !== undefined
        ? { table_status: dto.tableStatus }
        : {}),
    });
    return this.toTableResponse(updated);
  }

  private toClubListItem(row: ClubListRow): ClubListItemDto {
    return {
      clubId: row.club_id,
      clubName: row.club_name,
      city: row.city,
      address: row.address,
      isActive: row.is_active,
      tableCount: row._count.billiard_table,
      createdAt: row.created_at,
    };
  }

  private toClubDetail(row: ClubDetailRow): ClubDetailResponseDto {
    return {
      clubId: row.club_id,
      clubName: row.club_name,
      city: row.city,
      address: row.address,
      isActive: row.is_active,
      tables: row.billiard_table.map(table => this.toTableResponse(table)),
      createdAt: row.created_at,
    };
  }

  private toTableResponse(row: BilliardTableRow): BilliardTableResponseDto {
    return {
      tableId: row.table_id,
      clubId: row.club_id,
      tableNumber: row.table_number,
      tableType: row.table_type,
      tableStatus: row.table_status,
      createdAt: row.created_at,
    };
  }
}
