import type { Server } from 'node:http';
import request from 'supertest';
import {
  table_status,
  table_type,
  user_role,
} from '../../generated/prisma/client';
import {
  createTestApp,
  InMemoryMailerSpy,
  TestAppContext,
} from '../helpers/test-app';
import { truncateAllTables } from '../helpers/truncate';

describe('Clubs, Tables & Sponsors Integration Tests (testdb)', () => {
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

  const createVerifiedToken = async (
    email: string,
    role: user_role = user_role.PLAYER,
  ): Promise<string> => {
    const password = 'StrongPass123!';
    const regRes = await request(httpServer)
      .post('/api/auth/register')
      .send({
        firstName: 'Test',
        lastName: 'User',
        email,
        password,
        dateOfBirth: '1993-05-10',
      })
      .expect(201);

    const verificationEmail = mailer.sent.find(
      m => m.type === 'verification' && m.to === email.toLowerCase(),
    );
    if (!verificationEmail?.token) {
      throw new Error(`Missing verification token for ${email}`);
    }

    await request(httpServer)
      .post('/api/auth/verify-email')
      .send({ token: verificationEmail.token })
      .expect(200);

    const { user } = regRes.body as { user: { userId: string } };
    if (role !== user_role.PLAYER) {
      await ctx.prisma.users.update({
        where: { user_id: user.userId },
        data: { role },
      });
    }

    const loginRes = await request(httpServer)
      .post('/api/auth/login')
      .send({ email, password })
      .expect(200);

    return (loginRes.body as { accessToken: string }).accessToken;
  };

  describe('Clubs & Billiard Tables endpoints', () => {
    it('enforces RBAC, filters/paginates clubs, and handles table uniqueness & cross-club isolation', async () => {
      const playerToken = await createVerifiedToken(
        'player@club.local',
        user_role.PLAYER,
      );
      const directorToken = await createVerifiedToken(
        'director@club.local',
        user_role.DIRECTOR,
      );

      // PLAYER cannot create clubs
      await request(httpServer)
        .post('/api/clubs')
        .set('Authorization', `Bearer ${playerToken}`)
        .send({
          clubName: 'Denied Club',
          city: 'Kyiv',
          address: '1 Main St',
        })
        .expect(403);

      const club1Res = await request(httpServer)
        .post('/api/clubs')
        .set('Authorization', `Bearer ${directorToken}`)
        .send({
          clubName: 'Kyiv Pyramid Hall',
          city: 'Kyiv',
          address: '12 Khreshchatyk St',
        })
        .expect(201);
      const club1 = club1Res.body as { clubId: string; isActive: boolean };
      expect(club1.isActive).toBe(true);

      const club2Res = await request(httpServer)
        .post('/api/clubs')
        .set('Authorization', `Bearer ${directorToken}`)
        .send({
          clubName: 'Lviv Snooker Loft',
          city: 'Lviv',
          address: '8 Rynok Sq',
          isActive: false,
        })
        .expect(201);
      const club2 = club2Res.body as { clubId: string };

      // Add tables to club1
      const t1Res = await request(httpServer)
        .post(`/api/clubs/${club1.clubId}/tables`)
        .set('Authorization', `Bearer ${directorToken}`)
        .send({
          tableNumber: 1,
          tableType: table_type.PYRAMID_12FT,
        })
        .expect(201);
      const t1 = t1Res.body as { tableId: string; tableStatus: string };
      expect(t1.tableStatus).toBe(table_status.AVAILABLE);

      await request(httpServer)
        .post(`/api/clubs/${club1.clubId}/tables`)
        .set('Authorization', `Bearer ${directorToken}`)
        .send({
          tableNumber: 2,
          tableType: table_type.POOL_9FT,
          tableStatus: table_status.MAINTENANCE,
        })
        .expect(201);

      // Duplicate tableNumber in same club -> 409
      await request(httpServer)
        .post(`/api/clubs/${club1.clubId}/tables`)
        .set('Authorization', `Bearer ${directorToken}`)
        .send({
          tableNumber: 1,
          tableType: table_type.SNOOKER_12FT,
        })
        .expect(409);

      // Same tableNumber in a different club succeeds -> 201
      await request(httpServer)
        .post(`/api/clubs/${club2.clubId}/tables`)
        .set('Authorization', `Bearer ${directorToken}`)
        .send({
          tableNumber: 1,
          tableType: table_type.SNOOKER_12FT,
        })
        .expect(201);

      // Cross-club table update is blocked -> 404
      await request(httpServer)
        .patch(`/api/clubs/${club2.clubId}/tables/${t1.tableId}`)
        .set('Authorization', `Bearer ${directorToken}`)
        .send({ tableStatus: table_status.OCCUPIED })
        .expect(404);

      // Valid table update
      const updatedTableRes = await request(httpServer)
        .patch(`/api/clubs/${club1.clubId}/tables/${t1.tableId}`)
        .set('Authorization', `Bearer ${directorToken}`)
        .send({ tableStatus: table_status.RESERVED })
        .expect(200);
      expect(
        (updatedTableRes.body as { tableStatus: string }).tableStatus,
      ).toBe(table_status.RESERVED);

      // Filter club1 tables by status
      const tablesRes = await request(httpServer)
        .get(
          `/api/clubs/${club1.clubId}/tables?tableStatus=${table_status.MAINTENANCE}`,
        )
        .expect(200);
      expect(tablesRes.body).toHaveLength(1);
      expect(
        (tablesRes.body as Array<{ tableNumber: number }>)[0]?.tableNumber,
      ).toBe(2);

      // Filter clubs by isActive=false (verifies boolean query transform)
      const inactiveClubsRes = await request(httpServer)
        .get('/api/clubs?isActive=false')
        .expect(200);
      const inactiveBody = inactiveClubsRes.body as {
        data: Array<{ clubId: string; tableCount: number }>;
        meta: { total: number };
      };
      expect(inactiveBody.meta.total).toBe(1);
      expect(inactiveBody.data[0]).toMatchObject({
        clubId: club2.clubId,
        tableCount: 1,
      });

      // Club detail returns tables ordered by tableNumber ASC
      const clubDetailRes = await request(httpServer)
        .get(`/api/clubs/${club1.clubId}`)
        .expect(200);
      expect(
        (
          clubDetailRes.body as {
            tables: Array<{ tableNumber: number }>;
          }
        ).tables.map(t => t.tableNumber),
      ).toEqual([1, 2]);
    });
  });

  describe('Sponsors endpoints', () => {
    it('supports sponsor CRUD, uniqueness, nullable field clearing, and search', async () => {
      const playerToken = await createVerifiedToken(
        'player-s@club.local',
        user_role.PLAYER,
      );
      const adminToken = await createVerifiedToken(
        'admin-s@club.local',
        user_role.ADMIN,
      );

      // PLAYER cannot create sponsor -> 403
      await request(httpServer)
        .post('/api/sponsors')
        .set('Authorization', `Bearer ${playerToken}`)
        .send({ sponsorName: 'Blocked Sponsor' })
        .expect(403);

      const createRes = await request(httpServer)
        .post('/api/sponsors')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sponsorName: 'Aramith Ukraine',
          websiteUrl: 'https://aramith.example.com',
          contactEmail: 'Partners@Aramith.example.com',
        })
        .expect(201);

      const sponsor = createRes.body as {
        sponsorId: string;
        contactEmail: string;
      };
      expect(sponsor.contactEmail).toBe('partners@aramith.example.com');

      // Duplicate sponsor name -> 409
      await request(httpServer)
        .post('/api/sponsors')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ sponsorName: 'Aramith Ukraine' })
        .expect(409);

      // Clear nullable fields with null
      const patchRes = await request(httpServer)
        .patch(`/api/sponsors/${sponsor.sponsorId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ websiteUrl: null, contactEmail: null })
        .expect(200);
      expect(patchRes.body).toMatchObject({
        websiteUrl: null,
        contactEmail: null,
      });

      // Search & detail
      const listRes = await request(httpServer)
        .get('/api/sponsors?search=aramith')
        .expect(200);
      expect((listRes.body as { meta: { total: number } }).meta.total).toBe(1);

      await request(httpServer)
        .get(`/api/sponsors/${sponsor.sponsorId}`)
        .expect(200);
    });
  });
});
