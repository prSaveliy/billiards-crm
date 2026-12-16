import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  discipline,
  format,
  payment_status,
  tournament_status,
} from '../../../generated/prisma/client';
import { PaginationMetaDto } from '../../common/dto/pagination.dto';

export class TournamentClubSummaryDto {
  @ApiProperty({ format: 'uuid' })
  clubId!: string;

  @ApiProperty()
  clubName!: string;

  @ApiProperty()
  city!: string;
}

export class TournamentDirectorSummaryDto {
  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty()
  firstName!: string;

  @ApiProperty()
  lastName!: string;
}

export class TournamentSponsorItemDto {
  @ApiProperty({ format: 'uuid' })
  sponsorId!: string;

  @ApiProperty()
  sponsorName!: string;

  @ApiProperty({ example: 5000 })
  contributionAmount!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  sponsoredAt!: Date;
}

export class TournamentRegistrationResponseDto {
  @ApiProperty({ format: 'uuid' })
  registrationId!: string;

  @ApiProperty({ format: 'uuid' })
  tournamentId!: string;

  @ApiProperty({ format: 'uuid', nullable: true })
  playerId!: string | null;

  @ApiProperty({ nullable: true })
  playerName!: string | null;

  @ApiProperty({ format: 'uuid', nullable: true })
  teamId!: string | null;

  @ApiProperty({ nullable: true })
  teamName!: string | null;

  @ApiProperty({ nullable: true })
  seedNumber!: number | null;

  @ApiProperty({ enum: payment_status })
  paymentStatus!: payment_status;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  holdExpiresAt!: Date | null;

  @ApiProperty({ example: 1 })
  holdGeneration!: number;

  @ApiPropertyOptional({
    description: 'Hosted payment checkout URL for paid PENDING registrations',
  })
  checkoutUrl?: string;

  @ApiProperty({ nullable: true })
  finalPlacement!: number | null;

  @ApiProperty({ example: 0 })
  prizeWon!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  registeredAt!: Date;
}

export class TournamentListItemDto {
  @ApiProperty({ format: 'uuid' })
  tournamentId!: string;

  @ApiProperty()
  tournamentName!: string;

  @ApiProperty({ type: TournamentClubSummaryDto })
  club!: TournamentClubSummaryDto;

  @ApiProperty({ type: TournamentDirectorSummaryDto })
  director!: TournamentDirectorSummaryDto;

  @ApiProperty()
  maxParticipants!: number;

  @ApiProperty()
  registrationCount!: number;

  @ApiProperty()
  entryFee!: number;

  @ApiProperty()
  prizePool!: number;

  @ApiProperty({ enum: discipline })
  discipline!: discipline;

  @ApiProperty({ enum: format })
  format!: format;

  @ApiProperty({ enum: tournament_status })
  status!: tournament_status;

  @ApiProperty({ type: String, format: 'date-time' })
  registrationDeadline!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  startDate!: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  endDate!: Date | null;

  @ApiProperty()
  version!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class TournamentDetailResponseDto extends TournamentListItemDto {
  @ApiProperty({ type: [TournamentSponsorItemDto] })
  sponsors!: TournamentSponsorItemDto[];

  @ApiProperty({ type: [TournamentRegistrationResponseDto] })
  registrations!: TournamentRegistrationResponseDto[];
}

export class PaginatedTournamentsResponseDto {
  @ApiProperty({ type: [TournamentListItemDto] })
  data!: TournamentListItemDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
