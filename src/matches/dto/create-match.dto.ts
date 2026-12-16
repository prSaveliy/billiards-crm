import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  match_stage,
  participant_side,
} from '../../../generated/prisma/client';

export class MatchParticipantInputDto {
  @ApiProperty({ enum: participant_side, example: participant_side.SIDE_1 })
  @IsEnum(participant_side)
  side!: participant_side;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  playerId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  teamId?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 32767 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  raceToFrames?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 32767 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  raceToPoints?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 32767 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  framePointsTarget?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 32767 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  framePointsBonus?: number;
}

export class CreateMatchDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  tableId?: string;

  @ApiProperty({ enum: match_stage, example: match_stage.QUARTERFINAL })
  @IsEnum(match_stage)
  stage!: match_stage;

  @ApiPropertyOptional({ minimum: 1, maximum: 32767, example: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  raceToFrames?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 32767 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  raceToPoints?: number;

  @ApiPropertyOptional({ example: '2026-05-02T11:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @ApiProperty({ type: [MatchParticipantInputDto], minItems: 2, maxItems: 4 })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => MatchParticipantInputDto)
  participants!: MatchParticipantInputDto[];
}
