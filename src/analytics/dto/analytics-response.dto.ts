import { ApiProperty } from '@nestjs/swagger';
import { discipline, sports_title } from '../../../generated/prisma/client';

export class LeaderboardEntryDto {
  @ApiProperty()
  rank!: number;

  @ApiProperty({ format: 'uuid' })
  playerId!: string;

  @ApiProperty()
  playerName!: string;

  @ApiProperty()
  eloRating!: number;

  @ApiProperty({ enum: sports_title })
  sportsTitle!: sports_title;

  @ApiProperty()
  matchesPlayed!: number;

  @ApiProperty()
  wins!: number;

  @ApiProperty({ example: 75.5 })
  winRatePct!: number;

  @ApiProperty({ example: 4.25 })
  avgFramesWon!: number;
}

export class ClubFinancialEntryDto {
  @ApiProperty({ format: 'uuid' })
  clubId!: string;

  @ApiProperty()
  clubName!: string;

  @ApiProperty()
  city!: string;

  @ApiProperty()
  tournamentsHosted!: number;

  @ApiProperty()
  paidRegistrations!: number;

  @ApiProperty()
  totalEntryRevenue!: number;

  @ApiProperty()
  totalSponsorRevenue!: number;

  @ApiProperty()
  totalPrizePool!: number;

  @ApiProperty()
  netBalance!: number;

  @ApiProperty()
  avgClubNetBalance!: number;

  @ApiProperty()
  netBalanceVsAvg!: number;
}

export class DisciplineTopPlayerDto {
  @ApiProperty({ enum: discipline })
  discipline!: discipline;

  @ApiProperty()
  disciplineRank!: number;

  @ApiProperty({ format: 'uuid' })
  playerId!: string;

  @ApiProperty()
  playerName!: string;

  @ApiProperty()
  eloRating!: number;

  @ApiProperty()
  matchesPlayed!: number;

  @ApiProperty()
  wins!: number;

  @ApiProperty()
  winRatePct!: number;
}

export class MonthlyTrendEntryDto {
  @ApiProperty({ example: '2026-12' })
  month!: string;

  @ApiProperty()
  completedMatches!: number;

  @ApiProperty()
  activeTournaments!: number;

  @ApiProperty()
  uniquePlayers!: number;

  @ApiProperty()
  avgFramesPerMatch!: number;

  @ApiProperty({ nullable: true })
  prevMonthMatches!: number | null;

  @ApiProperty({ nullable: true })
  matchesMomDelta!: number | null;
}
