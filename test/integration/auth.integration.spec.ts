import type { Server } from 'node:http';
import request from 'supertest';
import {
  createTestApp,
  InMemoryMailerSpy,
  TestAppContext,
} from '../helpers/test-app';
import { truncateAllTables } from '../helpers/truncate';

function extractCookie(setCookieHeader: string | string[] | undefined): string {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const match = cookies.find(c => c.startsWith('refresh_token='));
  if (!match) {
    throw new Error('refresh_token cookie not found in response');
  }
  return match.split(';')[0];
}

describe('Auth, RBAC & Health Integration Tests (testdb)', () => {
  let ctx: TestAppContext;
  let httpServer: Server;
  let mailer: InMemoryMailerSpy;

  beforeAll(async () => {
    ctx = await createTestApp();
    httpServer = ctx.app.getHttpServer() as Server;
    mailer = ctx.mailer;
  });

  beforeEach(async () => {
    await truncateAllTables(ctx.prisma);
    mailer.clear();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  const registerAndVerify = async (
    email = 'player1@club.local',
    password = 'StrongPass123!',
  ) => {
    const regRes = await request(httpServer)
      .post('/api/auth/register')
      .send({
        firstName: 'Oleksandr',
        lastName: 'Palamar',
        email,
        password,
        dateOfBirth: '1990-05-15',
      })
      .expect(201);

    const verificationEmail = mailer.sent.find(
      m => m.type === 'verification' && m.to === email.toLowerCase(),
    );
    expect(verificationEmail?.token).toHaveLength(64);

    await request(httpServer)
      .post('/api/auth/verify-email')
      .send({ token: verificationEmail!.token })
      .expect(200);

    return regRes.body as {
      user: { userId: string; email: string; player: { playerId: string } };
    };
  };

  describe('Health probes', () => {
    it('GET /health returns 200 without auth and includes X-Request-Id header', async () => {
      const res = await request(httpServer).get('/health').expect(200);
      expect(res.body).toEqual({ status: 'ok' });
      expect(res.headers['x-request-id']).toBeDefined();
    });

    it('returns consistent error shape with requestId and timestamp on 401', async () => {
      const res = await request(httpServer)
        .post('/api/auth/logout-all')
        .set('X-Request-Id', 'trace-test-123')
        .expect(401);
      expect(res.headers['x-request-id']).toBe('trace-test-123');
      const body = res.body as Record<string, unknown>;
      expect(body.statusCode).toBe(401);
      expect(body.requestId).toBe('trace-test-123');
      expect(typeof body.timestamp).toBe('string');
      expect(typeof body.error).toBe('string');
    });

    it('GET /ready returns 200 when PostgreSQL testdb is reachable', async () => {
      const res = await request(httpServer).get('/ready').expect(200);
      expect(res.body).toEqual({ status: 'ok', database: 'up' });
    });
  });

  describe('Registration & Email Verification', () => {
    it('creates users, player, and auth_token in one transaction and does not leak password_hash', async () => {
      const res = await request(httpServer)
        .post('/api/auth/register')
        .send({
          firstName: 'Diana',
          lastName: 'Mironova',
          email: 'Mironova@Club.Local',
          password: 'StrongPass123!',
          dateOfBirth: '1996-05-09',
        })
        .expect(201);

      const body = res.body as {
        user: Record<string, unknown> & {
          userId: string;
          email: string;
          player: { playerId: string };
        };
      };

      expect(body.user.email).toBe('mironova@club.local');
      expect(body.user).not.toHaveProperty('password_hash');
      expect(body.user.player.playerId).toBeDefined();

      const dbUsers = await ctx.prisma.users.count();
      const dbPlayers = await ctx.prisma.player.count();
      const dbTokens = await ctx.prisma.auth_token.count();
      expect(dbUsers).toBe(1);
      expect(dbPlayers).toBe(1);
      expect(dbTokens).toBe(1);

      expect(mailer.sent).toHaveLength(1);
      expect(mailer.sent[0].type).toBe('verification');
    });

    it('rejects duplicate email with 409 Conflict', async () => {
      await registerAndVerify('dup@club.local');

      await request(httpServer)
        .post('/api/auth/register')
        .send({
          firstName: 'Other',
          lastName: 'Player',
          email: 'dup@club.local',
          password: 'StrongPass123!',
          dateOfBirth: '1992-01-01',
        })
        .expect(409);
    });

    it('blocks login with 403 until email is verified, and rejects verification token replay', async () => {
      await request(httpServer)
        .post('/api/auth/register')
        .send({
          firstName: 'Unverified',
          lastName: 'User',
          email: 'unverified@club.local',
          password: 'StrongPass123!',
          dateOfBirth: '1995-03-10',
        })
        .expect(201);

      await request(httpServer)
        .post('/api/auth/login')
        .send({ email: 'unverified@club.local', password: 'StrongPass123!' })
        .expect(403);

      const token = mailer.sent[0].token!;
      await request(httpServer)
        .post('/api/auth/verify-email')
        .send({ token })
        .expect(200);

      // Replay must fail
      await request(httpServer)
        .post('/api/auth/verify-email')
        .send({ token })
        .expect(400);

      // Now login succeeds
      await request(httpServer)
        .post('/api/auth/login')
        .send({ email: 'unverified@club.local', password: 'StrongPass123!' })
        .expect(200);
    });

    it('resend-verification replaces unused token and prevents email enumeration', async () => {
      await request(httpServer)
        .post('/api/auth/register')
        .send({
          firstName: 'Resend',
          lastName: 'User',
          email: 'resend@club.local',
          password: 'StrongPass123!',
          dateOfBirth: '1995-03-10',
        })
        .expect(201);

      const firstToken = mailer.sent[0].token!;

      await request(httpServer)
        .post('/api/auth/resend-verification')
        .send({ email: 'resend@club.local' })
        .expect(200);

      const secondToken = mailer.sent[1].token!;
      expect(secondToken).not.toBe(firstToken);

      // Old token invalidated
      await request(httpServer)
        .post('/api/auth/verify-email')
        .send({ token: firstToken })
        .expect(400);

      // New token works
      await request(httpServer)
        .post('/api/auth/verify-email')
        .send({ token: secondToken })
        .expect(200);

      // Unknown email still returns 200
      await request(httpServer)
        .post('/api/auth/resend-verification')
        .send({ email: 'nonexistent@club.local' })
        .expect(200);
    });
  });

  describe('Stateful JWT Login, Refresh Rotation & Logout', () => {
    it('sets HttpOnly refresh cookie, rotates on /refresh, and deletes DB session on /logout', async () => {
      await registerAndVerify('session@club.local');

      const loginRes = await request(httpServer)
        .post('/api/auth/login')
        .send({ email: 'session@club.local', password: 'StrongPass123!' })
        .expect(200);

      const setCookie = loginRes.headers['set-cookie'];
      const rawHeader = Array.isArray(setCookie)
        ? setCookie.join('; ')
        : String(setCookie);
      expect(rawHeader).toContain('HttpOnly');
      expect(rawHeader).toContain('SameSite=Strict');
      expect(rawHeader).toContain('Path=/api/auth');

      const cookie1 = extractCookie(setCookie);
      expect(
        await ctx.prisma.refresh_token.count({ where: { revoked_at: null } }),
      ).toBe(1);

      // Rotate via /refresh
      const refreshRes = await request(httpServer)
        .post('/api/auth/refresh')
        .set('Cookie', cookie1)
        .expect(200);

      const refreshBody = refreshRes.body as { accessToken: string };
      expect(refreshBody.accessToken).toBeDefined();
      const cookie2 = extractCookie(refreshRes.headers['set-cookie']);
      expect(cookie2).not.toBe(cookie1);
      expect(
        await ctx.prisma.refresh_token.count({ where: { revoked_at: null } }),
      ).toBe(1);
      expect(await ctx.prisma.refresh_token.count()).toBe(2);

      // Old rotated cookie is rejected (within grace window: 401 without clearing cookie)
      const graceReplayRes = await request(httpServer)
        .post('/api/auth/refresh')
        .set('Cookie', cookie1)
        .expect(401);
      expect(graceReplayRes.headers['set-cookie']).toBeUndefined();

      // Logout revokes DB session
      await request(httpServer)
        .post('/api/auth/logout')
        .set('Cookie', cookie2)
        .expect(200);

      expect(
        await ctx.prisma.refresh_session.count({ where: { revoked_at: null } }),
      ).toBe(0);

      // Refresh after logout fails
      await request(httpServer)
        .post('/api/auth/refresh')
        .set('Cookie', cookie2)
        .expect(401);
    });

    it('revokes compromised refresh_session on reuse after grace window without affecting other devices', async () => {
      await registerAndVerify('reuse@club.local');

      const deviceA = await request(httpServer)
        .post('/api/auth/login')
        .send({ email: 'reuse@club.local', password: 'StrongPass123!' })
        .expect(200);
      const deviceB = await request(httpServer)
        .post('/api/auth/login')
        .send({ email: 'reuse@club.local', password: 'StrongPass123!' })
        .expect(200);

      const cookieA1 = extractCookie(deviceA.headers['set-cookie']);
      const cookieB1 = extractCookie(deviceB.headers['set-cookie']);

      // Rotate Device A's cookie (simulating attacker using stolen cookieA1)
      const rotatedA = await request(httpServer)
        .post('/api/auth/refresh')
        .set('Cookie', cookieA1)
        .expect(200);
      const cookieA2 = extractCookie(rotatedA.headers['set-cookie']);

      // Backdate the revoked token beyond the 5s grace window
      await ctx.prisma.refresh_token.updateMany({
        where: { revoked_at: { not: null } },
        data: {
          created_at: new Date(Date.now() - 120_000),
          revoked_at: new Date(Date.now() - 60_000),
        },
      });

      // Replaying cookieA1 after grace window triggers reuse detection and clears cookie
      const replayRes = await request(httpServer)
        .post('/api/auth/refresh')
        .set('Cookie', cookieA1)
        .expect(401);
      expect(replayRes.headers['set-cookie']).toBeDefined();

      // Attacker's successor token cookieA2 is now dead
      await request(httpServer)
        .post('/api/auth/refresh')
        .set('Cookie', cookieA2)
        .expect(401);

      // Device B's separate session remains active
      await request(httpServer)
        .post('/api/auth/refresh')
        .set('Cookie', cookieB1)
        .expect(200);
    });

    it('handles concurrent refresh requests atomically without 404 or double rotation', async () => {
      await registerAndVerify('race@club.local');

      const loginRes = await request(httpServer)
        .post('/api/auth/login')
        .send({ email: 'race@club.local', password: 'StrongPass123!' })
        .expect(200);
      const cookie1 = extractCookie(loginRes.headers['set-cookie']);

      const [res1, res2] = await Promise.all([
        request(httpServer).post('/api/auth/refresh').set('Cookie', cookie1),
        request(httpServer).post('/api/auth/refresh').set('Cookie', cookie1),
      ]);

      const statuses = [res1.status, res2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 401]);

      expect(
        await ctx.prisma.refresh_token.count({ where: { revoked_at: null } }),
      ).toBe(1);
      expect(
        await ctx.prisma.refresh_session.count({ where: { revoked_at: null } }),
      ).toBe(1);

      const winner = res1.status === 200 ? res1 : res2;
      const winningCookie = extractCookie(winner.headers['set-cookie']);
      await request(httpServer)
        .post('/api/auth/refresh')
        .set('Cookie', winningCookie)
        .expect(200);
    });

    it('logout-all requires auth and revokes all sessions for the user', async () => {
      await registerAndVerify('multi@club.local');

      await request(httpServer).post('/api/auth/logout-all').expect(401);

      const login1 = await request(httpServer)
        .post('/api/auth/login')
        .send({ email: 'multi@club.local', password: 'StrongPass123!' })
        .expect(200);
      await request(httpServer)
        .post('/api/auth/login')
        .send({ email: 'multi@club.local', password: 'StrongPass123!' })
        .expect(200);

      expect(
        await ctx.prisma.refresh_session.count({ where: { revoked_at: null } }),
      ).toBe(2);

      const accessToken = (login1.body as { accessToken: string }).accessToken;
      await request(httpServer)
        .post('/api/auth/logout-all')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      expect(
        await ctx.prisma.refresh_session.count({ where: { revoked_at: null } }),
      ).toBe(0);

      // Existing access token is immediately rejected (token_version bumped)
      await request(httpServer)
        .post('/api/auth/logout-all')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(401);
    });
  });

  describe('Password Reset, Change Password & Soft-Delete Guard', () => {
    it('resets password via token and revokes all refresh tokens', async () => {
      await registerAndVerify('reset@club.local');

      const loginRes = await request(httpServer)
        .post('/api/auth/login')
        .send({ email: 'reset@club.local', password: 'StrongPass123!' })
        .expect(200);
      const oldAccessToken = (loginRes.body as { accessToken: string })
        .accessToken;
      const oldCookie = extractCookie(loginRes.headers['set-cookie']);

      await request(httpServer)
        .post('/api/auth/forgot-password')
        .send({ email: 'reset@club.local' })
        .expect(200);

      const resetEmail = mailer.sent.find(m => m.type === 'password-reset');
      expect(resetEmail?.token).toHaveLength(64);

      await request(httpServer)
        .post('/api/auth/reset-password')
        .send({ token: resetEmail!.token, newPassword: 'BrandNewPassword1!' })
        .expect(200);

      // All sessions and access tokens revoked immediately
      expect(
        await ctx.prisma.refresh_session.count({ where: { revoked_at: null } }),
      ).toBe(0);
      await request(httpServer)
        .post('/api/auth/logout-all')
        .set('Authorization', `Bearer ${oldAccessToken}`)
        .expect(401);
      await request(httpServer)
        .post('/api/auth/refresh')
        .set('Cookie', oldCookie)
        .expect(401);

      // Old password fails, new password works
      await request(httpServer)
        .post('/api/auth/login')
        .send({ email: 'reset@club.local', password: 'StrongPass123!' })
        .expect(401);
      await request(httpServer)
        .post('/api/auth/login')
        .send({ email: 'reset@club.local', password: 'BrandNewPassword1!' })
        .expect(200);
    });

    it('change-password verifies current password and revokes other sessions while keeping current cookie', async () => {
      await registerAndVerify('change@club.local');

      const session1 = await request(httpServer)
        .post('/api/auth/login')
        .send({ email: 'change@club.local', password: 'StrongPass123!' })
        .expect(200);
      const session2 = await request(httpServer)
        .post('/api/auth/login')
        .send({ email: 'change@club.local', password: 'StrongPass123!' })
        .expect(200);

      const accessToken1 = (session1.body as { accessToken: string })
        .accessToken;
      const cookie1 = extractCookie(session1.headers['set-cookie']);
      const cookie2 = extractCookie(session2.headers['set-cookie']);

      // Wrong current password -> 401
      await request(httpServer)
        .post('/api/auth/change-password')
        .set('Authorization', `Bearer ${accessToken1}`)
        .set('Cookie', cookie1)
        .send({
          currentPassword: 'WrongPassword123!',
          newPassword: 'UpdatedPassword1!',
        })
        .expect(401);

      // Correct current password -> 200
      await request(httpServer)
        .post('/api/auth/change-password')
        .set('Authorization', `Bearer ${accessToken1}`)
        .set('Cookie', cookie1)
        .send({
          currentPassword: 'StrongPass123!',
          newPassword: 'UpdatedPassword1!',
        })
        .expect(200);

      // Old access tokens are invalidated immediately; session 2 revoked; session 1 can still refresh
      await request(httpServer)
        .post('/api/auth/logout-all')
        .set('Authorization', `Bearer ${accessToken1}`)
        .expect(401);
      await request(httpServer)
        .post('/api/auth/refresh')
        .set('Cookie', cookie2)
        .expect(401);
      await request(httpServer)
        .post('/api/auth/refresh')
        .set('Cookie', cookie1)
        .expect(200);
    });

    it('immediately rejects soft-deleted users on authenticated routes and login', async () => {
      const { user } = await registerAndVerify('deleted@club.local');

      const loginRes = await request(httpServer)
        .post('/api/auth/login')
        .send({ email: 'deleted@club.local', password: 'StrongPass123!' })
        .expect(200);
      const accessToken = (loginRes.body as { accessToken: string })
        .accessToken;

      await ctx.prisma.users.update({
        where: { user_id: user.userId },
        data: { deleted_at: new Date() },
      });

      await request(httpServer)
        .post('/api/auth/logout-all')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(401);

      await request(httpServer)
        .post('/api/auth/login')
        .send({ email: 'deleted@club.local', password: 'StrongPass123!' })
        .expect(401);
    });

    it('consumes reset-password token atomically under concurrent requests', async () => {
      await registerAndVerify('resetrace@club.local');

      await request(httpServer)
        .post('/api/auth/forgot-password')
        .send({ email: 'resetrace@club.local' })
        .expect(200);

      const resetEmail = mailer.sent.find(m => m.type === 'password-reset');
      expect(resetEmail?.token).toHaveLength(64);

      const [res1, res2] = await Promise.all([
        request(httpServer)
          .post('/api/auth/reset-password')
          .send({ token: resetEmail!.token, newPassword: 'PasswordOne123!' }),
        request(httpServer)
          .post('/api/auth/reset-password')
          .send({ token: resetEmail!.token, newPassword: 'PasswordTwo123!' }),
      ]);

      const statuses = [res1.status, res2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 400]);

      const winningPassword =
        res1.status === 200 ? 'PasswordOne123!' : 'PasswordTwo123!';
      const losingPassword =
        res1.status === 200 ? 'PasswordTwo123!' : 'PasswordOne123!';

      await request(httpServer)
        .post('/api/auth/login')
        .send({ email: 'resetrace@club.local', password: winningPassword })
        .expect(200);
      await request(httpServer)
        .post('/api/auth/login')
        .send({ email: 'resetrace@club.local', password: losingPassword })
        .expect(401);
    });

    it('consumes verify-email token atomically under concurrent requests', async () => {
      await request(httpServer)
        .post('/api/auth/register')
        .send({
          firstName: 'Verify',
          lastName: 'Race',
          email: 'verifyrace@club.local',
          password: 'StrongPass123!',
          dateOfBirth: '1994-07-01',
        })
        .expect(201);

      const token = mailer.sent[0].token!;
      const [res1, res2] = await Promise.all([
        request(httpServer).post('/api/auth/verify-email').send({ token }),
        request(httpServer).post('/api/auth/verify-email').send({ token }),
      ]);

      const statuses = [res1.status, res2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 400]);
    });

    it('rejects verify-email and reset-password tokens for soft-deleted users', async () => {
      // 1. Soft-deleted user cannot verify email
      const regRes = await request(httpServer)
        .post('/api/auth/register')
        .send({
          firstName: 'Deleted',
          lastName: 'Verify',
          email: 'delverify@club.local',
          password: 'StrongPass123!',
          dateOfBirth: '1994-07-01',
        })
        .expect(201);
      const delUserId = (regRes.body as { user: { userId: string } }).user
        .userId;
      const verifyToken = mailer.sent[0].token!;

      await ctx.prisma.users.update({
        where: { user_id: delUserId },
        data: { deleted_at: new Date() },
      });

      await request(httpServer)
        .post('/api/auth/verify-email')
        .send({ token: verifyToken })
        .expect(400);

      const afterVerify = await ctx.prisma.users.findUnique({
        where: { user_id: delUserId },
      });
      expect(afterVerify?.email_verified_at).toBeNull();

      // 2. Soft-deleted user cannot reset password
      const { user } = await registerAndVerify('delreset@club.local');
      const beforeReset = await ctx.prisma.users.findUnique({
        where: { user_id: user.userId },
      });

      await request(httpServer)
        .post('/api/auth/forgot-password')
        .send({ email: 'delreset@club.local' })
        .expect(200);
      const resetToken = mailer.sent.find(
        m => m.type === 'password-reset',
      )!.token!;

      await ctx.prisma.users.update({
        where: { user_id: user.userId },
        data: { deleted_at: new Date() },
      });

      await request(httpServer)
        .post('/api/auth/reset-password')
        .send({ token: resetToken, newPassword: 'ShouldNotWork123!' })
        .expect(400);

      const afterReset = await ctx.prisma.users.findUnique({
        where: { user_id: user.userId },
      });
      expect(afterReset?.password_hash).toBe(beforeReset?.password_hash);
    });
  });
});

describe('Rate Limiting & Guard Order (testdb)', () => {
  let ctx: TestAppContext;
  let httpServer: Server;

  beforeAll(async () => {
    ctx = await createTestApp({ enableThrottling: true });
    httpServer = ctx.app.getHttpServer() as Server;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('throttles unauthenticated requests before JwtAuthGuard runs and skips /health', async () => {
    for (let i = 0; i < 5; i++) {
      await request(httpServer).post('/api/auth/change-password').expect(401);
    }

    // 6th request hits ThrottlerGuard (429) before JwtAuthGuard (401)
    await request(httpServer).post('/api/auth/change-password').expect(429);

    // /health is @SkipThrottle()
    await request(httpServer).get('/health').expect(200);
  });
});
