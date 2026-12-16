import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  match_status,
  participant_side,
} from '../../../generated/prisma/client';

export class UpdateMatchParticipantDto {
  @ApiProperty({ enum: participant_side, example: participant_side.SIDE_1 })
  @IsEnum(participant_side)
  side!: participant_side;

  @ApiPropertyOptional({ nullable: true, minimum: 0, maximum: 32767 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(32767)
  framesWon?: number | null;

  @ApiPropertyOptional({ nullable: true, minimum: 0, maximum: 32767 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(32767)
  points?: number | null;

  @ApiPropertyOptional({ nullable: true, minimum: 1, maximum: 32767 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  raceToFrames?: number | null;

  @ApiPropertyOptional({ nullable: true, minimum: 1, maximum: 32767 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  raceToPoints?: number | null;

  @ApiPropertyOptional({ nullable: true, minimum: 1, maximum: 32767 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  framePointsTarget?: number | null;

  @ApiPropertyOptional({ nullable: true, minimum: 1, maximum: 32767 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  framePointsBonus?: number | null;

  @ApiPropertyOptional({ example: true })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  isWinner?: boolean;
}

export class UpdateMatchDto {
  @ApiProperty({
    minimum: 1,
    example: 1,
    description: 'Current optimistic lock version',
  })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiPropertyOptional({ enum: match_status })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsEnum(match_status)
  matchStatus?: match_status;

  @ApiPropertyOptional({ nullable: true, minimum: 1, maximum: 32767 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  raceToFrames?: number | null;

  @ApiPropertyOptional({ nullable: true, minimum: 1, maximum: 32767 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  raceToPoints?: number | null;

  @ApiPropertyOptional({ nullable: true, example: '2026-05-02T12:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  scheduledAt?: string | null;

  @ApiPropertyOptional({ type: [UpdateMatchParticipantDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateMatchParticipantDto)
  participants?: UpdateMatchParticipantDto[];
}
