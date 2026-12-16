import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export const TEAM_SORT_FIELDS = ['createdAt', 'teamName'] as const;
export type TeamSortField = (typeof TEAM_SORT_FIELDS)[number];

export class ListTeamsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Case-insensitive substring search on team name',
    maxLength: 100,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  captainId?: string;

  @ApiPropertyOptional({ enum: TEAM_SORT_FIELDS, default: 'createdAt' })
  @IsOptional()
  @IsIn(TEAM_SORT_FIELDS)
  sortBy: TeamSortField = 'createdAt';
}
