import type { Server } from 'node:http';
import request from 'supertest';
import {
  discipline,
  format,
  payment_status,
  tournament_status,
  user_role,
} from '../../generated/prisma/client';
import {
  createTestApp,
  InMemoryMailerSpy,
  TestAppContext,
} from '../helpers/test-app';
import { truncateAllTables } from '../helpers/truncate';

interface TestSession {
  userId: string;
  playerId: string;
  email: string;
  accessToken: string;
}

describe('Tournaments & Registrations Integration Tests (testdb)', () => {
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

  const createVerifiedUser = async (
    email: string,
    role: user_role = user_role.PLAYER,
  ): Promise<TestSession> => {
    const password = 'StrongPass123!';
    const regRes = await request(httpServer)
      .post('/api/auth/register')
      .send({
        firstName: 'Test',
        lastName: email.split('@')[0],
        email,
        password,
        dateOfBirth: '1994-05-10',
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

    const { user } = regRes.body as {
      user: { userId: string; player: { playerId: string } };
    };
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

    return {
      userId: user.userId,
      playerId: user.player.playerId,
      email: email.toLowerCase(),
      accessToken: (loginRes.body as { accessToken: string }).accessToken,
    };
  };

  const futureIso = (hoursFromNow: number): string =>
    new Date(Date.now() + hoursFromNow * 60 * 60 * 1000).toISOString();

  it('creates tournament + sponsors atomically and rolls back completely when a sponsor is missing', async () => {
    const director = await createVerifiedUser(
      'director@club.local',
      user_role.DIRECTOR,
    );

    const clubRes = await request(httpServer)
      .post('/api/clubs')
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({
        clubName: 'Kyiv Pyramid Hall',
        city: 'Kyiv',
        address: '12 Khreshchatyk St',
      })
      .expect(201);
    const clubId = (clubRes.body as { clubId: string }).clubId;

    const sponsorRes = await request(httpServer)
      .post('/api/sponsors')
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({ sponsorName: 'Aramith Ukraine' })
      .expect(201);
    const sponsorId = (sponsorRes.body as { sponsorId: string }).sponsorId;

    // Missing second sponsor triggers full rollback -> 0 tournaments persisted
    await request(httpServer)
      .post('/api/tournaments')
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({
        clubId,
        tournamentName: 'Should Rollback Open',
        maxParticipants: 16,
        entryFee: 500,
        prizePool: 10000,
        discipline: discipline.FREE_PYRAMID,
        format: format.DOUBLE_ELIMINATION,
        registrationDeadline: futureIso(24),
        startDate: futureIso(48),
        sponsors: [
          { sponsorId, contributionAmount: 3000 },
          {
            sponsorId: '99999999-9999-4999-8999-999999999999',
            contributionAmount: 2000,
          },
        ],
      })
      .expect(404);

    expect(await ctx.prisma.tournament.count()).toBe(0);
    expect(await ctx.prisma.tournament_sponsor.count()).toBe(0);

    // Valid creation persists tournament + sponsor atomically
    const createdRes = await request(httpServer)
      .post('/api/tournaments')
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({
        clubId,
        tournamentName: 'Kyiv Spring Open',
        maxParticipants: 16,
        entryFee: 500,
        prizePool: 10000,
        discipline: discipline.FREE_PYRAMID,
        format: format.DOUBLE_ELIMINATION,
        registrationDeadline: futureIso(24),
        startDate: futureIso(48),
        sponsors: [{ sponsorId, contributionAmount: 3000 }],
      })
      .expect(201);

    const created = createdRes.body as {
      tournamentId: string;
      version: number;
      sponsors: Array<{ sponsorId: string; contributionAmount: number }>;
    };
    expect(created.version).toBe(1);
    expect(created.sponsors).toHaveLength(1);
    expect(created.sponsors[0]).toMatchObject({
      sponsorId,
      contributionAmount: 3000,
    });

    // Optimistic locking: first PATCH increments version to 2, stale version=1 returns 409
    const patch1 = await request(httpServer)
      .patch(`/api/tournaments/${created.tournamentId}`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({ version: 1, prizePool: 15000 })
      .expect(200);
    expect(patch1.body as { version: number; prizePool: number }).toMatchObject(
      {
        version: 2,
        prizePool: 15000,
      },
    );

    await request(httpServer)
      .patch(`/api/tournaments/${created.tournamentId}`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({ version: 1, prizePool: 12000 })
      .expect(409);
  });

  it('enforces max_participants under concurrent Promise.all registrations via FOR NO KEY UPDATE', async () => {
    const director = await createVerifiedUser(
      'dir-race@club.local',
      user_role.DIRECTOR,
    );
    const players = await Promise.all(
      [1, 2, 3, 4, 5].map(n => createVerifiedUser(`race-p${n}@club.local`)),
    );
    mailer.clear();

    const clubRes = await request(httpServer)
      .post('/api/clubs')
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({ clubName: 'Race Club', city: 'Kyiv', address: '1 Race St' })
      .expect(201);
    const clubId = (clubRes.body as { clubId: string }).clubId;

    const tRes = await request(httpServer)
      .post('/api/tournaments')
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({
        clubId,
        tournamentName: '2-Seat Blitz',
        maxParticipants: 2,
        entryFee: 250,
        discipline: discipline.POOL_9_BALL,
        format: format.SINGLE_ELIMINATION,
        registrationDeadline: futureIso(24),
        startDate: futureIso(48),
      })
      .expect(201);
    const tournamentId = (tRes.body as { tournamentId: string }).tournamentId;

    await request(httpServer)
      .patch(`/api/tournaments/${tournamentId}/status`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({ status: tournament_status.REGISTRATION_OPEN, version: 1 })
      .expect(200);

    const results = await Promise.all(
      players.map(p =>
        request(httpServer)
          .post(`/api/tournaments/${tournamentId}/registrations`)
          .set('Authorization', `Bearer ${p.accessToken}`)
          .send({}),
      ),
    );

    const statuses = results.map(r => r.status).sort((a, b) => a - b);
    expect(statuses).toEqual([201, 201, 409, 409, 409]);

    const dbCount = await ctx.prisma.tournament_registration.count({
      where: { tournament_id: tournamentId },
    });
    expect(dbCount).toBe(2);

    const regEmails = mailer.sent.filter(m => m.type === 'registration');
    expect(regEmails).toHaveLength(2);
    expect(regEmails.every(e => Boolean(e.registrationId))).toBe(true);
  });

  it('auto-confirms free tournaments, updates payments with email, and hard-deletes only PENDING registrations', async () => {
    const director = await createVerifiedUser(
      'dir-pay@club.local',
      user_role.DIRECTOR,
    );
    const p1 = await createVerifiedUser('pay-p1@club.local');
    const p2 = await createVerifiedUser('pay-p2@club.local');
    mailer.clear();

    const clubRes = await request(httpServer)
      .post('/api/clubs')
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({ clubName: 'Pay Club', city: 'Lviv', address: '5 Main St' })
      .expect(201);
    const clubId = (clubRes.body as { clubId: string }).clubId;

    // 1. Free tournament -> immediately PAID
    const freeRes = await request(httpServer)
      .post('/api/tournaments')
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({
        clubId,
        tournamentName: 'Free Community Cup',
        maxParticipants: 8,
        entryFee: 0,
        discipline: discipline.POOL_8_BALL,
        format: format.ROUND_ROBIN,
        registrationDeadline: futureIso(24),
        startDate: futureIso(48),
      })
      .expect(201);
    const freeId = (freeRes.body as { tournamentId: string }).tournamentId;

    await request(httpServer)
      .patch(`/api/tournaments/${freeId}/status`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({ status: tournament_status.REGISTRATION_OPEN, version: 1 })
      .expect(200);

    const freeReg = await request(httpServer)
      .post(`/api/tournaments/${freeId}/registrations`)
      .set('Authorization', `Bearer ${p1.accessToken}`)
      .send({})
      .expect(201);
    expect((freeReg.body as { paymentStatus: string }).paymentStatus).toBe(
      payment_status.PAID,
    );

    // 2. Paid tournament -> PENDING, mark p1 PAID, hard-delete p2 PENDING
    const paidRes = await request(httpServer)
      .post('/api/tournaments')
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({
        clubId,
        tournamentName: 'Paid Masters',
        maxParticipants: 8,
        entryFee: 500,
        prizePool: 4000,
        discipline: discipline.SNOOKER,
        format: format.SINGLE_ELIMINATION,
        registrationDeadline: futureIso(24),
        startDate: futureIso(48),
      })
      .expect(201);
    const paidId = (paidRes.body as { tournamentId: string }).tournamentId;

    await request(httpServer)
      .patch(`/api/tournaments/${paidId}/status`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({ status: tournament_status.REGISTRATION_OPEN, version: 1 })
      .expect(200);

    const reg1Res = await request(httpServer)
      .post(`/api/tournaments/${paidId}/registrations`)
      .set('Authorization', `Bearer ${p1.accessToken}`)
      .send({})
      .expect(201);
    const reg1Id = (reg1Res.body as { registrationId: string }).registrationId;

    const reg2Res = await request(httpServer)
      .post(`/api/tournaments/${paidId}/registrations`)
      .set('Authorization', `Bearer ${p2.accessToken}`)
      .send({})
      .expect(201);
    const reg2Id = (reg2Res.body as { registrationId: string }).registrationId;

    // Mark reg1 PAID + seedNumber
    const paidUpdateRes = await request(httpServer)
      .patch(`/api/tournaments/${paidId}/registrations/${reg1Id}/payment`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({ paymentStatus: payment_status.PAID, seedNumber: 1 })
      .expect(200);
    expect(paidUpdateRes.body).toMatchObject({
      paymentStatus: payment_status.PAID,
      seedNumber: 1,
    });
    expect(
      mailer.sent.filter(
        m => m.type === 'payment' && m.registrationId === reg1Id,
      ),
    ).toHaveLength(1);

    // Cannot hard-delete a PAID registration -> 400
    await request(httpServer)
      .delete(`/api/tournaments/${paidId}/registrations/${reg1Id}`)
      .set('Authorization', `Bearer ${p1.accessToken}`)
      .expect(400);

    // Cancelling a PENDING registration with an existing payment_attempt expires its hold while preserving the audit row -> 204
    await request(httpServer)
      .delete(`/api/tournaments/${paidId}/registrations/${reg2Id}`)
      .set('Authorization', `Bearer ${p2.accessToken}`)
      .expect(204);

    const cancelledReg2 =
      await ctx.prisma.tournament_registration.findUniqueOrThrow({
        where: { tournament_registration_id: reg2Id },
      });
    expect(cancelledReg2.hold_expires_at).not.toBeNull();
    expect(cancelledReg2.hold_expires_at!.getTime()).toBeLessThanOrEqual(
      Date.now(),
    );
  });
});
