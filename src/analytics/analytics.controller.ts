import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { AnalyticsService } from './analytics.service';
import {
  ClubFinancialsQueryDto,
  DisciplineTopPlayersQueryDto,
  LeaderboardQueryDto,
  MonthlyTrendsQueryDto,
} from './dto/analytics-query.dto';
import {
  ClubFinancialEntryDto,
  DisciplineTopPlayerDto,
  LeaderboardEntryDto,
  MonthlyTrendEntryDto,
} from './dto/analytics-response.dto';

@ApiTags('Analytics')
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Public()
  @Get('leaderboard')
  @ApiOperation({
    summary:
      'Ranked player leaderboard with win rate and avg frames (RANK + GROUP BY HAVING)',
  })
  @ApiResponse({ status: 200, type: [LeaderboardEntryDto] })
  getLeaderboard(
    @Query() query: LeaderboardQueryDto,
  ): Promise<LeaderboardEntryDto[]> {
    return this.analyticsService.getLeaderboard(query);
  }

  @Public()
  @Get('clubs/financials')
  @ApiOperation({
    summary:
      'Club tournament financial performance vs global average (CTEs + AVG() OVER)',
  })
  @ApiResponse({ status: 200, type: [ClubFinancialEntryDto] })
  getClubFinancials(
    @Query() query: ClubFinancialsQueryDto,
  ): Promise<ClubFinancialEntryDto[]> {
    return this.analyticsService.getClubFinancials(query);
  }

  @Public()
  @Get('disciplines/top-players')
  @ApiOperation({
    summary:
      'Top-N players per billiard discipline (CTE + ROW_NUMBER PARTITION BY)',
  })
  @ApiResponse({ status: 200, type: [DisciplineTopPlayerDto] })
  getDisciplineTopPlayers(
    @Query() query: DisciplineTopPlayersQueryDto,
  ): Promise<DisciplineTopPlayerDto[]> {
    return this.analyticsService.getDisciplineTopPlayers(query);
  }

  @Public()
  @Get('trends/monthly')
  @ApiOperation({
    summary:
      'Monthly completed match activity with month-over-month delta (DATE_TRUNC + LAG)',
  })
  @ApiResponse({ status: 200, type: [MonthlyTrendEntryDto] })
  getMonthlyTrends(
    @Query() query: MonthlyTrendsQueryDto,
  ): Promise<MonthlyTrendEntryDto[]> {
    return this.analyticsService.getMonthlyTrends(query);
  }
}
