import {
  BadRequestException,
  ForbiddenException,
  GoneException,
} from '@nestjs/common';
import {
  payment_attempt_status,
  payment_status,
  Prisma,
  tournament_status,
  user_role,
} from '../../generated/prisma/client';
import { EmailQueueService } from '../mailer/email-queue.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentGatewayPort } from './gateway/payment-gateway.port';
import { PaymentsRepository } from './payments.repository';
import { PaymentsService } from './payments.service';
import { PaymentQueueService } from './queues/payment-queue.service';

describe('PaymentsService', () => {
  const makeMocks = () => {
    const gateway: jest.Mocked<PaymentGatewayPort> = {
      providerName: 'stub',
      minSessionTtlMs: 15 * 60_000,
      createCheckoutSession: jest.fn(),
      expireCheckoutSession: jest.fn(),
      refundCharge: jest.fn(),
      getSessionStatus: jest.fn(),
      verifyAndParseWebhook: jest.fn(),
    };

    const repo = {
      lockTournamentForUpdate: jest.fn(),
      countActiveRegistrations: jest.fn(),
      countOtherActiveRegistrations: jest.fn(),
      insertWebhookEventIfNew: jest.fn(),
      findAttemptByProviderSessionId: jest.fn(),
      findAttemptById: jest.fn(),
      findRegistrationForPayment: jest.fn(),
      findRegistrationById: jest.fn(),
      findAttemptsForGeneration: jest.fn(),
      countAllAttemptsForRegistration: jest.fn(),
      findOpenAttemptsForRegistration: jest.fn(),
      createPaymentAttempt: jest.fn(),
      markAttemptStatus: jest.fn(),
      markOpenAttemptsExpired: jest.fn(),
      markRegistrationPaid: jest.fn(),
      markRegistrationRefundedIfUnpaid: jest.fn(),
      expireRegistrationHold: jest.fn(),
      findStuckOpenAttempts: jest.fn(),
      findStuckRefundPendingAttempts: jest.fn(),
    };

    const paymentQueue = {
      scheduleHoldExpiry: jest.fn().mockResolvedValue(undefined),
      enqueueAutoRefund: jest.fn().mockResolvedValue(undefined),
    };

    const emailQueue = {
      enqueuePaymentConfirmationEmail: jest.fn().mockResolvedValue(undefined),
      enqueueSessionExpiredEmail: jest.fn().mockResolvedValue(undefined),
    };

    const prisma = {
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({}),
      ),
    };

    const service = new PaymentsService(
      gateway,
      {
        provider: 'stub',
        apiKey: '',
        webhookSecret: 'secret-32-chars-minimum-placeholder',
        holdTtlMinutes: 15,
        currency: 'UAH',
        reconcileEnabled: false,
      },
      {
        nodeEnv: 'test',
        port: 3000,
        appUrl: 'http://localhost:3000',
        frontendUrl: 'http://localhost:5173',
        corsOrigins: ['http://localhost:5173'],
      },
      repo as unknown as PaymentsRepository,
      paymentQueue as unknown as PaymentQueueService,
      emailQueue as unknown as EmailQueueService,
      prisma as unknown as PrismaService,
    );

    return { service, gateway, repo, paymentQueue, emailQueue, prisma };
  };

  it('reuses an existing OPEN attempt without calling the gateway again', async () => {
    const { service, gateway, repo } = makeMocks();
    const holdExpiresAt = new Date(Date.now() + 17 * 60_000);

    repo.findAttemptsForGeneration.mockResolvedValue([
      {
        attempt_id: 'att-1',
        attempt_number: 1,
        status: payment_attempt_status.OPEN,
        checkout_url: 'http://localhost:5173/stub-checkout/cs_1',
        expires_at: new Date(Date.now() + 15 * 60_000),
      },
    ]);

    const result = await service.initiateCheckoutForRegistration({
      registrationId: 'reg-1',
      tournamentId: 't-1',
      tournamentName: 'Kyiv Open',
      entryFee: '500.00',
      holdGeneration: 1,
      holdExpiresAt,
      registrationDeadline: new Date(Date.now() + 3_600_000),
      customerEmail: 'p@club.local',
    });

    expect(result.reused).toBe(true);
    expect(result.checkoutUrl).toBe('http://localhost:5173/stub-checkout/cs_1');
    expect(gateway.createCheckoutSession.mock.calls).toHaveLength(0);
  });

  it('rejects retryPayment with 410 Gone when hold window has expired', async () => {
    const { service, repo } = makeMocks();

    repo.findRegistrationForPayment.mockResolvedValue({
      tournament_registration_id: 'reg-1',
      tournament_id: 't-1',
      player_id: 'p-1',
      team_id: null,
      payment_status: payment_status.PENDING,
      hold_expires_at: new Date(Date.now() + 60_000), // < 2 min buffer
      hold_generation: 1,
      tournament: {
        tournament_id: 't-1',
        tournament_name: 'Kyiv Open',
        tournament_status: tournament_status.REGISTRATION_OPEN,
        entry_fee: new Prisma.Decimal('500.00'),
        registration_deadline: new Date(Date.now() + 3_600_000),
      },
      player: { player_id: 'p-1', users: { email: 'p@club.local' } },
      team: null,
    });

    await expect(
      service.retryPayment(
        {
          userId: 'u-1',
          email: 'p@club.local',
          role: user_role.PLAYER,
          playerId: 'p-1',
        },
        't-1',
        'reg-1',
      ),
    ).rejects.toThrow(GoneException);
  });

  it('rejects retryPayment with 403 when another player attempts to retry', async () => {
    const { service, repo } = makeMocks();

    repo.findRegistrationForPayment.mockResolvedValue({
      tournament_registration_id: 'reg-1',
      tournament_id: 't-1',
      player_id: 'p-owner',
      team_id: null,
      payment_status: payment_status.PENDING,
      hold_expires_at: new Date(Date.now() + 15 * 60_000),
      hold_generation: 1,
      tournament: {
        tournament_id: 't-1',
        tournament_name: 'Kyiv Open',
        tournament_status: tournament_status.REGISTRATION_OPEN,
        entry_fee: new Prisma.Decimal('500.00'),
        registration_deadline: new Date(Date.now() + 3_600_000),
      },
      player: { player_id: 'p-owner', users: { email: 'p@club.local' } },
      team: null,
    });

    await expect(
      service.retryPayment(
        {
          userId: 'u-other',
          email: 'other@club.local',
          role: user_role.PLAYER,
          playerId: 'p-other',
        },
        't-1',
        'reg-1',
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects webhook when amount mismatches stored payment_attempt', async () => {
    const { service, gateway, repo } = makeMocks();

    gateway.verifyAndParseWebhook.mockReturnValue({
      provider: 'stub',
      providerEventId: 'evt_1',
      eventType: 'charge.successful',
      providerSessionId: 'cs_1',
      providerChargeId: 'ch_1',
      amount: '1.00',
      currency: 'UAH',
    });

    repo.findAttemptByProviderSessionId.mockResolvedValue({
      attempt_id: 'att-1',
      registration_id: 'reg-1',
      amount: new Prisma.Decimal('500.00'),
      currency: 'UAH',
      tournament_registration: {
        tournament_id: 't-1',
        tournament: { tournament_name: 'Kyiv Open' },
      },
    });

    await expect(service.handleWebhook(Buffer.from('{}'), {})).rejects.toThrow(
      BadRequestException,
    );
  });

  it('routes late charge.successful to REFUND_PENDING when another active hold fills capacity', async () => {
    const { service, gateway, repo, paymentQueue, emailQueue } = makeMocks();
    const dbNow = new Date();

    gateway.verifyAndParseWebhook.mockReturnValue({
      provider: 'stub',
      providerEventId: 'evt_late',
      eventType: 'charge.successful',
      providerSessionId: 'cs_late',
      providerChargeId: 'ch_late',
      amount: '500.00',
      currency: 'UAH',
    });

    repo.findAttemptByProviderSessionId.mockResolvedValue({
      attempt_id: 'att-late',
      registration_id: 'reg-late',
      amount: new Prisma.Decimal('500.00'),
      currency: 'UAH',
      tournament_registration: {
        tournament_id: 't-1',
        tournament: { tournament_name: 'Kyiv Open' },
      },
    });

    repo.lockTournamentForUpdate.mockResolvedValue({
      tournament_id: 't-1',
      tournament_name: 'Kyiv Open',
      tournament_status: tournament_status.REGISTRATION_OPEN,
      max_participants: 1,
      entry_fee: new Prisma.Decimal('500.00'),
      registration_deadline: new Date(dbNow.getTime() + 3_600_000),
      director_id: 'd-1',
      db_now: dbNow,
    });
    repo.insertWebhookEventIfNew.mockResolvedValue(true);
    repo.findRegistrationById.mockResolvedValue({
      tournament_registration_id: 'reg-late',
      tournament_id: 't-1',
      payment_status: payment_status.PENDING,
      hold_expires_at: new Date(dbNow.getTime() - 60_000), // expired
      hold_generation: 1,
      player: { player_id: 'p-1', users: { email: 'p@club.local' } },
      team: null,
      tournament: { tournament_name: 'Kyiv Open' },
    });
    repo.countOtherActiveRegistrations.mockResolvedValue(1);

    const ack = await service.handleWebhook(Buffer.from('{}'), {});

    expect(ack).toEqual({ received: true, refundQueued: true });
    expect(repo.markAttemptStatus).toHaveBeenCalledWith(
      'att-late',
      payment_attempt_status.REFUND_PENDING,
      { providerChargeId: 'ch_late' },
      expect.anything(),
    );
    expect(paymentQueue.enqueueAutoRefund).toHaveBeenCalledWith(
      'att-late',
      'ch_late',
    );
    expect(emailQueue.enqueuePaymentConfirmationEmail).not.toHaveBeenCalled();
  });

  it('short-circuits duplicate webhook events with alreadyProcessed: true', async () => {
    const { service, gateway, repo, emailQueue } = makeMocks();

    gateway.verifyAndParseWebhook.mockReturnValue({
      provider: 'stub',
      providerEventId: 'evt_dup',
      eventType: 'charge.successful',
      providerSessionId: 'cs_1',
      providerChargeId: 'ch_1',
      amount: '500.00',
      currency: 'UAH',
    });

    repo.findAttemptByProviderSessionId.mockResolvedValue({
      attempt_id: 'att-1',
      registration_id: 'reg-1',
      amount: new Prisma.Decimal('500.00'),
      currency: 'UAH',
      tournament_registration: {
        tournament_id: 't-1',
        tournament: { tournament_name: 'Kyiv Open' },
      },
    });
    repo.lockTournamentForUpdate.mockResolvedValue({
      tournament_id: 't-1',
      tournament_name: 'Kyiv Open',
      tournament_status: tournament_status.REGISTRATION_OPEN,
      max_participants: 16,
      entry_fee: new Prisma.Decimal('500.00'),
      registration_deadline: new Date(Date.now() + 3_600_000),
      director_id: 'd-1',
      db_now: new Date(),
    });
    repo.insertWebhookEventIfNew.mockResolvedValue(false);

    const ack = await service.handleWebhook(Buffer.from('{}'), {});

    expect(ack).toEqual({ received: true, alreadyProcessed: true });
    expect(emailQueue.enqueuePaymentConfirmationEmail).not.toHaveBeenCalled();
  });
});
