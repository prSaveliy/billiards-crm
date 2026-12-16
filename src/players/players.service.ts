import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  buildPaginatedResponse,
  getPaginationOffset,
} from '../common/dto/pagination.dto';
import { ListPlayersQueryDto } from './dto/list-players-query.dto';
import {
  PaginatedPlayersResponseDto,
  PlayerDetailResponseDto,
  PlayerListItemDto,
} from './dto/player-response.dto';
import { UpdatePlayerDto } from './dto/update-player.dto';
import {
  PlayerDetailRow,
  PlayerListRow,
  PlayersRepository,
} from './players.repository';

@Injectable()
export class PlayersService {
  constructor(private readonly playersRepository: PlayersRepository) {}

  async listPlayers(
    query: ListPlayersQueryDto,
  ): Promise<PaginatedPlayersResponseDto> {
    if (
      query.minRating !== undefined &&
      query.maxRating !== undefined &&
      query.minRating > query.maxRating
    ) {
      throw new BadRequestException(
        'minRating must be less than or equal to maxRating',
      );
    }

    const { rows, total } = await this.playersRepository.findManyPaginated({
      filter: {
        sportsTitle: query.sportsTitle,
        minRating: query.minRating,
        maxRating: query.maxRating,
        search: query.search,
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

  async getPlayerById(playerId: string): Promise<PlayerDetailResponseDto> {
    const player = await this.playersRepository.findActiveById(playerId);
    if (!player) {
      throw new NotFoundException('Player not found');
    }
    return this.toDetailResponse(player);
  }

  async updatePlayer(
    playerId: string,
    dto: UpdatePlayerDto,
  ): Promise<PlayerDetailResponseDto> {
    if (dto.rating === undefined && dto.sportsTitle === undefined) {
      throw new BadRequestException(
        'At least one player field must be provided',
      );
    }

    const existing = await this.playersRepository.findActiveById(playerId);
    if (!existing) {
      throw new NotFoundException('Player not found');
    }

    const updated = await this.playersRepository.updatePlayer(playerId, {
      ...(dto.rating !== undefined ? { rating: dto.rating } : {}),
      ...(dto.sportsTitle !== undefined
        ? { sports_title: dto.sportsTitle }
        : {}),
    });

    return this.toDetailResponse(updated);
  }

  private toListItem(row: PlayerListRow): PlayerListItemDto {
    return {
      playerId: row.player_id,
      userId: row.person_id,
      firstName: row.users.first_name,
      lastName: row.users.last_name,
      rating: row.rating,
      sportsTitle: row.sports_title,
      createdAt: row.created_at,
    };
  }

  private toDetailResponse(row: PlayerDetailRow): PlayerDetailResponseDto {
    return {
      ...this.toListItem(row),
      teams: row.team_member.map(membership => ({
        teamId: membership.team.team_id,
        teamName: membership.team.team_name,
        isCaptain: membership.team.captain_id === row.player_id,
        joinedAt: membership.joined_at,
      })),
    };
  }
}
