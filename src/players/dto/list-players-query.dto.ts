import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { sports_title } from '../../../generated/prisma/client';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export const PLAYER_SORT_FIELDS = ['rating', 'createdAt', 'lastName'] as const;
export type PlayerSortField = (typeof PLAYER_SORT_FIELDS)[number];

export class ListPlayersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: sports_title })
  @IsOptional()
  @IsEnum(sports_title)
  sportsTitle?: sports_title;

  @ApiPropertyOptional({ minimum: 0, example: 1200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minRating?: number;

  @ApiPropertyOptional({ minimum: 0, example: 2200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxRating?: number;

  @ApiPropertyOptional({
    description: 'Case-insensitive search across first and last name',
    maxLength: 100,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: PLAYER_SORT_FIELDS, default: 'rating' })
  @IsOptional()
  @IsIn(PLAYER_SORT_FIELDS)
  sortBy: PlayerSortField = 'rating';
}
