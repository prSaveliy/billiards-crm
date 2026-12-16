import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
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
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type';
import { AddTeamMemberDto } from './dto/add-team-member.dto';
import { CreateTeamDto } from './dto/create-team.dto';
import { ListTeamsQueryDto } from './dto/list-teams-query.dto';
import {
  PaginatedTeamsResponseDto,
  TeamDetailResponseDto,
} from './dto/team-response.dto';
import { TeamsService } from './teams.service';

@ApiTags('Teams')
@Controller('teams')
export class TeamsController {
  constructor(private readonly teamsService: TeamsService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: 'List teams with filtering, sorting, and pagination',
  })
  @ApiResponse({ status: 200, type: PaginatedTeamsResponseDto })
  listTeams(
    @Query() query: ListTeamsQueryDto,
  ): Promise<PaginatedTeamsResponseDto> {
    return this.teamsService.listTeams(query);
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Get team details and active member roster' })
  @ApiResponse({ status: 200, type: TeamDetailResponseDto })
  getTeamById(
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<TeamDetailResponseDto> {
    return this.teamsService.getTeamById(id);
  }

  @Post()
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Create a team with the authenticated player as captain and initial member',
  })
  @ApiResponse({ status: 201, type: TeamDetailResponseDto })
  @ApiResponse({ status: 409, description: 'Team name already exists' })
  createTeam(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTeamDto,
  ): Promise<TeamDetailResponseDto> {
    return this.teamsService.createTeam(user, dto);
  }

  @Post(':id/members')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Add a player to a team (captain or ADMIN)' })
  @ApiResponse({ status: 201, type: TeamDetailResponseDto })
  @ApiResponse({ status: 409, description: 'Player is already a member' })
  addMember(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AddTeamMemberDto,
  ): Promise<TeamDetailResponseDto> {
    return this.teamsService.addMember(id, user, dto);
  }

  @Delete(':id/members/:playerId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Remove a member from a team (captain or ADMIN)' })
  @ApiNoContentResponse({ description: 'Member removed' })
  removeMember(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('playerId', new ParseUUIDPipe()) playerId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    return this.teamsService.removeMember(id, playerId, user);
  }
}
