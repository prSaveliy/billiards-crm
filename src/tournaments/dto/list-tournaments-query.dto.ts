import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import {
  discipline,
  format,
  tournament_status,
} from '../../../generated/prisma/client';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export const TOURNAMENT_SORT_FIELDS = [
  'startDate',
  'prizePool',
  'entryFee',
  'createdAt',
] as const;
export type TournamentSortField = (typeof TOURNAMENT_SORT_FIELDS)[number];

export class ListTournamentsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  clubId?: string;

  @ApiPropertyOptional({ enum: discipline })
  @IsOptional()
  @IsEnum(discipline)
  discipline?: discipline;

  @ApiPropertyOptional({ enum: format })
  @IsOptional()
  @IsEnum(format)
  format?: format;

  @ApiPropertyOptional({ enum: tournament_status })
  @IsOptional()
  @IsEnum(tournament_status)
  status?: tournament_status;

  @ApiPropertyOptional({ maxLength: 150 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(150)
  search?: string;

  @ApiPropertyOptional({ enum: TOURNAMENT_SORT_FIELDS, default: 'startDate' })
  @IsOptional()
  @IsIn(TOURNAMENT_SORT_FIELDS)
  sortBy: TournamentSortField = 'startDate';
}
