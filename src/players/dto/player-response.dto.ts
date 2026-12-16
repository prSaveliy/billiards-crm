import { ApiProperty } from '@nestjs/swagger';
import { sports_title } from '../../../generated/prisma/client';
import { PaginationMetaDto } from '../../common/dto/pagination.dto';

export class PlayerListItemDto {
  @ApiProperty({ format: 'uuid' })
  playerId!: string;

  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty({ example: 'Oleksandr' })
  firstName!: string;

  @ApiProperty({ example: 'Palamar' })
  lastName!: string;

  @ApiProperty({ nullable: true, example: 1850 })
  rating!: number | null;

  @ApiProperty({ enum: sports_title })
  sportsTitle!: sports_title;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class PlayerTeamMembershipDto {
  @ApiProperty({ format: 'uuid' })
  teamId!: string;

  @ApiProperty({ example: 'Kyiv Breakers' })
  teamName!: string;

  @ApiProperty({ example: true })
  isCaptain!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  joinedAt!: Date;
}

export class PlayerDetailResponseDto extends PlayerListItemDto {
  @ApiProperty({ type: [PlayerTeamMembershipDto] })
  teams!: PlayerTeamMembershipDto[];
}

export class PaginatedPlayersResponseDto {
  @ApiProperty({ type: [PlayerListItemDto] })
  data!: PlayerListItemDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
