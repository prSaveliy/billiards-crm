import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsIn, IsOptional, IsUUID } from 'class-validator';
import { match_stage, match_status } from '../../../generated/prisma/client';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export const MATCH_SORT_FIELDS = ['scheduledAt', 'createdAt'] as const;
export type MatchSortField = (typeof MATCH_SORT_FIELDS)[number];

export class ListMatchesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: match_stage })
  @IsOptional()
  @IsEnum(match_stage)
  stage?: match_stage;

  @ApiPropertyOptional({ enum: match_status })
  @IsOptional()
  @IsEnum(match_status)
  status?: match_status;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  tableId?: string;

  @ApiPropertyOptional({ enum: MATCH_SORT_FIELDS, default: 'createdAt' })
  @IsOptional()
  @IsIn(MATCH_SORT_FIELDS)
  sortBy: MatchSortField = 'createdAt';
}
