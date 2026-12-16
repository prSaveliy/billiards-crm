import { ApiProperty } from '@nestjs/swagger';
import { table_status, table_type } from '../../../generated/prisma/client';
import { PaginationMetaDto } from '../../common/dto/pagination.dto';

export class BilliardTableResponseDto {
  @ApiProperty({ format: 'uuid' })
  tableId!: string;

  @ApiProperty({ format: 'uuid' })
  clubId!: string;

  @ApiProperty({ example: 1 })
  tableNumber!: number;

  @ApiProperty({ enum: table_type })
  tableType!: table_type;

  @ApiProperty({ enum: table_status })
  tableStatus!: table_status;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class ClubListItemDto {
  @ApiProperty({ format: 'uuid' })
  clubId!: string;

  @ApiProperty({ example: 'Kyiv Pyramid Club' })
  clubName!: string;

  @ApiProperty({ example: 'Kyiv' })
  city!: string;

  @ApiProperty({ example: '12 Khreshchatyk St' })
  address!: string;

  @ApiProperty({ example: true })
  isActive!: boolean;

  @ApiProperty({ example: 8 })
  tableCount!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class ClubDetailResponseDto {
  @ApiProperty({ format: 'uuid' })
  clubId!: string;

  @ApiProperty({ example: 'Kyiv Pyramid Club' })
  clubName!: string;

  @ApiProperty({ example: 'Kyiv' })
  city!: string;

  @ApiProperty({ example: '12 Khreshchatyk St' })
  address!: string;

  @ApiProperty({ example: true })
  isActive!: boolean;

  @ApiProperty({ type: [BilliardTableResponseDto] })
  tables!: BilliardTableResponseDto[];

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class PaginatedClubsResponseDto {
  @ApiProperty({ type: [ClubListItemDto] })
  data!: ClubListItemDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
