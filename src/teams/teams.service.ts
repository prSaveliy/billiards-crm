import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { user_role } from '../../generated/prisma/client';
import {
  buildPaginatedResponse,
  getPaginationOffset,
} from '../common/dto/pagination.dto';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type';
import { PlayersRepository } from '../players/players.repository';
import { AddTeamMemberDto } from './dto/add-team-member.dto';
import { CreateTeamDto } from './dto/create-team.dto';
import { ListTeamsQueryDto } from './dto/list-teams-query.dto';
import {
  PaginatedTeamsResponseDto,
  TeamDetailResponseDto,
  TeamListItemDto,
} from './dto/team-response.dto';
import {
  TeamDetailRow,
  TeamListRow,
  TeamsRepository,
} from './teams.repository';

@Injectable()
export class TeamsService {
  constructor(
    private readonly teamsRepository: TeamsRepository,
    private readonly playersRepository: PlayersRepository,
  ) {}

  async listTeams(
    query: ListTeamsQueryDto,
  ): Promise<PaginatedTeamsResponseDto> {
    const { rows, total } = await this.teamsRepository.findManyPaginated({
      filter: {
        search: query.search,
        captainId: query.captainId,
      },
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      skip: getPaginationOffset(query.page, query.limit),
      take: query.limit,
    });

    return buildPaginatedResponse(
      rows.map(row => this.toListItem(row)),
      total,
      query.page,
      query.limit,
    );
  }

  async getTeamById(teamId: string): Promise<TeamDetailResponseDto> {
    const team = await this.teamsRepository.findByIdWithMembers(teamId);
    if (!team) {
      throw new NotFoundException('Team not found');
    }
    return this.toDetailResponse(team);
  }

  async createTeam(
    actor: AuthenticatedUser,
    dto: CreateTeamDto,
  ): Promise<TeamDetailResponseDto> {
    if (!actor.playerId) {
      throw new BadRequestException(
        'Authenticated user must have a linked player profile to create a team',
      );
    }

    const created = await this.teamsRepository.createWithCaptain(
      dto.teamName,
      actor.playerId,
    );
    return this.toDetailResponse(created);
  }

  async addMember(
    teamId: string,
    actor: AuthenticatedUser,
    dto: AddTeamMemberDto,
  ): Promise<TeamDetailResponseDto> {
    const team = await this.teamsRepository.findByIdWithMembers(teamId);
    if (!team) {
      throw new NotFoundException('Team not found');
    }
    this.assertCanManageTeam(team, actor);

    const player = await this.playersRepository.findActiveById(dto.playerId);
    if (!player) {
      throw new NotFoundException('Player not found');
    }

    const updated = await this.teamsRepository.addMember(teamId, dto.playerId);
    return this.toDetailResponse(updated);
  }

  async removeMember(
    teamId: string,
    playerId: string,
    actor: AuthenticatedUser,
  ): Promise<void> {
    const team = await this.teamsRepository.findByIdWithMembers(teamId);
    if (!team) {
      throw new NotFoundException('Team not found');
    }
    this.assertCanManageTeam(team, actor);

    if (team.captain_id === playerId) {
      throw new BadRequestException('Cannot remove the team captain');
    }

    const removed = await this.teamsRepository.removeMember(teamId, playerId);
    if (!removed) {
      throw new NotFoundException('Team member not found');
    }
  }

  private assertCanManageTeam(
    team: Pick<TeamDetailRow, 'captain_id'>,
    actor: AuthenticatedUser,
  ): void {
    const isAdmin = actor.role === user_role.ADMIN;
    const isCaptain =
      actor.playerId !== null && team.captain_id === actor.playerId;

    if (!isAdmin && !isCaptain) {
      throw new ForbiddenException(
        'Only the team captain or an administrator can manage team members',
      );
    }
  }

  private toListItem(row: TeamListRow): TeamListItemDto {
    return {
      teamId: row.team_id,
      teamName: row.team_name,
      captain: {
        playerId: row.player.player_id,
        firstName: row.player.users.first_name,
        lastName: row.player.users.last_name,
        rating: row.player.rating,
        sportsTitle: row.player.sports_title,
      },
      memberCount: row._count.team_member,
      createdAt: row.created_at,
    };
  }

  private toDetailResponse(row: TeamDetailRow): TeamDetailResponseDto {
    return {
      teamId: row.team_id,
      teamName: row.team_name,
      captain: {
        playerId: row.player.player_id,
        firstName: row.player.users.first_name,
        lastName: row.player.users.last_name,
        rating: row.player.rating,
        sportsTitle: row.player.sports_title,
      },
      members: row.team_member.map(member => ({
        playerId: member.player.player_id,
        firstName: member.player.users.first_name,
        lastName: member.player.users.last_name,
        rating: member.player.rating,
        sportsTitle: member.player.sports_title,
        isCaptain: member.player.player_id === row.captain_id,
        joinedAt: member.joined_at,
      })),
      createdAt: row.created_at,
    };
  }
}
