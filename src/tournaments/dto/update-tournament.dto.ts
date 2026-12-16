import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class UpdateTournamentDto {
  @ApiProperty({
    minimum: 1,
    example: 1,
    description: 'Current optimistic lock version',
  })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiPropertyOptional({
    example: 'Kyiv Spring Open (Updated)',
    maxLength: 150,
  })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  tournamentName?: string;

  @ApiPropertyOptional({ minimum: 2, maximum: 32767, example: 64 })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsInt()
  @Min(2)
  @Max(32767)
  maxParticipants?: number;

  @ApiPropertyOptional({ minimum: 0, example: 600 })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  entryFee?: number;

  @ApiPropertyOptional({ minimum: 0, example: 30000 })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  prizePool?: number;

  @ApiPropertyOptional({ example: '2026-05-01T20:00:00.000Z' })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsDateString()
  registrationDeadline?: string;

  @ApiPropertyOptional({ example: '2026-05-02T10:00:00.000Z' })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ nullable: true, example: '2026-05-04T19:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  endDate?: string | null;
}
