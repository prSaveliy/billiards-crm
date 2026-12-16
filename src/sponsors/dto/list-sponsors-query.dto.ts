import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export const SPONSOR_SORT_FIELDS = ['sponsorName', 'createdAt'] as const;
export type SponsorSortField = (typeof SPONSOR_SORT_FIELDS)[number];

export class ListSponsorsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Case-insensitive substring search on sponsor name',
    maxLength: 150,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(150)
  search?: string;

  @ApiPropertyOptional({ enum: SPONSOR_SORT_FIELDS, default: 'createdAt' })
  @IsOptional()
  @IsIn(SPONSOR_SORT_FIELDS)
  sortBy: SponsorSortField = 'createdAt';
}
