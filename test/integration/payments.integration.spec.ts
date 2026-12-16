import type { Server } from 'node:http';
import request from 'supertest';
import {
  discipline,
  format,
  payment_attempt_status,
  payment_status,
  tournament_status,
  user_role,
} from '../../generated/prisma/client';
import { getValidatedEnv } from '../../src/config/env.validation';
import {
  signStubWebhookPayload,
  STUB_SIGNATURE_HEADER,
} from '../../src/payments/gateway/stub-payment-gateway.adapter';
import { PaymentsService } from '../../src/payments/payments.service';
import {
  createTestApp,
  InMemoryMailerSpy,
  TestAppContext,
} from '../helpers/test-app';
import { truncateAllTables } from '../helpers/truncate';

const PASSWORD = 'StrongPassword123!';

interface AuthUser {
  accessToken: string;
  userId: string;
  playerId: string;
  email: string;
}

describe('Payments & Webhooks (integration)', () => {
  let ctx: TestAppContext;
  let httpServer: Server;
  let mailer: InMemoryMailerSpy;
  let paymentsService: PaymentsService;
  let webhookSecret: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    httpServer = ctx.app.getHttpServer() as Server;
    mailer = ctx.mailer;
    paymentsService = ctx.app.get(PaymentsService);
    webhookSecret = getValidatedEnv().PAYMENT_WEBHOOK_SECRET;
  });

  beforeEach(async () => {
    await truncateAllTables(ctx.prisma);
    mailer.clear();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  async function createVerifiedUser(
    email: string,
    role: user_role = user_role.PLAYER,
  ): Promise<AuthUser> {
    const regRes = await request(httpServer)
      .post('/api/auth/register')
      .send({
        email,
        password: PASSWORD,
        firstName: 'Test',
        lastName: 'Player',
        dateOfBirth: '1994-05-10',
      })
      .expect(201);

    const userId = (regRes.body as { user: { userId: string } }).user.userId;
    const playerId = (regRes.body as { user: { player: { playerId: string } } })
      .user.player.playerId;

    const verifyMail = mailer.sent.find(
      m => m.type === 'verification' && m.to === email,
    );
    expect(verifyMail?.token).toBeDefined();

    await request(httpServer)
      .post('/api/auth/verify-email')
      .send({ token: verifyMail!.token })
      .expect(200);

    if (role !== user_role.PLAYER) {
      await ctx.prisma.users.update({
        where: { user_id: userId },
        data: { role },
      });
    }

    const loginRes = await request(httpServer)
      .post('/api/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);

    return {
      accessToken: (loginRes.body as { accessToken: string }).accessToken,
      userId,
      playerId,
      email,
    };
  }

  function futureIso(hoursFromNow: number): string {
    return new Date(Date.now() + hoursFromNow * 3_600_000).toISOString();
  }

  async function createOpenPaidTournament(
    director: AuthUser,
    options: { maxParticipants?: number; entryFee?: number } = {},
  ): Promise<string> {
    const clubRes = await request(httpServer)
      .post('/api/clubs')
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({ clubName: 'Pay Arena', city: 'Kyiv', address: '1 Cue St' })
      .expect(201);
    const clubId = (clubRes.body as { clubId: string }).clubId;

    const tRes = await request(httpServer)
      .post('/api/tournaments')
      .set('Authorization', `Bearer ${director.accessToken}`)
      .send({
        clubId,
        tournamentName: 'Kyiv Paid Cup',
        maxParticipants: options.maxParticipants ?? 8,
        entryFee: options.entryFee ?? 500,
        prizePool: 4000,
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

    return tournamentId;
  }

  function sendSignedWebhook(payload: Record<string, unknown>) {
    const raw = JSON.stringify(payload);
    const sig = signStubWebhookPayload(raw, webhookSecret);
    return request(httpServer)
      .post('/api/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set(STUB_SIGNATURE_HEADER, sig)
      .send(raw);
  }

  it('completes paid registration via signed webhook, rejects invalid signatures/amounts, and deduplicates replays', async () => {
    const director = await createVerifiedUser(
      'dir-wh@club.local',
      user_role.DIRECTOR,
    );
    const player = await createVerifiedUser('p-wh@club.local');
    const tournamentId = await createOpenPaidTournament(director);
    mailer.clear();

    const regRes = await request(httpServer)
      .post(`/api/tournaments/${tournamentId}/registrations`)
      .set('Authorization', `Bearer ${player.accessToken}`)
      .send({})
      .expect(201);

    const body = regRes.body as {
      registrationId: string;
      paymentStatus: string;
      holdExpiresAt: string | null;
      holdGeneration: number;
      checkoutUrl?: string;
    };
    expect(body.paymentStatus).toBe(payment_status.PENDING);
    expect(body.holdExpiresAt).not.toBeNull();
    expect(body.holdGeneration).toBe(1);
    expect(body.checkoutUrl).toContain('stub_cs_');

    const attempt = await ctx.prisma.payment_attempt.findFirstOrThrow({
      where: { registration_id: body.registrationId },
    });

    // Missing signature -> 401
    await request(httpServer)
      .post('/api/webhooks/payments')
      .send({ eventId: 'evt_no_sig' })
      .expect(401);

    // Amount mismatch -> 400
    await sendSignedWebhook({
      eventId: 'evt_bad_amt',
      eventType: 'charge.successful',
      sessionId: attempt.provider_session_id,
      chargeId: 'ch_bad_amt',
      amount: '1.00',
      currency: 'UAH',
    }).expect(400);

    // Valid charge.successful -> 200 processed: true
    const okRes = await sendSignedWebhook({
      eventId: 'evt_paid_1',
      eventType: 'charge.successful',
      sessionId: attempt.provider_session_id,
      chargeId: 'ch_paid_1',
      amount: '500.00',
      currency: 'UAH',
    }).expect(200);
    expect(okRes.body).toEqual({ received: true, processed: true });

    const updatedReg =
      await ctx.prisma.tournament_registration.findUniqueOrThrow({
        where: { tournament_registration_id: body.registrationId },
      });
    expect(updatedReg.payment_status).toBe(payment_status.PAID);
    expect(updatedReg.hold_expires_at).toBeNull();

    const updatedAttempt = await ctx.prisma.payment_attempt.findUniqueOrThrow({
      where: { attempt_id: attempt.attempt_id },
    });
    expect(updatedAttempt.status).toBe(payment_attempt_status.SUCCEEDED);
    expect(updatedAttempt.provider_charge_id).toBe('ch_paid_1');

    // Duplicate replay -> 200 alreadyProcessed: true, no duplicate confirmation email
    const dupRes = await sendSignedWebhook({
      eventId: 'evt_paid_1',
      eventType: 'charge.successful',
      sessionId: attempt.provider_session_id,
      chargeId: 'ch_paid_1',
      amount: '500.00',
      currency: 'UAH',
    }).expect(200);
    expect(dupRes.body).toEqual({ received: true, alreadyProcessed: true });

    expect(
      mailer.sent.filter(
        m => m.type === 'payment' && m.registrationId === body.registrationId,
      ),
    ).toHaveLength(1);
  });

  it('handles charge.failed, enforces max 3 retry attempts, and returns 410 Gone after hold expiry', async () => {
    const director = await createVerifiedUser(
      'dir-retry@club.local',
      user_role.DIRECTOR,
    );
    const player = await createVerifiedUser('p-retry@club.local');
    const tournamentId = await createOpenPaidTournament(director);

    const regRes = await request(httpServer)
      .post(`/api/tournaments/${tournamentId}/registrations`)
      .set('Authorization', `Bearer ${player.accessToken}`)
      .send({})
      .expect(201);
    const registrationId = (regRes.body as { registrationId: string })
      .registrationId;

    const attempt1 = await ctx.prisma.payment_attempt.findFirstOrThrow({
      where: { registration_id: registrationId, attempt_number: 1 },
    });

    // charge.failed marks attempt 1 FAILED, keeps registration PENDING
    const failRes = await sendSignedWebhook({
      eventId: 'evt_fail_1',
      eventType: 'charge.failed',
      sessionId: attempt1.provider_session_id,
      amount: '500.00',
      currency: 'UAH',
      failureReason: 'insufficient_funds',
    }).expect(200);
    expect(failRes.body).toEqual({ received: true, processed: false });

    // Retry #2
    const retry2 = await request(httpServer)
      .post(
        `/api/tournaments/${tournamentId}/registrations/${registrationId}/retry-payment`,
      )
      .set('Authorization', `Bearer ${player.accessToken}`)
      .expect(200);
    expect((retry2.body as { attempt: number }).attempt).toBe(2);

    // Retry #3 (expires attempt #2 first)
    const retry3 = await request(httpServer)
      .post(
        `/api/tournaments/${tournamentId}/registrations/${registrationId}/retry-payment`,
      )
      .set('Authorization', `Bearer ${player.accessToken}`)
      .expect(200);
    expect((retry3.body as { attempt: number }).attempt).toBe(3);

    const attempt2 = await ctx.prisma.payment_attempt.findFirstOrThrow({
      where: { registration_id: registrationId, attempt_number: 2 },
    });
    expect(attempt2.status).toBe(payment_attempt_status.EXPIRED);

    // Retry #4 -> 400 MAX_RETRY_ATTEMPTS_EXCEEDED
    await request(httpServer)
      .post(
        `/api/tournaments/${tournamentId}/registrations/${registrationId}/retry-payment`,
      )
      .set('Authorization', `Bearer ${player.accessToken}`)
      .expect(400);

    // Expire hold -> 410 Gone
    await ctx.prisma.tournament_registration.update({
      where: { tournament_registration_id: registrationId },
      data: { hold_expires_at: new Date(Date.now() - 60_000) },
    });

    await request(httpServer)
      .post(
        `/api/tournaments/${tournamentId}/registrations/${registrationId}/retry-payment`,
      )
      .set('Authorization', `Bearer ${player.accessToken}`)
      .expect(410);
  });

  it('reuses active checkout session and increments hold_generation on re-registration after expiry', async () => {
    const director = await createVerifiedUser(
      'dir-gen@club.local',
      user_role.DIRECTOR,
    );
    const player = await createVerifiedUser('p-gen@club.local');
    const tournamentId = await createOpenPaidTournament(director);

    const first = await request(httpServer)
      .post(`/api/tournaments/${tournamentId}/registrations`)
      .set('Authorization', `Bearer ${player.accessToken}`)
      .send({})
      .expect(201);
    const firstBody = first.body as {
      registrationId: string;
      checkoutUrl: string;
      holdGeneration: number;
    };

    // Repeat POST during active hold -> reuses exact same checkoutUrl, no new attempt
    const second = await request(httpServer)
      .post(`/api/tournaments/${tournamentId}/registrations`)
      .set('Authorization', `Bearer ${player.accessToken}`)
      .send({})
      .expect(201);
    expect((second.body as { checkoutUrl: string }).checkoutUrl).toBe(
      firstBody.checkoutUrl,
    );
    expect(
      await ctx.prisma.payment_attempt.count({
        where: { registration_id: firstBody.registrationId },
      }),
    ).toBe(1);

    // Expire hold and run hold-expiry handler -> sends session-expired email
    await ctx.prisma.tournament_registration.update({
      where: { tournament_registration_id: firstBody.registrationId },
      data: { hold_expires_at: new Date(Date.now() - 10_000) },
    });
    await paymentsService.handleHoldExpired(firstBody.registrationId, 1);
    expect(
      mailer.sent.filter(
        m =>
          m.type === 'session-expired' &&
          m.registrationId === firstBody.registrationId,
      ),
    ).toHaveLength(1);

    // Re-register after expiry -> bumps hold_generation to 2 with fresh attempt_number = 1
    const third = await request(httpServer)
      .post(`/api/tournaments/${tournamentId}/registrations`)
      .set('Authorization', `Bearer ${player.accessToken}`)
      .send({})
      .expect(201);
    const thirdBody = third.body as {
      registrationId: string;
      holdGeneration: number;
      checkoutUrl: string;
    };
    expect(thirdBody.registrationId).toBe(firstBody.registrationId);
    expect(thirdBody.holdGeneration).toBe(2);
    expect(thirdBody.checkoutUrl).not.toBe(firstBody.checkoutUrl);

    const gen2Attempt = await ctx.prisma.payment_attempt.findFirstOrThrow({
      where: { registration_id: firstBody.registrationId, hold_generation: 2 },
    });
    expect(gen2Attempt.attempt_number).toBe(1);
  });

  it('routes late charge.successful to REFUND_PENDING without evicting an active hold and completes auto-refund', async () => {
    const director = await createVerifiedUser(
      'dir-late@club.local',
      user_role.DIRECTOR,
    );
    const playerSeed = await createVerifiedUser('p-late-seed@club.local');
    const playerA = await createVerifiedUser('p-late-a@club.local');
    const playerB = await createVerifiedUser('p-late-b@club.local');
    const tournamentId = await createOpenPaidTournament(director, {
      maxParticipants: 2,
    });

    // Seat 1 is already taken by playerSeed
    await request(httpServer)
      .post(`/api/tournaments/${tournamentId}/registrations`)
      .set('Authorization', `Bearer ${playerSeed.accessToken}`)
      .send({})
      .expect(201);

    // Player A registers for Seat 2 and then hold expires
    const regARes = await request(httpServer)
      .post(`/api/tournaments/${tournamentId}/registrations`)
      .set('Authorization', `Bearer ${playerA.accessToken}`)
      .send({})
      .expect(201);
    const regAId = (regARes.body as { registrationId: string }).registrationId;
    const attemptA = await ctx.prisma.payment_attempt.findFirstOrThrow({
      where: { registration_id: regAId },
    });

    await ctx.prisma.tournament_registration.update({
      where: { tournament_registration_id: regAId },
      data: { hold_expires_at: new Date(Date.now() - 60_000) },
    });

    // Player B takes the 1 active seat
    const regBRes = await request(httpServer)
      .post(`/api/tournaments/${tournamentId}/registrations`)
      .set('Authorization', `Bearer ${playerB.accessToken}`)
      .send({})
      .expect(201);
    const regBId = (regBRes.body as { registrationId: string }).registrationId;
    mailer.clear();

    // Player A's late webhook arrives -> must NOT evict Player B, must queue auto-refund
    const lateAck = await sendSignedWebhook({
      eventId: 'evt_late_a',
      eventType: 'charge.successful',
      sessionId: attemptA.provider_session_id,
      chargeId: 'ch_late_a',
      amount: '500.00',
      currency: 'UAH',
    }).expect(200);
    expect(lateAck.body).toEqual({ received: true, refundQueued: true });

    const attemptAAfter = await ctx.prisma.payment_attempt.findUniqueOrThrow({
      where: { attempt_id: attemptA.attempt_id },
    });
    expect(attemptAAfter.status).toBe(payment_attempt_status.REFUND_PENDING);

    // Player B still holds the active seat
    const regBAfter =
      await ctx.prisma.tournament_registration.findUniqueOrThrow({
        where: { tournament_registration_id: regBId },
      });
    expect(regBAfter.payment_status).toBe(payment_status.PENDING);
    expect(regBAfter.hold_expires_at!.getTime()).toBeGreaterThan(Date.now());

    // Process auto-refund worker -> marks REFUNDED and sends refund email
    await paymentsService.processAutoRefund(attemptA.attempt_id);

    const attemptARefunded = await ctx.prisma.payment_attempt.findUniqueOrThrow(
      {
        where: { attempt_id: attemptA.attempt_id },
      },
    );
    expect(attemptARefunded.status).toBe(payment_attempt_status.REFUNDED);

    const regARefunded =
      await ctx.prisma.tournament_registration.findUniqueOrThrow({
        where: { tournament_registration_id: regAId },
      });
    expect(regARefunded.payment_status).toBe(payment_status.REFUNDED);
    expect(regARefunded.hold_expires_at).toBeNull();

    expect(
      mailer.sent.filter(
        m =>
          m.type === 'payment' &&
          m.status === payment_status.REFUNDED &&
          m.registrationId === regAId,
      ),
    ).toHaveLength(1);
  });

  it('serializes concurrent late webhook and new registration on a 2-seat tournament without overbooking', async () => {
    const director = await createVerifiedUser(
      'dir-race-wh@club.local',
      user_role.DIRECTOR,
    );
    const playerSeed = await createVerifiedUser('race-wh-seed@club.local');
    const playerA = await createVerifiedUser('race-wh-a@club.local');
    const playerB = await createVerifiedUser('race-wh-b@club.local');
    const tournamentId = await createOpenPaidTournament(director, {
      maxParticipants: 2,
    });

    await request(httpServer)
      .post(`/api/tournaments/${tournamentId}/registrations`)
      .set('Authorization', `Bearer ${playerSeed.accessToken}`)
      .send({})
      .expect(201);

    const regARes = await request(httpServer)
      .post(`/api/tournaments/${tournamentId}/registrations`)
      .set('Authorization', `Bearer ${playerA.accessToken}`)
      .send({})
      .expect(201);
    const regAId = (regARes.body as { registrationId: string }).registrationId;
    const attemptA = await ctx.prisma.payment_attempt.findFirstOrThrow({
      where: { registration_id: regAId },
    });

    // Expire Player A's hold
    await ctx.prisma.tournament_registration.update({
      where: { tournament_registration_id: regAId },
      data: { hold_expires_at: new Date(Date.now() - 30_000) },
    });

    // Fire Player B registration and Player A late webhook simultaneously
    const [regBRes, webhookRes] = await Promise.all([
      request(httpServer)
        .post(`/api/tournaments/${tournamentId}/registrations`)
        .set('Authorization', `Bearer ${playerB.accessToken}`)
        .send({}),
      sendSignedWebhook({
        eventId: 'evt_race_late_a',
        eventType: 'charge.successful',
        sessionId: attemptA.provider_session_id,
        chargeId: 'ch_race_late_a',
        amount: '500.00',
        currency: 'UAH',
      }),
    ]);

    expect(webhookRes.status).toBe(200);
    const webhookBody = webhookRes.body as {
      processed?: boolean;
      refundQueued?: boolean;
    };

    if (regBRes.status === 201) {
      // Player B won the lock -> Player A must be queued for refund
      expect(webhookBody.refundQueued).toBe(true);
    } else {
      // Player A won the lock -> Player B must be rejected with 409
      expect(regBRes.status).toBe(409);
      expect(webhookBody.processed).toBe(true);
    }

    // Active seats must NEVER exceed max_participants (2)
    const activeRows = await ctx.prisma.$queryRaw<Array<{ cnt: number }>>`
      SELECT COUNT(*)::int AS cnt
      FROM tournament_registration
      WHERE tournament_id = ${tournamentId}::uuid
        AND (
          payment_status IN ('PAID', 'WAIVED')
          OR (payment_status = 'PENDING' AND hold_expires_at > NOW())
        )
    `;
    expect(activeRows[0]?.cnt).toBe(2);
  });
});
