import type { Server } from 'node:http';
import request from 'supertest';
import {
  discipline,
  format,
  match_stage,
  match_status,
  participant_side,
  table_status,
  table_type,
  tournament_status,
  user_role,
} from '../../generated/prisma/client';
import {
  createTestApp,
  InMemoryMailerSpy,
  TestAppContext,
} from '../helpers/test-app';
import { truncateAllTables } from '../helpers/truncate';

interface TestUser {
  userId: string;
  playerId: string;
  accessToken: string;
}

describe('Matches Integration Tests (testdb)', () => {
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
  ): Promise<TestUser> => {
    const password = 'StrongPass123!';
    const regRes = await request(httpServer)
      .post('/api/auth/register')
      .send({
        firstName: 'Player',
        lastName: email.split('@')[0],
        email,
        password,
        dateOfBirth: '1991-04-12',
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
      accessToken: (loginRes.body as { accessToken: string }).accessToken,
    };
  };

  const setupTournamentWithTable = async (director: TestUser) => {
    const clubRes = await request(httpServer)
      .post('/api/clubs')
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({ clubName: 'Match Club', city: 'Kyiv', address: '1 Cue Ave' })
      .expect(201);
    const clubId = (clubRes.body as { clubId: string }).clubId;

    const tableRes = await request(httpServer)
      .post(`/api/clubs/${clubId}/tables`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({ tableNumber: 1, tableType: table_type.PYRAMID_12FT })
      .expect(201);
    const tableId = (tableRes.body as { tableId: string }).tableId;

    const futureIso = (h: number) =>
      new Date(Date.now() + h * 3600 * 1000).toISOString();

    const tRes = await request(httpServer)
      .post('/api/tournaments')
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({
        clubId,
        tournamentName: 'Kyiv Championship',
        maxParticipants: 16,
        discipline: discipline.FREE_PYRAMID,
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

    await request(httpServer)
      .patch(`/api/tournaments/${tournamentId}/status`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({ status: tournament_status.ONGOING, version: 2 })
      .expect(200);

    return { clubId, tableId, tournamentId };
  };

  it('prevents double-booking a billiard table under concurrent Promise.all requests via FOR NO KEY UPDATE', async () => {
    const director = await createVerifiedUser(
      'dir-match-race@club.local',
      user_role.DIRECTOR,
    );
    const p1 = await createVerifiedUser('mr-p1@club.local');
    const p2 = await createVerifiedUser('mr-p2@club.local');

    const { tableId, tournamentId } = await setupTournamentWithTable(director);

    const results = await Promise.all(
      [1, 2, 3, 4].map(() =>
        request(httpServer)
          .post(`/api/tournaments/${tournamentId}/matches`)
          .set('Authorization', `Bearer ${director.accessToken}`)
          .send({
            tableId,
            stage: match_stage.QUARTERFINAL,
            raceToFrames: 5,
            participants: [
              { side: participant_side.SIDE_1, playerId: p1.playerId },
              { side: participant_side.SIDE_2, playerId: p2.playerId },
            ],
          }),
      ),
    );

    const statuses = results.map(r => r.status).sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409, 409, 409]);

    const dbTable = await ctx.prisma.billiard_table.findUniqueOrThrow({
      where: { table_id: tableId },
    });
    expect(dbTable.table_status).toBe(table_status.RESERVED);
    expect(
      await ctx.prisma.match.count({ where: { tournament_id: tournamentId } }),
    ).toBe(1);
  });

  it('runs full lifecycle with optimistic lock 409, Elo K=32, table release, and post-match score correction', async () => {
    const director = await createVerifiedUser(
      'dir-elo@club.local',
      user_role.DIRECTOR,
    );
    const p1 = await createVerifiedUser('elo-p1@club.local');
    const p2 = await createVerifiedUser('elo-p2@club.local');

    // Seed equal starting ratings (1600 vs 1600)
    await request(httpServer)
      .patch(`/api/players/${p1.playerId}`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({ rating: 1600 })
      .expect(200);
    await request(httpServer)
      .patch(`/api/players/${p2.playerId}`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({ rating: 1600 })
      .expect(200);

    const { tableId, tournamentId } = await setupTournamentWithTable(director);

    const createRes = await request(httpServer)
      .post(`/api/tournaments/${tournamentId}/matches`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({
        tableId,
        stage: match_stage.FINAL,
        raceToFrames: 5,
        participants: [
          {
            side: participant_side.SIDE_1,
            playerId: p1.playerId,
            framePointsTarget: 9,
          },
          {
            side: participant_side.SIDE_2,
            playerId: p2.playerId,
            framePointsTarget: 7,
          },
        ],
      })
      .expect(201);

    const matchId = (createRes.body as { matchId: string }).matchId;

    // SCHEDULED -> IN_PROGRESS (version 1 -> 2, table RESERVED -> OCCUPIED)
    const startRes = await request(httpServer)
      .patch(`/api/matches/${matchId}`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({ version: 1, matchStatus: match_status.IN_PROGRESS })
      .expect(200);
    expect(startRes.body).toMatchObject({
      status: match_status.IN_PROGRESS,
      version: 2,
      table: { tableStatus: table_status.OCCUPIED },
    });

    // Stale version = 1 -> 409 Conflict
    await request(httpServer)
      .patch(`/api/matches/${matchId}`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({
        version: 1,
        participants: [{ side: participant_side.SIDE_1, framesWon: 2 }],
      })
      .expect(409);

    // IN_PROGRESS -> COMPLETED (version 2 -> 3, table -> AVAILABLE, Elo K=32: 1616 / 1584)
    const finishRes = await request(httpServer)
      .patch(`/api/matches/${matchId}`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({
        version: 2,
        matchStatus: match_status.COMPLETED,
        participants: [
          { side: participant_side.SIDE_1, framesWon: 5, isWinner: true },
          { side: participant_side.SIDE_2, framesWon: 3, isWinner: false },
        ],
      })
      .expect(200);

    expect(finishRes.body).toMatchObject({
      status: match_status.COMPLETED,
      version: 3,
      table: { tableStatus: table_status.AVAILABLE },
    });

    const [updatedP1, updatedP2] = await Promise.all([
      ctx.prisma.player.findUniqueOrThrow({
        where: { player_id: p1.playerId },
      }),
      ctx.prisma.player.findUniqueOrThrow({
        where: { player_id: p2.playerId },
      }),
    ]);
    expect(updatedP1.rating).toBe(1616);
    expect(updatedP2.rating).toBe(1584);

    // Post-match score/target correction allowed on COMPLETED match (Elo unchanged)
    const correctedRes = await request(httpServer)
      .patch(`/api/matches/${matchId}`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({
        version: 3,
        raceToFrames: 6,
        participants: [{ side: participant_side.SIDE_1, framesWon: 6 }],
      })
      .expect(200);
    expect(
      correctedRes.body as { version: number; raceToFrames: number },
    ).toMatchObject({
      version: 4,
      raceToFrames: 6,
    });

    // Flipping winner on COMPLETED match is rejected -> 400
    await request(httpServer)
      .patch(`/api/matches/${matchId}`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({
        version: 4,
        participants: [
          { side: participant_side.SIDE_1, isWinner: false },
          { side: participant_side.SIDE_2, isWinner: true },
        ],
      })
      .expect(400);

    // Public list endpoint returns tournament matches
    const listRes = await request(httpServer)
      .get(
        `/api/tournaments/${tournamentId}/matches?stage=${match_stage.FINAL}`,
      )
      .expect(200);
    expect((listRes.body as { meta: { total: number } }).meta.total).toBe(1);
  });

  it('hard-deletes a SCHEDULED match, cascades participants, and releases its table to AVAILABLE', async () => {
    const director = await createVerifiedUser(
      'dir-del@club.local',
      user_role.DIRECTOR,
    );
    const p1 = await createVerifiedUser('del-p1@club.local');
    const p2 = await createVerifiedUser('del-p2@club.local');
    const { tableId, tournamentId } = await setupTournamentWithTable(director);

    const createRes = await request(httpServer)
      .post(`/api/tournaments/${tournamentId}/matches`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({
        tableId,
        stage: match_stage.SEMIFINAL,
        raceToFrames: 4,
        participants: [
          { side: participant_side.SIDE_1, playerId: p1.playerId },
          { side: participant_side.SIDE_2, playerId: p2.playerId },
        ],
      })
      .expect(201);
    const matchId = (createRes.body as { matchId: string }).matchId;

    await request(httpServer)
      .delete(`/api/matches/${matchId}`)
      .set('Authorization', `Bearer ${director.accessToken}`)
      .expect(204);

    expect(await ctx.prisma.match.count({ where: { match_id: matchId } })).toBe(
      0,
    );
    expect(
      await ctx.prisma.match_participant.count({
        where: { match_id: matchId },
      }),
    ).toBe(0);

    const dbTable = await ctx.prisma.billiard_table.findUniqueOrThrow({
      where: { table_id: tableId },
    });
    expect(dbTable.table_status).toBe(table_status.AVAILABLE);
  });
});
