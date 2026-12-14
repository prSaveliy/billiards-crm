import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { user_role } from '../../../generated/prisma/client';
import type { authConfig } from '../../config';
import { UsersRepository } from '../../users/users.repository';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard', () => {
  let guard: JwtAuthGuard;
  let reflector: jest.Mocked<Reflector>;
  let jwtService: jest.Mocked<JwtService>;
  let usersRepository: jest.Mocked<UsersRepository>;

  const makeContext = (authHeader?: string): ExecutionContext =>
    ({
      getHandler: () => () => undefined,
      getClass: () => class {},
      switchToHttp: () => ({
        getRequest: () => ({
          headers: authHeader ? { authorization: authHeader } : {},
        }),
      }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(false),
    } as unknown as jest.Mocked<Reflector>;

    jwtService = {
      verifyAsync: jest.fn(),
    } as unknown as jest.Mocked<JwtService>;

    usersRepository = {
      findActiveAuthUser: jest.fn(),
    } as unknown as jest.Mocked<UsersRepository>;

    const authCfg: ConfigType<typeof authConfig> = {
      accessSecret: 'test-access-secret-key-at-least-32-characters',
      refreshSecret: 'test-refresh-secret-key-at-least-32-characters',
      accessTtl: '15m',
      refreshTtl: '7d',
      issuer: 'billiard-crm-api',
      audience: 'billiard-crm-client',
      refreshReuseGraceMs: 5000,
      cookieSecure: false,
      tokenCleanupEnabled: false,
      bcryptRounds: 4,
    };

    guard = new JwtAuthGuard(reflector, jwtService, authCfg, usersRepository);
  });

  it('allows request when payload ver matches user token_version', async () => {
    jwtService.verifyAsync.mockResolvedValue({
      sub: 'user-1',
      email: 'p@club.local',
      role: user_role.PLAYER,
      ver: 2,
      type: 'access',
    });
    usersRepository.findActiveAuthUser.mockResolvedValue({
      user_id: 'user-1',
      email: 'p@club.local',
      role: user_role.PLAYER,
      token_version: 2,
      player: { player_id: 'player-1' },
    });

    await expect(
      guard.canActivate(makeContext('Bearer valid.jwt')),
    ).resolves.toBe(true);
    expect(jwtService.verifyAsync.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        algorithms: ['HS256'],
        issuer: 'billiard-crm-api',
        audience: 'billiard-crm-client',
      }),
    );
  });

  it('rejects with 401 when payload ver does not match user token_version', async () => {
    jwtService.verifyAsync.mockResolvedValue({
      sub: 'user-1',
      email: 'p@club.local',
      role: user_role.PLAYER,
      ver: 1,
      type: 'access',
    });
    usersRepository.findActiveAuthUser.mockResolvedValue({
      user_id: 'user-1',
      email: 'p@club.local',
      role: user_role.PLAYER,
      token_version: 2,
      player: { player_id: 'player-1' },
    });

    await expect(
      guard.canActivate(makeContext('Bearer stale.jwt')),
    ).rejects.toThrow(UnauthorizedException);
  });
});
