import { BadRequestException, NotFoundException } from '@nestjs/common';
import { sports_title } from '../../generated/prisma/client';
import { ListPlayersQueryDto } from './dto/list-players-query.dto';
import type { PlayerDetailRow, PlayersRepository } from './players.repository';
import { PlayersService } from './players.service';

function makePlayerDetail(
  overrides: Partial<PlayerDetailRow> = {},
): PlayerDetailRow {
  return {
    player_id: '22222222-2222-4222-8222-222222222222',
    person_id: '11111111-1111-4111-8111-111111111111',
    rating: 1720,
    sports_title: sports_title.MASTER_OF_SPORTS,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    users: {
      first_name: 'Oleksandr',
      last_name: 'Palamar',
    },
    team_member: [
      {
        joined_at: new Date('2026-02-01T00:00:00.000Z'),
        team: {
          team_id: '33333333-3333-4333-8333-333333333333',
          team_name: 'Kyiv Breakers',
          captain_id: '22222222-2222-4222-8222-222222222222',
        },
      },
    ],
    ...overrides,
  };
}

describe('PlayersService', () => {
  let service: PlayersService;
  let repo: jest.Mocked<PlayersRepository>;

  beforeEach(() => {
    repo = {
      findManyPaginated: jest.fn(),
      findActiveById: jest.fn(),
      updatePlayer: jest.fn(),
    } as unknown as jest.Mocked<PlayersRepository>;

    service = new PlayersService(repo);
  });

  it('rejects minRating > maxRating', async () => {
    const query = Object.assign(new ListPlayersQueryDto(), {
      minRating: 1800,
      maxRating: 1200,
    });

    await expect(service.listPlayers(query)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('maps paginated list rows and computes metadata', async () => {
    repo.findManyPaginated.mockResolvedValue({
      rows: [makePlayerDetail()],
      total: 25,
    });

    const query = Object.assign(new ListPlayersQueryDto(), {
      page: 2,
      limit: 10,
      sortBy: 'rating' as const,
      sortOrder: 'desc' as const,
    });

    const res = await service.listPlayers(query);
    expect(res.meta).toEqual({
      total: 25,
      page: 2,
      limit: 10,
      totalPages: 3,
    });
    expect(res.data[0]).toEqual({
      playerId: '22222222-2222-4222-8222-222222222222',
      userId: '11111111-1111-4111-8111-111111111111',
      firstName: 'Oleksandr',
      lastName: 'Palamar',
      rating: 1720,
      sportsTitle: sports_title.MASTER_OF_SPORTS,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
  });

  it('throws NotFoundException when player does not exist or is soft-deleted', async () => {
    repo.findActiveById.mockResolvedValue(null);

    await expect(
      service.getPlayerById('22222222-2222-4222-8222-222222222222'),
    ).rejects.toThrow(NotFoundException);
  });

  it('rejects empty update payload', async () => {
    await expect(
      service.updatePlayer('22222222-2222-4222-8222-222222222222', {}),
    ).rejects.toThrow(BadRequestException);
  });

  it('updates rating (including clearing to null) and maps detail teams', async () => {
    repo.findActiveById.mockResolvedValue(makePlayerDetail());
    repo.updatePlayer.mockResolvedValue(makePlayerDetail({ rating: null }));

    const res = await service.updatePlayer(
      '22222222-2222-4222-8222-222222222222',
      { rating: null },
    );

    expect(res.rating).toBeNull();
    expect(res.teams).toEqual([
      {
        teamId: '33333333-3333-4333-8333-333333333333',
        teamName: 'Kyiv Breakers',
        isCaptain: true,
        joinedAt: new Date('2026-02-01T00:00:00.000Z'),
      },
    ]);
  });
});
