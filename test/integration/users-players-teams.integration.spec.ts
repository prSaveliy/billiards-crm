import type { Server } from 'node:http';
import request from 'supertest';
import { sports_title, user_role } from '../../generated/prisma/client';
import {
  createTestApp,
  InMemoryMailerSpy,
  TestAppContext,
} from '../helpers/test-app';
import { truncateAllTables } from '../helpers/truncate';

interface TestUserSession {
  userId: string;
  playerId: string;
  email: string;
  accessToken: string;
  refreshCookie: string;
}

function extractRefreshCookie(
  setCookieHeader: string | string[] | undefined,
): string {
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

describe('Users, Players & Teams Integration Tests (testdb)', () => {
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

  const createVerifiedUser = async (params: {
    firstName: string;
    lastName: string;
    email: string;
    role?: user_role;
  }): Promise<TestUserSession> => {
    const password = 'StrongPass123!';
    const regRes = await request(httpServer)
      .post('/api/auth/register')
      .send({
        firstName: params.firstName,
        lastName: params.lastName,
        email: params.email,
        password,
        dateOfBirth: '1992-06-15',
      })
      .expect(201);

    const verificationEmail = mailer.sent.find(
      m => m.type === 'verification' && m.to === params.email.toLowerCase(),
    );
    if (!verificationEmail?.token) {
      throw new Error(`Missing verification token for ${params.email}`);
    }

    await request(httpServer)
      .post('/api/auth/verify-email')
      .send({ token: verificationEmail.token })
      .expect(200);

    const { user: registeredUser } = regRes.body as {
      user: { userId: string; player: { playerId: string } };
    };
    const userId = registeredUser.userId;
    const playerId = registeredUser.player.playerId;

    if (params.role && params.role !== user_role.PLAYER) {
      await ctx.prisma.users.update({
        where: { user_id: userId },
        data: { role: params.role },
      });
    }

    const loginRes = await request(httpServer)
      .post('/api/auth/login')
      .send({ email: params.email, password })
      .expect(200);

    const { accessToken } = loginRes.body as { accessToken: string };
    const refreshCookie = extractRefreshCookie(loginRes.headers['set-cookie']);

    return {
      userId,
      playerId,
      email: params.email.toLowerCase(),
      accessToken,
      refreshCookie,
    };
  };

  describe('Users endpoints', () => {
    it('supports GET/PATCH /api/users/me and validates payloads', async () => {
      const user = await createVerifiedUser({
        firstName: 'Oleksandr',
        lastName: 'Palamar',
        email: 'palamar@club.local',
      });

      const meRes = await request(httpServer)
        .get('/api/users/me')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .expect(200);

      expect(meRes.body).toMatchObject({
        userId: user.userId,
        firstName: 'Oleksandr',
        lastName: 'Palamar',
        email: 'palamar@club.local',
        dateOfBirth: '1992-06-15',
        role: user_role.PLAYER,
        player: {
          playerId: user.playerId,
          rating: null,
          sportsTitle: sports_title.NONE,
        },
      });
      expect(meRes.body).not.toHaveProperty('password_hash');
      expect(meRes.body).not.toHaveProperty('token_version');

      await request(httpServer)
        .patch('/api/users/me')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .send({})
        .expect(400);

      await request(httpServer)
        .patch('/api/users/me')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .send({ firstName: null })
        .expect(400);

      const patchRes = await request(httpServer)
        .patch('/api/users/me')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .send({ firstName: 'Sashko', dateOfBirth: '1991-03-10' })
        .expect(200);

      expect(patchRes.body).toMatchObject({
        firstName: 'Sashko',
        lastName: 'Palamar',
        dateOfBirth: '1991-03-10',
      });
    });

    it('soft-deletes account on DELETE /api/users/me and immediately invalidates tokens & sessions', async () => {
      const user = await createVerifiedUser({
        firstName: 'Ivan',
        lastName: 'Koval',
        email: 'koval@club.local',
      });

      await request(httpServer)
        .delete('/api/users/me')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .expect(204);

      const dbUser = await ctx.prisma.users.findUniqueOrThrow({
        where: { user_id: user.userId },
      });
      expect(dbUser.deleted_at).not.toBeNull();
      expect(dbUser.token_version).toBe(1);

      const activeSessions = await ctx.prisma.refresh_session.count({
        where: { user_id: user.userId, revoked_at: null },
      });
      expect(activeSessions).toBe(0);

      await request(httpServer)
        .get('/api/users/me')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .expect(401);

      await request(httpServer)
        .post('/api/auth/refresh')
        .set('Cookie', user.refreshCookie)
        .expect(401);
    });

    it('enforces ADMIN RBAC and self-modification guards on /api/users/:id/*', async () => {
      const admin = await createVerifiedUser({
        firstName: 'Admin',
        lastName: 'Root',
        email: 'admin@club.local',
        role: user_role.ADMIN,
      });
      const player = await createVerifiedUser({
        firstName: 'Regular',
        lastName: 'Player',
        email: 'regular@club.local',
      });

      await request(httpServer)
        .patch(`/api/users/${admin.userId}/role`)
        .set('Authorization', `Bearer ${player.accessToken}`)
        .send({ role: user_role.DIRECTOR })
        .expect(403);

      await request(httpServer)
        .patch(`/api/users/${admin.userId}/role`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ role: user_role.PLAYER })
        .expect(400);

      const roleRes = await request(httpServer)
        .patch(`/api/users/${player.userId}/role`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ role: user_role.DIRECTOR })
        .expect(200);
      expect((roleRes.body as { role: string }).role).toBe(user_role.DIRECTOR);

      await request(httpServer)
        .delete(`/api/users/${admin.userId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(400);

      await request(httpServer)
        .delete(`/api/users/${player.userId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(204);

      await request(httpServer)
        .get('/api/users/me')
        .set('Authorization', `Bearer ${player.accessToken}`)
        .expect(401);
    });
  });

  describe('Players endpoints', () => {
    it('filters, sorts, paginates active players and excludes soft-deleted users', async () => {
      const director = await createVerifiedUser({
        firstName: 'Dir',
        lastName: 'One',
        email: 'dir@club.local',
        role: user_role.DIRECTOR,
      });
      const p1 = await createVerifiedUser({
        firstName: 'Anna',
        lastName: 'Kovalenko',
        email: 'anna@club.local',
      });
      const p2 = await createVerifiedUser({
        firstName: 'Bohdan',
        lastName: 'Shevchenko',
        email: 'bohdan@club.local',
      });
      const p3 = await createVerifiedUser({
        firstName: 'Deleted',
        lastName: 'User',
        email: 'deleted@club.local',
      });

      // PLAYER cannot update ratings
      await request(httpServer)
        .patch(`/api/players/${p1.playerId}`)
        .set('Authorization', `Bearer ${p1.accessToken}`)
        .send({ rating: 2000 })
        .expect(403);

      // DIRECTOR can update ratings and titles
      await request(httpServer)
        .patch(`/api/players/${p1.playerId}`)
        .set('Authorization', `Bearer ${director.accessToken}`)
        .send({
          rating: 1900,
          sportsTitle: sports_title.MASTER_OF_SPORTS,
        })
        .expect(200);

      await request(httpServer)
        .patch(`/api/players/${p2.playerId}`)
        .set('Authorization', `Bearer ${director.accessToken}`)
        .send({
          rating: 1500,
          sportsTitle: sports_title.FIRST_CATEGORY,
        })
        .expect(200);

      // Soft-delete p3
      await request(httpServer)
        .delete('/api/users/me')
        .set('Authorization', `Bearer ${p3.accessToken}`)
        .expect(204);

      // Public list excludes soft-deleted user and orders highest rating first (NULLS LAST)
      const listRes = await request(httpServer)
        .get('/api/players?sortBy=rating&sortOrder=desc&page=1&limit=2')
        .expect(200);

      const listBody = listRes.body as {
        data: Array<{ playerId: string; rating: number | null }>;
        meta: {
          total: number;
          page: number;
          limit: number;
          totalPages: number;
        };
      };
      expect(listBody.meta).toEqual({
        total: 3, // director + p1 + p2 (p3 excluded)
        page: 1,
        limit: 2,
        totalPages: 2,
      });
      expect(listBody.data.map(p => p.playerId)).toEqual([
        p1.playerId,
        p2.playerId,
      ]);

      // Filter by sportsTitle + minRating + search
      const filteredRes = await request(httpServer)
        .get(
          `/api/players?sportsTitle=${sports_title.MASTER_OF_SPORTS}&minRating=1800&search=koval`,
        )
        .expect(200);

      const filteredBody = filteredRes.body as {
        data: Array<{ playerId: string }>;
        meta: { total: number };
      };
      expect(filteredBody.meta.total).toBe(1);
      expect(filteredBody.data[0]?.playerId).toBe(p1.playerId);

      // Soft-deleted player returns 404 on detail endpoint
      await request(httpServer).get(`/api/players/${p3.playerId}`).expect(404);
    });
  });

  describe('Teams endpoints', () => {
    it('creates team + captain atomically and enforces roster ownership & constraints', async () => {
      const admin = await createVerifiedUser({
        firstName: 'Admin',
        lastName: 'Boss',
        email: 'admin-team@club.local',
        role: user_role.ADMIN,
      });
      const captain = await createVerifiedUser({
        firstName: 'Captain',
        lastName: 'Cue',
        email: 'captain@club.local',
      });
      const teammate = await createVerifiedUser({
        firstName: 'Second',
        lastName: 'Player',
        email: 'teammate@club.local',
      });
      const outsider = await createVerifiedUser({
        firstName: 'Random',
        lastName: 'Outsider',
        email: 'outsider@club.local',
      });

      const createRes = await request(httpServer)
        .post('/api/teams')
        .set('Authorization', `Bearer ${captain.accessToken}`)
        .send({ teamName: 'Kyiv Breakers' })
        .expect(201);

      const team = createRes.body as {
        teamId: string;
        teamName: string;
        captain: { playerId: string };
        members: Array<{ playerId: string; isCaptain: boolean }>;
      };
      expect(team.teamName).toBe('Kyiv Breakers');
      expect(team.captain.playerId).toBe(captain.playerId);
      expect(team.members).toHaveLength(1);
      expect(team.members[0]).toMatchObject({
        playerId: captain.playerId,
        isCaptain: true,
      });

      // Duplicate team name -> 409 Conflict
      await request(httpServer)
        .post('/api/teams')
        .set('Authorization', `Bearer ${teammate.accessToken}`)
        .send({ teamName: 'Kyiv Breakers' })
        .expect(409);

      // Outsider cannot add members -> 403
      await request(httpServer)
        .post(`/api/teams/${team.teamId}/members`)
        .set('Authorization', `Bearer ${outsider.accessToken}`)
        .send({ playerId: teammate.playerId })
        .expect(403);

      // Captain adds teammate -> 201
      const addRes = await request(httpServer)
        .post(`/api/teams/${team.teamId}/members`)
        .set('Authorization', `Bearer ${captain.accessToken}`)
        .send({ playerId: teammate.playerId })
        .expect(201);
      expect((addRes.body as { members: unknown[] }).members).toHaveLength(2);

      // Duplicate member -> 409
      await request(httpServer)
        .post(`/api/teams/${team.teamId}/members`)
        .set('Authorization', `Bearer ${captain.accessToken}`)
        .send({ playerId: teammate.playerId })
        .expect(409);

      // Public team list & player detail reflect membership
      const teamsListRes = await request(httpServer)
        .get('/api/teams?search=breakers')
        .expect(200);
      expect(
        (teamsListRes.body as { data: Array<{ memberCount: number }> }).data[0]
          ?.memberCount,
      ).toBe(2);

      const playerDetailRes = await request(httpServer)
        .get(`/api/players/${captain.playerId}`)
        .expect(200);
      expect(
        (
          playerDetailRes.body as {
            teams: Array<{ teamId: string; isCaptain: boolean }>;
          }
        ).teams,
      ).toEqual([
        expect.objectContaining({
          teamId: team.teamId,
          isCaptain: true,
        }),
      ]);

      // Cannot remove captain -> 400
      await request(httpServer)
        .delete(`/api/teams/${team.teamId}/members/${captain.playerId}`)
        .set('Authorization', `Bearer ${captain.accessToken}`)
        .expect(400);

      // ADMIN can remove non-captain member -> 204
      await request(httpServer)
        .delete(`/api/teams/${team.teamId}/members/${teammate.playerId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(204);

      // Removing again -> 404
      await request(httpServer)
        .delete(`/api/teams/${team.teamId}/members/${teammate.playerId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(404);
    });
  });
});
