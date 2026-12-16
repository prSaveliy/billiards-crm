import { ApiProperty } from '@nestjs/swagger';
import { sports_title } from '../../../generated/prisma/client';
import { PaginationMetaDto } from '../../common/dto/pagination.dto';

export class TeamCaptainDto {
  @ApiProperty({ format: 'uuid' })
  playerId!: string;

  @ApiProperty({ example: 'Oleksandr' })
  firstName!: string;

  @ApiProperty({ example: 'Palamar' })
  lastName!: string;

  @ApiProperty({ nullable: true, example: 1850 })
  rating!: number | null;

  @ApiProperty({ enum: sports_title })
  sportsTitle!: sports_title;
}

export class TeamMemberDto extends TeamCaptainDto {
  @ApiProperty({ example: true })
  isCaptain!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  joinedAt!: Date;
}

export class TeamListItemDto {
  @ApiProperty({ format: 'uuid' })
  teamId!: string;

  @ApiProperty({ example: 'Kyiv Breakers' })
  teamName!: string;

  @ApiProperty({ type: TeamCaptainDto })
  captain!: TeamCaptainDto;

  @ApiProperty({ example: 4 })
  memberCount!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class TeamDetailResponseDto {
  @ApiProperty({ format: 'uuid' })
  teamId!: string;

  @ApiProperty({ example: 'Kyiv Breakers' })
  teamName!: string;

  @ApiProperty({ type: TeamCaptainDto })
  captain!: TeamCaptainDto;

  @ApiProperty({ type: [TeamMemberDto] })
  members!: TeamMemberDto[];

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class PaginatedTeamsResponseDto {
  @ApiProperty({ type: [TeamListItemDto] })
  data!: TeamListItemDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
