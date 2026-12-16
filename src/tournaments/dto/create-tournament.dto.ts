import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { discipline, format } from '../../../generated/prisma/client';

export class TournamentSponsorInputDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  sponsorId!: string;

  @ApiPropertyOptional({ example: 5000, minimum: 0, default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  contributionAmount?: number;
}

export class CreateTournamentDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  clubId!: string;

  @ApiProperty({ example: 'Kyiv Spring Pyramid Open 2026', maxLength: 150 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  tournamentName!: string;

  @ApiProperty({ minimum: 2, maximum: 32767, example: 32 })
  @IsInt()
  @Min(2)
  @Max(32767)
  maxParticipants!: number;

  @ApiPropertyOptional({ example: 500, minimum: 0, default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  entryFee?: number;

  @ApiPropertyOptional({ example: 25000, minimum: 0, default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  prizePool?: number;

  @ApiProperty({ enum: discipline, example: discipline.FREE_PYRAMID })
  @IsEnum(discipline)
  discipline!: discipline;

  @ApiProperty({ enum: format, example: format.DOUBLE_ELIMINATION })
  @IsEnum(format)
  format!: format;

  @ApiProperty({ example: '2026-05-01T18:00:00.000Z' })
  @IsDateString()
  registrationDeadline!: string;

  @ApiProperty({ example: '2026-05-02T09:00:00.000Z' })
  @IsDateString()
  startDate!: string;

  @ApiPropertyOptional({ example: '2026-05-03T20:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({ type: [TournamentSponsorInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TournamentSponsorInputDto)
  sponsors?: TournamentSponsorInputDto[];
}
