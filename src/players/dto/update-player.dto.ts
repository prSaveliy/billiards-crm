import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsInt, IsOptional, Min, ValidateIf } from 'class-validator';
import { sports_title } from '../../../generated/prisma/client';

export class UpdatePlayerDto {
  @ApiPropertyOptional({
    nullable: true,
    minimum: 0,
    example: 1650,
    description: 'Player Elo rating (null clears rating)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  rating?: number | null;

  @ApiPropertyOptional({ enum: sports_title })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsEnum(sports_title)
  sportsTitle?: sports_title;
}
