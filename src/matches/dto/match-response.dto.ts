import { ApiProperty } from '@nestjs/swagger';
import {
  match_stage,
  match_status,
  participant_side,
  table_status,
  table_type,
} from '../../../generated/prisma/client';
import { PaginationMetaDto } from '../../common/dto/pagination.dto';

export class MatchTableSummaryDto {
  @ApiProperty({ format: 'uuid' })
  tableId!: string;

  @ApiProperty()
  tableNumber!: number;

  @ApiProperty({ enum: table_type })
  tableType!: table_type;

  @ApiProperty({ enum: table_status })
  tableStatus!: table_status;
}

export class MatchParticipantResponseDto {
  @ApiProperty({ format: 'uuid' })
  matchParticipantId!: string;

  @ApiProperty({ enum: participant_side })
  side!: participant_side;

  @ApiProperty({ format: 'uuid', nullable: true })
  playerId!: string | null;

  @ApiProperty({ nullable: true })
  playerName!: string | null;

  @ApiProperty({ format: 'uuid', nullable: true })
  teamId!: string | null;

  @ApiProperty({ nullable: true })
  teamName!: string | null;

  @ApiProperty({ nullable: true })
  framesWon!: number | null;

  @ApiProperty({ nullable: true })
  points!: number | null;

  @ApiProperty({ nullable: true })
  raceToFrames!: number | null;

  @ApiProperty({ nullable: true })
  raceToPoints!: number | null;

  @ApiProperty({ nullable: true })
  framePointsTarget!: number | null;

  @ApiProperty({ nullable: true })
  framePointsBonus!: number | null;

  @ApiProperty()
  isWinner!: boolean;
}

export class MatchResponseDto {
  @ApiProperty({ format: 'uuid' })
  matchId!: string;

  @ApiProperty({ format: 'uuid' })
  tournamentId!: string;

  @ApiProperty({ type: MatchTableSummaryDto, nullable: true })
  table!: MatchTableSummaryDto | null;

  @ApiProperty({ enum: match_stage })
  stage!: match_stage;

  @ApiProperty({ nullable: true })
  raceToFrames!: number | null;

  @ApiProperty({ nullable: true })
  raceToPoints!: number | null;

  @ApiProperty({ enum: match_status })
  status!: match_status;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  scheduledAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  startedAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  finishedAt!: Date | null;

  @ApiProperty()
  version!: number;

  @ApiProperty({ type: [MatchParticipantResponseDto] })
  participants!: MatchParticipantResponseDto[];

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class PaginatedMatchesResponseDto {
  @ApiProperty({ type: [MatchResponseDto] })
  data!: MatchResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
