import { auth_token_type } from '../../generated/prisma/client';
import { TokenCleanupService } from '../../src/token-cleanup/token-cleanup.service';
import { createTestApp, TestAppContext } from '../helpers/test-app';
import { truncateAllTables } from '../helpers/truncate';

describe('TokenCleanupService Integration Tests (testdb)', () => {
  let ctx: TestAppContext;
  let cleanupService: TokenCleanupService;

  beforeAll(async () => {
    ctx = await createTestApp();
    cleanupService = ctx.app.get(TokenCleanupService);
  });

  beforeEach(async () => {
    await truncateAllTables(ctx.prisma);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('purges expired tokens and empty sessions while preserving valid and revoked-but-unexpired tokens', async () => {
    const user = await ctx.prisma.users.create({
      data: {
        first_name: 'Cleanup',
        last_name: 'Tester',
        email: 'cleanup@club.local',
        password_hash: 'hashed',
        date_of_birth: new Date('1990-01-01'),
      },
    });

    const now = Date.now();
    const twoDaysAgo = new Date(now - 2 * 24 * 60 * 60 * 1000);
    const threeDaysAgo = new Date(now - 3 * 24 * 60 * 60 * 1000);
    const inTwoDays = new Date(now + 2 * 24 * 60 * 60 * 1000);

    // 1. Session with only an expired refresh token (>1 day past expiry) -> both deleted
    const expiredSession = await ctx.prisma.refresh_session.create({
      data: {
        user_id: user.user_id,
        created_at: threeDaysAgo,
        refresh_token: {
          create: {
            token_hash: 'a'.repeat(64),
            created_at: threeDaysAgo,
            expires_at: twoDaysAgo,
          },
        },
      },
    });

    // 2. Session with a revoked-but-unexpired token -> MUST stay for reuse detection
    const revokedUnexpiredSession = await ctx.prisma.refresh_session.create({
      data: {
        user_id: user.user_id,
        created_at: threeDaysAgo,
        refresh_token: {
          create: {
            token_hash: 'b'.repeat(64),
            created_at: threeDaysAgo,
            revoked_at: twoDaysAgo,
            expires_at: inTwoDays,
          },
        },
      },
    });

    // 3. Expired auth_token (>1 day past expiry) -> deleted
    await ctx.prisma.auth_token.create({
      data: {
        user_id: user.user_id,
        type: auth_token_type.EMAIL_VERIFICATION,
        token_hash: 'c'.repeat(64),
        created_at: threeDaysAgo,
        expires_at: twoDaysAgo,
      },
    });

    // 4. Active auth_token -> stays
    await ctx.prisma.auth_token.create({
      data: {
        user_id: user.user_id,
        type: auth_token_type.PASSWORD_RESET,
        token_hash: 'd'.repeat(64),
        expires_at: inTwoDays,
      },
    });

    const summary = await cleanupService.purgeExpired(new Date(now));

    expect(summary).toEqual({
      deletedRefreshTokens: 1,
      deletedRefreshSessions: 1,
      deletedAuthTokens: 1,
    });

    expect(
      await ctx.prisma.refresh_session.findUnique({
        where: { session_id: expiredSession.session_id },
      }),
    ).toBeNull();
    expect(
      await ctx.prisma.refresh_session.findUnique({
        where: { session_id: revokedUnexpiredSession.session_id },
      }),
    ).not.toBeNull();
    expect(await ctx.prisma.refresh_token.count()).toBe(1);
    expect(await ctx.prisma.auth_token.count()).toBe(1);
  });
});
