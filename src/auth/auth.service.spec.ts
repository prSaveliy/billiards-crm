import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { sports_title, user_role } from '../../generated/prisma/client';
import type { authConfig } from '../config';
import { EmailQueueService } from '../mailer/email-queue.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthRepository, UserWithPlayer } from './auth.repository';
import {
  AuthService,
  parseTtlToMs,
  RefreshRaceUnauthorizedException,
} from './auth.service';

const makeUser = (overrides: Partial<UserWithPlayer> = {}): UserWithPlayer => ({
  user_id: '11111111-1111-4111-8111-111111111111',
  first_name: 'Oleksandr',
  last_name: 'Palamar',
  email: 'palamar@club.local',
  password_hash: bcrypt.hashSync('StrongPass123!', 4),
  date_of_birth: new Date('1990-05-15'),
  role: user_role.PLAYER,
  token_version: 0,
  email_verified_at: new Date('2026-01-01T00:00:00Z'),
  created_at: new Date('2026-01-01T00:00:00Z'),
  updated_at: new Date('2026-01-01T00:00:00Z'),
  deleted_at: null,
  player: {
    player_id: '22222222-2222-4222-8222-222222222222',
    person_id: '11111111-1111-4111-8111-111111111111',
    rating: 1500,
    sports_title: sports_title.MASTER_OF_SPORTS,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
  },
  ...overrides,
});

describe('parseTtlToMs', () => {
  it('parses seconds, minutes, hours, and days', () => {
    expect(parseTtlToMs('30s')).toBe(30_000);
    expect(parseTtlToMs('15m')).toBe(900_000);
    expect(parseTtlToMs('2h')).toBe(7_200_000);
    expect(parseTtlToMs('7d')).toBe(604_800_000);
  });

  it('throws on invalid TTL strings', () => {
    expect(() => parseTtlToMs('10w')).toThrow('Invalid TTL format');
  });
});

describe('AuthService', () => {
  let service: AuthService;
  let repo: jest.Mocked<AuthRepository>;
  let emailQueue: jest.Mocked<EmailQueueService>;
  let jwtService: jest.Mocked<JwtService>;
  let prisma: { $transaction: jest.Mock };

  beforeEach(() => {
    prisma = {
      $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb({})),
    };
    repo = {
      findUserByEmail: jest.fn(),
      findActiveUserById: jest.fn(),
      createUserWithPlayerAndVerificationToken: jest.fn(),
      findValidAuthToken: jest.fn(),
      markEmailVerifiedAndTokenUsed: jest.fn().mockResolvedValue(true),
      replaceUnusedAuthToken: jest.fn(),
      createRefreshToken: jest.fn(),
      findRefreshTokenWithSession: jest.fn(),
      rotateRefreshToken: jest.fn().mockResolvedValue(true),
      revokeSession: jest.fn().mockResolvedValue(undefined),
      revokeSessionByTokenHash: jest.fn().mockResolvedValue(undefined),
      revokeAllSessionsForUser: jest.fn().mockResolvedValue(undefined),
      revokeAllSessionsAndBumpTokenVersion: jest
        .fn()
        .mockResolvedValue(undefined),
      resetPasswordAndClearSessions: jest.fn().mockResolvedValue(true),
      updatePasswordAndClearOtherSessions: jest.fn(),
    } as unknown as jest.Mocked<AuthRepository>;

    emailQueue = {
      enqueueVerificationEmail: jest.fn().mockResolvedValue(undefined),
      enqueuePasswordResetEmail: jest.fn().mockResolvedValue(undefined),
      enqueueTournamentRegistrationEmail: jest
        .fn()
        .mockResolvedValue(undefined),
      enqueuePaymentConfirmationEmail: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<EmailQueueService>;

    jwtService = {
      signAsync: jest
        .fn()
        .mockResolvedValueOnce('access.jwt.token')
        .mockResolvedValueOnce('refresh.jwt.token'),
      verifyAsync: jest.fn(),
    } as unknown as jest.Mocked<JwtService>;

    const authCfg: ConfigType<typeof authConfig> = {
      accessSecret: 'test-access-secret-key-at-least-32-characters',
      refreshSecret: 'test-refresh-secret-key-at-least-32-characters',
      accessTtl: '15m',
      refreshTtl: '7d',
      issuer: 'billiard-crm-api',
      audience: 'billiard-crm-client',
      refreshReuseGraceMs: 5000,
      bcryptRounds: 4,
      cookieSecure: false,
      tokenCleanupEnabled: false,
    };

    service = new AuthService(
      prisma as unknown as PrismaService,
      repo,
      jwtService,
      authCfg,
      emailQueue,
    );
  });

  describe('register', () => {
    it('creates user, player, verification token and sends email without exposing password_hash', async () => {
      const created = makeUser({ email_verified_at: null });
      repo.findUserByEmail.mockResolvedValue(null);
      repo.createUserWithPlayerAndVerificationToken.mockResolvedValue(created);

      const res = await service.register({
        firstName: 'Oleksandr',
        lastName: 'Palamar',
        email: '  PALAMAR@CLUB.LOCAL ',
        password: 'StrongPass123!',
        dateOfBirth: '1990-05-15',
      });

      expect(res.user.email).toBe('palamar@club.local');
      expect(res.user).not.toHaveProperty('password_hash');
      expect(res.user.player?.playerId).toBe(created.player?.player_id);
      expect(emailQueue.enqueueVerificationEmail.mock.calls).toHaveLength(1);
      expect(emailQueue.enqueueVerificationEmail.mock.calls[0][0]).toBe(
        'palamar@club.local',
      );
      expect(emailQueue.enqueueVerificationEmail.mock.calls[0][1]).toHaveLength(
        64,
      );
    });

    it('throws 409 Conflict when email already exists', async () => {
      repo.findUserByEmail.mockResolvedValue(makeUser());

      await expect(
        service.register({
          firstName: 'A',
          lastName: 'B',
          email: 'palamar@club.local',
          password: 'StrongPass123!',
          dateOfBirth: '1990-05-15',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('throws 400 BadRequest when date of birth is in the future', async () => {
      await expect(
        service.register({
          firstName: 'A',
          lastName: 'B',
          email: 'future@club.local',
          password: 'StrongPass123!',
          dateOfBirth: '2099-01-01',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('login', () => {
    it('returns accessToken and refreshToken for verified active user', async () => {
      const user = makeUser();
      repo.findUserByEmail.mockResolvedValue(user);

      const result = await service.login({
        email: 'palamar@club.local',
        password: 'StrongPass123!',
      });

      expect(result.response.accessToken).toBe('access.jwt.token');
      expect(result.refreshToken).toBe('refresh.jwt.token');
      expect(repo.createRefreshToken.mock.calls).toHaveLength(1);
    });

    it('throws 403 Forbidden for unverified email', async () => {
      const user = makeUser({ email_verified_at: null });
      repo.findUserByEmail.mockResolvedValue(user);

      await expect(
        service.login({
          email: 'palamar@club.local',
          password: 'StrongPass123!',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws 401 Unauthorized for unknown email or soft-deleted user', async () => {
      repo.findUserByEmail.mockResolvedValue(null);
      await expect(
        service.login({
          email: 'missing@club.local',
          password: 'StrongPass123!',
        }),
      ).rejects.toThrow(UnauthorizedException);

      repo.findUserByEmail.mockResolvedValue(
        makeUser({ deleted_at: new Date() }),
      );
      await expect(
        service.login({
          email: 'palamar@club.local',
          password: 'StrongPass123!',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('refresh', () => {
    const makeStoredToken = (
      userId: string,
      overrides: {
        revoked_at?: Date | null;
        expires_at?: Date;
        session_revoked_at?: Date | null;
      } = {},
    ) => ({
      token_id: 'tok-1',
      session_id: 'sess-1',
      token_hash: 'hash',
      expires_at: overrides.expires_at ?? new Date(Date.now() + 60_000),
      revoked_at: overrides.revoked_at ?? null,
      created_at: new Date(Date.now() - 120_000),
      refresh_session: {
        session_id: 'sess-1',
        user_id: userId,
        created_at: new Date(Date.now() - 120_000),
        revoked_at: overrides.session_revoked_at ?? null,
      },
    });

    it('rotates refresh token and issues new pair', async () => {
      const user = makeUser();
      jwtService.verifyAsync.mockResolvedValue({
        sub: user.user_id,
        jti: 'jti-1',
        type: 'refresh',
      });
      repo.findRefreshTokenWithSession.mockResolvedValue(
        makeStoredToken(user.user_id),
      );
      repo.findActiveUserById.mockResolvedValue(user);
      repo.rotateRefreshToken.mockResolvedValue(true);

      const result = await service.refresh('valid.refresh.token');

      expect(result.response.accessToken).toBe('access.jwt.token');
      expect(result.refreshToken).toBe('refresh.jwt.token');
      expect(jwtService.signAsync.mock.calls[0]?.[0]).toEqual(
        expect.objectContaining({
          sub: user.user_id,
          ver: user.token_version,
          type: 'access',
        }),
      );
      expect(repo.rotateRefreshToken.mock.calls).toHaveLength(1);
    });

    it('throws 401 when refresh cookie is missing', async () => {
      await expect(service.refresh(undefined)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('throws 401 when refresh session is already revoked', async () => {
      const user = makeUser();
      jwtService.verifyAsync.mockResolvedValue({
        sub: user.user_id,
        jti: 'jti-1',
        type: 'refresh',
      });
      repo.findRefreshTokenWithSession.mockResolvedValue(
        makeStoredToken(user.user_id, {
          session_revoked_at: new Date(Date.now() - 60_000),
        }),
      );

      await expect(service.refresh('valid.refresh.token')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(repo.rotateRefreshToken.mock.calls).toHaveLength(0);
    });

    it('throws RefreshRaceUnauthorizedException without revoking session within grace window', async () => {
      const user = makeUser();
      jwtService.verifyAsync.mockResolvedValue({
        sub: user.user_id,
        jti: 'jti-1',
        type: 'refresh',
      });
      repo.findRefreshTokenWithSession.mockResolvedValue(
        makeStoredToken(user.user_id, {
          revoked_at: new Date(Date.now() - 1_000),
        }),
      );

      await expect(service.refresh('valid.refresh.token')).rejects.toThrow(
        RefreshRaceUnauthorizedException,
      );
      expect(repo.revokeSession.mock.calls).toHaveLength(0);
    });

    it('revokes entire session when a revoked token is replayed after grace window', async () => {
      const user = makeUser();
      jwtService.verifyAsync.mockResolvedValue({
        sub: user.user_id,
        jti: 'jti-1',
        type: 'refresh',
      });
      repo.findRefreshTokenWithSession.mockResolvedValue(
        makeStoredToken(user.user_id, {
          revoked_at: new Date(Date.now() - 60_000),
        }),
      );

      await expect(service.refresh('valid.refresh.token')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(repo.revokeSession.mock.calls).toEqual([['sess-1']]);
    });

    it('throws RefreshRaceUnauthorizedException when atomic rotation loses race', async () => {
      const user = makeUser();
      jwtService.verifyAsync.mockResolvedValue({
        sub: user.user_id,
        jti: 'jti-1',
        type: 'refresh',
      });
      repo.findRefreshTokenWithSession.mockResolvedValue(
        makeStoredToken(user.user_id),
      );
      repo.findActiveUserById.mockResolvedValue(user);
      repo.rotateRefreshToken.mockResolvedValue(false);

      await expect(service.refresh('valid.refresh.token')).rejects.toThrow(
        RefreshRaceUnauthorizedException,
      );
      expect(repo.revokeSession.mock.calls).toHaveLength(0);
    });
  });

  describe('forgotPassword', () => {
    it('returns generic 200 message without sending email when user does not exist', async () => {
      repo.findUserByEmail.mockResolvedValue(null);

      const res = await service.forgotPassword({ email: 'nobody@club.local' });

      expect(res.message).toContain('If an account exists');
      expect(emailQueue.enqueuePasswordResetEmail.mock.calls).toHaveLength(0);
    });
  });

  describe('verifyEmail & resetPassword atomic consumption', () => {
    it('throws 400 when verification token was already consumed concurrently', async () => {
      repo.findValidAuthToken.mockResolvedValue({
        token_id: 'tok-v1',
        user_id: '11111111-1111-4111-8111-111111111111',
        type: 'EMAIL_VERIFICATION',
        token_hash: 'hash',
        expires_at: new Date(Date.now() + 60_000),
        used_at: null,
        created_at: new Date(),
      });
      repo.markEmailVerifiedAndTokenUsed.mockResolvedValue(false);

      await expect(
        service.verifyEmail({ token: 'a'.repeat(64) }),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws 400 when password reset token was already consumed concurrently', async () => {
      repo.findValidAuthToken.mockResolvedValue({
        token_id: 'tok-r1',
        user_id: '11111111-1111-4111-8111-111111111111',
        type: 'PASSWORD_RESET',
        token_hash: 'hash',
        expires_at: new Date(Date.now() + 60_000),
        used_at: null,
        created_at: new Date(),
      });
      repo.resetPasswordAndClearSessions.mockResolvedValue(false);

      await expect(
        service.resetPassword({
          token: 'a'.repeat(64),
          newPassword: 'NewPassword123!',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
