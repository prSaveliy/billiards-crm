import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { sports_title, user_role } from '../../generated/prisma/client';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type';
import type {
  PlayerDetailRow,
  PlayersRepository,
} from '../players/players.repository';
import type { TeamDetailRow, TeamsRepository } from './teams.repository';
import { TeamsService } from './teams.service';

const CAPTAIN_PLAYER_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_PLAYER_ID = '44444444-4444-4444-8444-444444444444';
const TEAM_ID = '33333333-3333-4333-8333-333333333333';

function makeActor(
  overrides: Partial<AuthenticatedUser> = {},
): AuthenticatedUser {
  return {
    userId: '11111111-1111-4111-8111-111111111111',
    email: 'captain@club.local',
    role: user_role.PLAYER,
    playerId: CAPTAIN_PLAYER_ID,
    ...overrides,
  };
}

function makeTeamDetail(overrides: Partial<TeamDetailRow> = {}): TeamDetailRow {
  return {
    team_id: TEAM_ID,
    team_name: 'Kyiv Breakers',
    captain_id: CAPTAIN_PLAYER_ID,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    player: {
      player_id: CAPTAIN_PLAYER_ID,
      rating: 1750,
      sports_title: sports_title.CANDIDATE_MASTER_OF_SPORTS,
      users: { first_name: 'Oleksandr', last_name: 'Palamar' },
    },
    team_member: [
      {
        joined_at: new Date('2026-01-01T00:00:00.000Z'),
        player: {
          player_id: CAPTAIN_PLAYER_ID,
          rating: 1750,
          sports_title: sports_title.CANDIDATE_MASTER_OF_SPORTS,
          users: { first_name: 'Oleksandr', last_name: 'Palamar' },
        },
      },
    ],
    ...overrides,
  };
}

describe('TeamsService', () => {
  let service: TeamsService;
  let teamsRepo: jest.Mocked<TeamsRepository>;
  let playersRepo: jest.Mocked<PlayersRepository>;

  beforeEach(() => {
    teamsRepo = {
      findManyPaginated: jest.fn(),
      findByIdWithMembers: jest.fn(),
      createWithCaptain: jest.fn(),
      addMember: jest.fn(),
      removeMember: jest.fn(),
    } as unknown as jest.Mocked<TeamsRepository>;

    playersRepo = {
      findManyPaginated: jest.fn(),
      findActiveById: jest.fn(),
      updatePlayer: jest.fn(),
    } as unknown as jest.Mocked<PlayersRepository>;

    service = new TeamsService(teamsRepo, playersRepo);
  });

  it('rejects team creation if actor has no linked player profile', async () => {
    await expect(
      service.createTeam(makeActor({ playerId: null }), {
        teamName: 'Kyiv Breakers',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('creates team with captain via single nested write', async () => {
    teamsRepo.createWithCaptain.mockResolvedValue(makeTeamDetail());

    const res = await service.createTeam(makeActor(), {
      teamName: 'Kyiv Breakers',
    });

    expect(teamsRepo.createWithCaptain.mock.calls).toEqual([
      ['Kyiv Breakers', CAPTAIN_PLAYER_ID],
    ]);
    expect(res.members).toHaveLength(1);
    expect(res.members[0]?.isCaptain).toBe(true);
  });

  it('forbids non-captain non-admin from adding members', async () => {
    teamsRepo.findByIdWithMembers.mockResolvedValue(makeTeamDetail());

    await expect(
      service.addMember(TEAM_ID, makeActor({ playerId: OTHER_PLAYER_ID }), {
        playerId: OTHER_PLAYER_ID,
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('allows ADMIN to add an active player to any team', async () => {
    teamsRepo.findByIdWithMembers.mockResolvedValue(makeTeamDetail());
    playersRepo.findActiveById.mockResolvedValue({
      player_id: OTHER_PLAYER_ID,
    } as PlayerDetailRow);
    teamsRepo.addMember.mockResolvedValue(makeTeamDetail());

    await service.addMember(
      TEAM_ID,
      makeActor({ role: user_role.ADMIN, playerId: null }),
      { playerId: OTHER_PLAYER_ID },
    );

    expect(teamsRepo.addMember.mock.calls).toEqual([
      [TEAM_ID, OTHER_PLAYER_ID],
    ]);
  });

  it('prevents removing the team captain', async () => {
    teamsRepo.findByIdWithMembers.mockResolvedValue(makeTeamDetail());

    await expect(
      service.removeMember(TEAM_ID, CAPTAIN_PLAYER_ID, makeActor()),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws NotFoundException when removing a player who is not a member', async () => {
    teamsRepo.findByIdWithMembers.mockResolvedValue(makeTeamDetail());
    teamsRepo.removeMember.mockResolvedValue(false);

    await expect(
      service.removeMember(TEAM_ID, OTHER_PLAYER_ID, makeActor()),
    ).rejects.toThrow(NotFoundException);
  });
});
