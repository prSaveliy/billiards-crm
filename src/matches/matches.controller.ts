import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { user_role } from '../../generated/prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type';
import { CreateMatchDto } from './dto/create-match.dto';
import { ListMatchesQueryDto } from './dto/list-matches-query.dto';
import {
  MatchResponseDto,
  PaginatedMatchesResponseDto,
} from './dto/match-response.dto';
import { UpdateMatchDto } from './dto/update-match.dto';
import { MatchesService } from './matches.service';

@ApiTags('Matches')
@Controller()
export class MatchesController {
  constructor(private readonly matchesService: MatchesService) {}

  @Public()
  @Get('tournaments/:id/matches')
  @ApiOperation({
    summary: 'List matches in a tournament with filtering and pagination',
  })
  @ApiResponse({ status: 200, type: PaginatedMatchesResponseDto })
  listTournamentMatches(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() query: ListMatchesQueryDto,
  ): Promise<PaginatedMatchesResponseDto> {
    return this.matchesService.listTournamentMatches(id, query);
  }

  @Roles(user_role.DIRECTOR, user_role.ADMIN)
  @Post('tournaments/:id/matches')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Create match with participants and pessimistic table reservation',
  })
  @ApiResponse({ status: 201, type: MatchResponseDto })
  @ApiResponse({ status: 409, description: 'Billiard table is not available' })
  createMatch(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateMatchDto,
  ): Promise<MatchResponseDto> {
    return this.matchesService.createMatch(id, actor, dto);
  }

  @Public()
  @Get('matches/:id')
  @ApiOperation({
    summary: 'Get match details, scores, and handicap overrides',
  })
  @ApiResponse({ status: 200, type: MatchResponseDto })
  getMatchById(
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<MatchResponseDto> {
    return this.matchesService.getMatchById(id);
  }

  @Roles(user_role.DIRECTOR, user_role.ADMIN)
  @Patch('matches/:id')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Update match status, scores, handicaps, and Elo (optimistic lock)',
  })
  @ApiResponse({ status: 200, type: MatchResponseDto })
  @ApiResponse({ status: 409, description: 'Optimistic lock version mismatch' })
  updateMatch(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateMatchDto,
  ): Promise<MatchResponseDto> {
    return this.matchesService.updateMatch(id, actor, dto);
  }

  @Roles(user_role.DIRECTOR, user_role.ADMIN)
  @Delete('matches/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Hard-delete a SCHEDULED match and release its reserved table',
  })
  @ApiNoContentResponse({ description: 'Match deleted' })
  deleteMatch(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<void> {
    return this.matchesService.deleteMatch(id, actor);
  }
}
