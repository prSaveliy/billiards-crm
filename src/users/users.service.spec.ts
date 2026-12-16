import { BadRequestException, NotFoundException } from '@nestjs/common';
import { sports_title, user_role } from '../../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { ActiveUserProfile, UsersRepository } from './users.repository';
import { UsersService } from './users.service';

function makeProfile(
  overrides: Partial<ActiveUserProfile> = {},
): ActiveUserProfile {
  return {
    user_id: '11111111-1111-4111-8111-111111111111',
    first_name: 'Oleksandr',
    last_name: 'Kovalenko',
    email: 'player@club.local',
    date_of_birth: new Date('1995-04-12T00:00:00.000Z'),
    role: user_role.PLAYER,
    email_verified_at: new Date('2026-01-01T00:00:00.000Z'),
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    player: {
      player_id: '22222222-2222-4222-8222-222222222222',
      rating: 1500,
      sports_title: sports_title.FIRST_CATEGORY,
    },
    ...overrides,
  };
}

describe('UsersService', () => {
  let service: UsersService;
  let repo: jest.Mocked<UsersRepository>;
  let prisma: { $transaction: jest.Mock };

  beforeEach(() => {
    repo = {
      findActiveAuthUser: jest.fn(),
      findActiveProfileById: jest.fn(),
      updateProfile: jest.fn(),
      updateRole: jest.fn(),
      softDeleteActiveUser: jest.fn(),
      revokeAllUserSessions: jest.fn(),
    } as unknown as jest.Mocked<UsersRepository>;

    prisma = {
      $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) => fn({})),
    };

    service = new UsersService(repo, prisma as unknown as PrismaService, {
      accessSecret: 'a'.repeat(32),
      refreshSecret: 'b'.repeat(32),
      accessTtl: '15m',
      refreshTtl: '7d',
      issuer: 'billiard-crm-api',
      audience: 'billiard-crm-client',
      refreshReuseGraceMs: 5000,
      cookieSecure: false,
      tokenCleanupEnabled: false,
      bcryptRounds: 4,
    });
  });

  it('maps active profile to explicit response DTO without sensitive fields', async () => {
    repo.findActiveProfileById.mockResolvedValue(makeProfile());

    const res = await service.getMe('11111111-1111-4111-8111-111111111111');
    expect(res).toEqual({
      userId: '11111111-1111-4111-8111-111111111111',
      firstName: 'Oleksandr',
      lastName: 'Kovalenko',
      email: 'player@club.local',
      dateOfBirth: '1995-04-12',
      role: user_role.PLAYER,
      emailVerifiedAt: new Date('2026-01-01T00:00:00.000Z'),
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      player: {
        playerId: '22222222-2222-4222-8222-222222222222',
        rating: 1500,
        sportsTitle: sports_title.FIRST_CATEGORY,
      },
    });
  });

  it('rejects empty profile patch', async () => {
    await expect(
      service.updateMe('11111111-1111-4111-8111-111111111111', {}),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects dateOfBirth before 1900-01-01 or in the future', async () => {
    await expect(
      service.updateMe('11111111-1111-4111-8111-111111111111', {
        dateOfBirth: '1899-12-31',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.updateMe('11111111-1111-4111-8111-111111111111', {
        dateOfBirth: '2999-01-01',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('soft-deletes user and revokes all refresh sessions inside a transaction', async () => {
    repo.softDeleteActiveUser.mockResolvedValue(true);
    repo.revokeAllUserSessions.mockResolvedValue({ count: 2 });

    await service.softDeleteMe('11111111-1111-4111-8111-111111111111');

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(repo.softDeleteActiveUser.mock.calls).toHaveLength(1);
    expect(repo.revokeAllUserSessions.mock.calls).toHaveLength(1);
  });

  it('throws NotFoundException when soft-deleting an already deleted user', async () => {
    repo.softDeleteActiveUser.mockResolvedValue(false);

    await expect(
      service.softDeleteMe('11111111-1111-4111-8111-111111111111'),
    ).rejects.toThrow(NotFoundException);
    expect(repo.revokeAllUserSessions.mock.calls).toHaveLength(0);
  });

  it('forbids admin from changing own role or deleting self via admin route', async () => {
    const adminId = '11111111-1111-4111-8111-111111111111';

    await expect(
      service.updateUserRole(adminId, adminId, { role: user_role.PLAYER }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.softDeleteUserByAdmin(adminId, adminId),
    ).rejects.toThrow(BadRequestException);
  });
});
