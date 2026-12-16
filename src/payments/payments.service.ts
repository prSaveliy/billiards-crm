import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  GoneException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import {
  payment_attempt_status,
  payment_status,
  tournament_status,
  user_role,
} from '../../generated/prisma/client';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type';
import { appConfig, paymentConfig } from '../config';
import { EmailQueueService } from '../mailer/email-queue.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  RetryPaymentResponseDto,
  WebhookAckResponseDto,
} from './dto/payment-response.dto';
import {
  PAYMENT_GATEWAY,
  PaymentGatewayError,
  type PaymentGatewayPort,
} from './gateway/payment-gateway.port';
import {
  PaymentRegistrationContextRow,
  PaymentsRepository,
} from './payments.repository';
import { PaymentQueueService } from './queues/payment-queue.service';

export const DB_HOLD_BUFFER_MS = 2 * 60 * 1000;
export const MAX_ATTEMPTS_PER_HOLD = 3;
const STUCK_OPEN_GRACE_MS = 10 * 60 * 1000;
const STUCK_REFUND_GRACE_MS = 5 * 60 * 1000;

export interface HoldDeadlines {
  gatewayExpiresAt: Date;
  holdExpiresAt: Date;
}

export interface CheckoutInitResult {
  checkoutUrl: string;
  holdExpiresAt: Date;
  attempt: number;
  reused: boolean;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly holdTtlMinutes: number;
  private readonly currency: string;
  private readonly frontendUrl: string;

  constructor(
    @Inject(PAYMENT_GATEWAY)
    private readonly gateway: PaymentGatewayPort,
    @Inject(paymentConfig.KEY)
    payment: ConfigType<typeof paymentConfig>,
    @Inject(appConfig.KEY)
    app: ConfigType<typeof appConfig>,
    private readonly paymentsRepository: PaymentsRepository,
    private readonly paymentQueueService: PaymentQueueService,
    private readonly emailQueueService: EmailQueueService,
    private readonly prisma: PrismaService,
  ) {
    this.holdTtlMinutes = payment.holdTtlMinutes;
    this.currency = payment.currency;
    this.frontendUrl = app.frontendUrl.replace(/\/+$/, '');
  }

  computeHoldDeadlines(dbNow: Date, registrationDeadline: Date): HoldDeadlines {
    const gatewayHoldTtlMs = Math.max(
      this.holdTtlMinutes * 60_000,
      this.gateway.minSessionTtlMs,
    );
    const dbHoldTtlMs = gatewayHoldTtlMs + DB_HOLD_BUFFER_MS;

    const gatewayExpiresAt = new Date(
      Math.min(
        dbNow.getTime() + gatewayHoldTtlMs,
        registrationDeadline.getTime(),
      ),
    );
    const holdExpiresAt = new Date(
      Math.min(dbNow.getTime() + dbHoldTtlMs, registrationDeadline.getTime()),
    );

    return { gatewayExpiresAt, holdExpiresAt };
  }

  async initiateCheckoutForRegistration(params: {
    registrationId: string;
    tournamentId: string;
    tournamentName: string;
    entryFee: string;
    holdGeneration: number;
    holdExpiresAt: Date;
    registrationDeadline: Date;
    customerEmail: string;
  }): Promise<CheckoutInitResult> {
    const attempts = await this.paymentsRepository.findAttemptsForGeneration(
      params.registrationId,
      params.holdGeneration,
    );

    const openAttempt = attempts.find(
      a =>
        a.status === payment_attempt_status.OPEN &&
        a.expires_at.getTime() > Date.now(),
    );
    if (openAttempt) {
      return {
        checkoutUrl: openAttempt.checkout_url,
        holdExpiresAt: params.holdExpiresAt,
        attempt: openAttempt.attempt_number,
        reused: true,
      };
    }

    if (attempts.length >= MAX_ATTEMPTS_PER_HOLD) {
      throw new BadRequestException({
        code: 'MAX_RETRY_ATTEMPTS_EXCEEDED',
        message: 'Maximum payment retry attempts exceeded for this hold window',
      });
    }

    const nextAttemptNumber = attempts.length + 1;
    const gatewayExpiresAt = new Date(
      Math.min(
        params.holdExpiresAt.getTime() - DB_HOLD_BUFFER_MS,
        params.registrationDeadline.getTime(),
      ),
    );
    const effectiveGatewayExpiresAt =
      gatewayExpiresAt.getTime() > Date.now()
        ? gatewayExpiresAt
        : params.holdExpiresAt;

    const idempotencyKey = `checkout:${params.registrationId}:${params.holdGeneration}:${nextAttemptNumber}`;

    const session = await this.createGatewaySessionWithRecovery({
      registrationId: params.registrationId,
      tournamentId: params.tournamentId,
      tournamentName: params.tournamentName,
      amount: params.entryFee,
      customerEmail: params.customerEmail,
      expiresAt: effectiveGatewayExpiresAt,
      idempotencyKey,
    });

    const { attempt, alreadyExisted } =
      await this.paymentsRepository.createPaymentAttempt({
        registrationId: params.registrationId,
        holdGeneration: params.holdGeneration,
        attemptNumber: nextAttemptNumber,
        provider: this.gateway.providerName,
        providerSessionId: session.providerSessionId,
        checkoutUrl: session.checkoutUrl,
        amount: params.entryFee,
        currency: this.currency,
        expiresAt: session.expiresAt,
      });

    if (!alreadyExisted) {
      await this.paymentQueueService.scheduleHoldExpiry(
        params.registrationId,
        params.holdGeneration,
        params.holdExpiresAt,
      );
    }

    return {
      checkoutUrl: attempt.checkout_url,
      holdExpiresAt: params.holdExpiresAt,
      attempt: attempt.attempt_number,
      reused: alreadyExisted,
    };
  }

  async retryPayment(
    actor: AuthenticatedUser,
    tournamentId: string,
    registrationId: string,
  ): Promise<RetryPaymentResponseDto> {
    const registration =
      await this.paymentsRepository.findRegistrationForPayment(
        tournamentId,
        registrationId,
      );
    if (!registration) {
      throw new NotFoundException('Registration not found');
    }

    this.assertCanManageRegistrationPayment(actor, registration);

    if (registration.payment_status !== payment_status.PENDING) {
      throw new BadRequestException(
        'Only PENDING registrations can retry payment',
      );
    }

    const now = Date.now();
    const holdExpiresAt = registration.hold_expires_at;
    const retryCutoffMs = holdExpiresAt
      ? Math.min(
          holdExpiresAt.getTime() - DB_HOLD_BUFFER_MS,
          registration.tournament.registration_deadline.getTime(),
        )
      : 0;

    if (!holdExpiresAt || now >= retryCutoffMs) {
      throw new GoneException({
        code: 'SESSION_EXPIRED',
        message:
          'Payment hold window has expired; please start a new registration',
      });
    }

    const attempts = await this.paymentsRepository.findAttemptsForGeneration(
      registrationId,
      registration.hold_generation,
    );

    if (attempts.length >= MAX_ATTEMPTS_PER_HOLD) {
      throw new BadRequestException({
        code: 'MAX_RETRY_ATTEMPTS_EXCEEDED',
        message: 'Maximum payment retry attempts exceeded for this hold window',
      });
    }

    // Expire any prior OPEN sessions outside DB transaction so two sessions are never simultaneously payable
    for (const openAttempt of attempts.filter(
      a => a.status === payment_attempt_status.OPEN,
    )) {
      await this.bestEffortExpireGatewaySession(
        openAttempt.attempt_id,
        openAttempt.provider_session_id,
      );
    }

    const nextAttemptNumber = attempts.length + 1;
    const customerEmail = this.extractRecipientEmail(registration) ?? '';
    const amount = registration.tournament.entry_fee.toFixed(2);
    const idempotencyKey = `checkout:${registrationId}:${registration.hold_generation}:${nextAttemptNumber}`;

    const session = await this.createGatewaySessionWithRecovery({
      registrationId,
      tournamentId,
      tournamentName: registration.tournament.tournament_name,
      amount,
      customerEmail,
      expiresAt: new Date(retryCutoffMs),
      idempotencyKey,
      expireHoldOnFailure: false,
    });

    const { attempt } = await this.paymentsRepository.createPaymentAttempt({
      registrationId,
      holdGeneration: registration.hold_generation,
      attemptNumber: nextAttemptNumber,
      provider: this.gateway.providerName,
      providerSessionId: session.providerSessionId,
      checkoutUrl: session.checkoutUrl,
      amount,
      currency: this.currency,
      expiresAt: session.expiresAt,
    });

    return {
      registrationId,
      checkoutUrl: attempt.checkout_url,
      holdExpiresAt,
      attempt: attempt.attempt_number,
    };
  }

  async hasPaymentAttempts(registrationId: string): Promise<boolean> {
    const count =
      await this.paymentsRepository.countAllAttemptsForRegistration(
        registrationId,
      );
    return count > 0;
  }

  async cancelHoldPreservingAudit(registrationId: string): Promise<void> {
    const openAttempts =
      await this.paymentsRepository.findOpenAttemptsForRegistration(
        registrationId,
      );

    for (const attempt of openAttempts) {
      await this.bestEffortExpireGatewaySession(
        attempt.attempt_id,
        attempt.provider_session_id,
      );
    }

    await this.paymentsRepository.expireRegistrationHold(registrationId);
  }

  async handleWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<WebhookAckResponseDto> {
    const event = this.gateway.verifyAndParseWebhook(rawBody, headers);

    if (event.eventType === 'ignored') {
      return { received: true, processed: false };
    }

    const attempt = event.providerSessionId
      ? await this.paymentsRepository.findAttemptByProviderSessionId(
          event.providerSessionId,
        )
      : event.providerChargeId
        ? await this.paymentsRepository.findAttemptByProviderChargeId(
            event.providerChargeId,
          )
        : null;
    if (!attempt) {
      throw new NotFoundException('Payment attempt not found for session');
    }

    if (
      attempt.amount.toFixed(2) !== event.amount ||
      attempt.currency.trim().toUpperCase() !== event.currency.toUpperCase()
    ) {
      this.logger.warn({
        msg: 'Webhook amount or currency mismatch',
        attemptId: attempt.attempt_id,
        expectedAmount: attempt.amount.toFixed(2),
        receivedAmount: event.amount,
        expectedCurrency: attempt.currency.trim().toUpperCase(),
        receivedCurrency: event.currency,
      });
      throw new BadRequestException('Webhook amount or currency mismatch');
    }

    if (event.eventType === 'charge.failed') {
      return this.handleChargeFailedWebhook(attempt, event);
    }

    if (event.eventType === 'charge.refunded') {
      return this.handleChargeRefundedWebhook(attempt, event);
    }

    return this.handleChargeSuccessfulWebhook(attempt, event);
  }

  async handleHoldExpired(
    registrationId: string,
    holdGeneration: number,
  ): Promise<void> {
    const registration =
      await this.paymentsRepository.findRegistrationById(registrationId);
    if (!registration) {
      return;
    }

    if (
      registration.payment_status !== payment_status.PENDING ||
      registration.hold_generation !== holdGeneration
    ) {
      return;
    }

    if (
      registration.hold_expires_at &&
      registration.hold_expires_at.getTime() > Date.now()
    ) {
      return;
    }

    await this.paymentsRepository.markOpenAttemptsExpired(
      registrationId,
      holdGeneration,
    );

    const email = this.extractRecipientEmail(registration);
    if (email) {
      await this.emailQueueService.enqueueSessionExpiredEmail(
        email,
        registration.tournament.tournament_name,
        registrationId,
        holdGeneration,
      );
    }
  }

  async processAutoRefund(attemptId: string): Promise<void> {
    const attempt = await this.paymentsRepository.findAttemptById(attemptId);
    if (!attempt) {
      return;
    }

    if (attempt.status !== payment_attempt_status.REFUND_PENDING) {
      return;
    }

    if (!attempt.provider_charge_id) {
      this.logger.error({
        msg: 'Cannot auto-refund attempt without provider_charge_id',
        attemptId,
      });
      await this.paymentsRepository.markAttemptStatus(
        attemptId,
        payment_attempt_status.REFUND_FAILED,
        { failureReason: 'Missing provider_charge_id' },
      );
      return;
    }

    const idempotencyKey = `refund:${attempt.provider_charge_id}`;
    await this.gateway.refundCharge(attempt.provider_charge_id, idempotencyKey);

    await this.prisma.$transaction(async tx => {
      await this.paymentsRepository.markAttemptStatus(
        attemptId,
        payment_attempt_status.REFUNDED,
        undefined,
        tx,
      );
      await this.paymentsRepository.markRegistrationRefundedIfUnpaid(
        attempt.registration_id,
        tx,
      );
    });

    const email = this.extractRecipientEmail(attempt.tournament_registration);
    if (email) {
      await this.emailQueueService.enqueuePaymentConfirmationEmail(
        email,
        attempt.tournament_registration.tournament.tournament_name,
        payment_status.REFUNDED,
        attempt.registration_id,
      );
    }
  }

  async markRefundExhausted(attemptId: string, reason: string): Promise<void> {
    await this.paymentsRepository.markAttemptStatus(
      attemptId,
      payment_attempt_status.REFUND_FAILED,
      { failureReason: reason.slice(0, 255) },
    );
    this.logger.error({
      msg: 'CRITICAL: Auto-refund exhausted all retries; manual intervention required',
      attemptId,
      reason,
    });
  }

  async reconcileStuckPayments(now = new Date()): Promise<{
    requeuedRefunds: number;
    expiredOpenAttempts: number;
  }> {
    const refundCutoff = new Date(now.getTime() - STUCK_REFUND_GRACE_MS);
    const stuckRefunds =
      await this.paymentsRepository.findStuckRefundPendingAttempts(
        refundCutoff,
      );

    let requeuedRefunds = 0;
    for (const attempt of stuckRefunds) {
      if (attempt.provider_charge_id) {
        await this.paymentQueueService.enqueueAutoRefund(
          attempt.attempt_id,
          attempt.provider_charge_id,
        );
        requeuedRefunds += 1;
      }
    }

    const openCutoff = new Date(now.getTime() - STUCK_OPEN_GRACE_MS);
    const stuckOpen =
      await this.paymentsRepository.findStuckOpenAttempts(openCutoff);

    let expiredOpenAttempts = 0;
    for (const attempt of stuckOpen) {
      const status = await this.gateway.getSessionStatus(
        attempt.provider_session_id,
      );
      if (status === 'EXPIRED' || status === 'FAILED') {
        await this.paymentsRepository.markAttemptStatus(
          attempt.attempt_id,
          status === 'FAILED'
            ? payment_attempt_status.FAILED
            : payment_attempt_status.EXPIRED,
        );
        expiredOpenAttempts += 1;
      }
    }

    return { requeuedRefunds, expiredOpenAttempts };
  }

  private async handleChargeSuccessfulWebhook(
    attempt: NonNullable<
      Awaited<ReturnType<PaymentsRepository['findAttemptByProviderSessionId']>>
    >,
    event: {
      provider: string;
      providerEventId: string;
      eventType: string;
      providerChargeId?: string;
    },
  ): Promise<WebhookAckResponseDto> {
    const tournamentId = attempt.tournament_registration.tournament_id;
    const registrationId = attempt.registration_id;
    const providerChargeId =
      event.providerChargeId ?? `chg_${event.providerEventId}`;

    const outcome = await this.prisma.$transaction(async tx => {
      // Deterministic lock order: always lock tournament FIRST
      const lockedTournament =
        await this.paymentsRepository.lockTournamentForUpdate(tx, tournamentId);
      if (!lockedTournament) {
        throw new NotFoundException('Tournament not found');
      }

      const isNewEvent = await this.paymentsRepository.insertWebhookEventIfNew(
        tx,
        {
          provider: event.provider,
          providerEventId: event.providerEventId,
          eventType: event.eventType,
          registrationId,
        },
      );
      if (!isNewEvent) {
        return { kind: 'duplicate' as const };
      }

      const reg = await this.paymentsRepository.findRegistrationById(
        registrationId,
        tx,
      );
      if (!reg) {
        throw new NotFoundException('Registration not found');
      }

      const isOpen =
        lockedTournament.tournament_status ===
        tournament_status.REGISTRATION_OPEN;
      const beforeDeadline =
        lockedTournament.db_now.getTime() <=
        lockedTournament.registration_deadline.getTime();
      const isPending = reg.payment_status === payment_status.PENDING;
      const hasActiveHold =
        reg.hold_expires_at !== null &&
        reg.hold_expires_at.getTime() > lockedTournament.db_now.getTime();

      let canMarkPaid = false;
      if (isOpen && isPending && hasActiveHold) {
        // Case A: valid active hold — seat already counted
        canMarkPaid = true;
      } else if (isOpen && beforeDeadline && isPending && !hasActiveHold) {
        // Case B: late webhook after hold expired — re-check capacity respecting other active holds
        const otherActiveCount =
          await this.paymentsRepository.countOtherActiveRegistrations(
            tx,
            tournamentId,
            registrationId,
          );
        canMarkPaid = otherActiveCount < lockedTournament.max_participants;
      }

      if (canMarkPaid) {
        const updated = await this.paymentsRepository.markRegistrationPaid(
          tx,
          registrationId,
        );
        if (updated === 1) {
          await this.paymentsRepository.markAttemptStatus(
            attempt.attempt_id,
            payment_attempt_status.SUCCEEDED,
            { providerChargeId },
            tx,
          );
          return {
            kind: 'paid' as const,
            tournamentName: lockedTournament.tournament_name,
            email: this.extractRecipientEmail(reg),
          };
        }
      }

      // Case C: full, closed/past deadline, or duplicate charge on already PAID/WAIVED registration
      await this.paymentsRepository.markAttemptStatus(
        attempt.attempt_id,
        payment_attempt_status.REFUND_PENDING,
        { providerChargeId },
        tx,
      );
      if (isPending) {
        await this.paymentsRepository.expireRegistrationHold(
          registrationId,
          tx,
        );
      }

      return {
        kind: 'refund' as const,
        attemptId: attempt.attempt_id,
        providerChargeId,
      };
    });

    if (outcome.kind === 'duplicate') {
      return { received: true, alreadyProcessed: true };
    }

    if (outcome.kind === 'paid') {
      if (outcome.email) {
        await this.emailQueueService.enqueuePaymentConfirmationEmail(
          outcome.email,
          outcome.tournamentName,
          payment_status.PAID,
          registrationId,
        );
      }
      return { received: true, processed: true };
    }

    await this.paymentQueueService.enqueueAutoRefund(
      outcome.attemptId,
      outcome.providerChargeId,
    );
    return { received: true, refundQueued: true };
  }

  private async handleChargeFailedWebhook(
    attempt: NonNullable<
      Awaited<ReturnType<PaymentsRepository['findAttemptByProviderSessionId']>>
    >,
    event: {
      provider: string;
      providerEventId: string;
      eventType: string;
      failureReason?: string;
    },
  ): Promise<WebhookAckResponseDto> {
    const isNew = await this.prisma.$transaction(async tx => {
      const inserted = await this.paymentsRepository.insertWebhookEventIfNew(
        tx,
        {
          provider: event.provider,
          providerEventId: event.providerEventId,
          eventType: event.eventType,
          registrationId: attempt.registration_id,
        },
      );
      if (!inserted) {
        return false;
      }

      await this.paymentsRepository.markAttemptStatus(
        attempt.attempt_id,
        payment_attempt_status.FAILED,
        { failureReason: event.failureReason ?? 'Payment declined' },
        tx,
      );
      return true;
    });

    if (!isNew) {
      return { received: true, alreadyProcessed: true };
    }
    return { received: true, processed: false };
  }

  private async handleChargeRefundedWebhook(
    attempt: NonNullable<
      Awaited<ReturnType<PaymentsRepository['findAttemptByProviderSessionId']>>
    >,
    event: {
      provider: string;
      providerEventId: string;
      eventType: string;
    },
  ): Promise<WebhookAckResponseDto> {
    const isNew = await this.prisma.$transaction(async tx => {
      const inserted = await this.paymentsRepository.insertWebhookEventIfNew(
        tx,
        {
          provider: event.provider,
          providerEventId: event.providerEventId,
          eventType: event.eventType,
          registrationId: attempt.registration_id,
        },
      );
      if (!inserted) {
        return false;
      }

      await this.paymentsRepository.markAttemptStatus(
        attempt.attempt_id,
        payment_attempt_status.REFUNDED,
        undefined,
        tx,
      );
      await this.paymentsRepository.markRegistrationRefundedIfUnpaid(
        attempt.registration_id,
        tx,
      );
      return true;
    });

    if (!isNew) {
      return { received: true, alreadyProcessed: true };
    }

    const email = this.extractRecipientEmail(attempt.tournament_registration);
    if (email) {
      await this.emailQueueService.enqueuePaymentConfirmationEmail(
        email,
        attempt.tournament_registration.tournament.tournament_name,
        payment_status.REFUNDED,
        attempt.registration_id,
      );
    }

    return { received: true, processed: true };
  }

  private async createGatewaySessionWithRecovery(params: {
    registrationId: string;
    tournamentId: string;
    tournamentName: string;
    amount: string;
    customerEmail: string;
    expiresAt: Date;
    idempotencyKey: string;
    expireHoldOnFailure?: boolean;
  }) {
    const input = {
      registrationId: params.registrationId,
      tournamentName: params.tournamentName,
      amount: params.amount,
      currency: this.currency,
      customerEmail: params.customerEmail,
      expiresAt: params.expiresAt,
      successUrl: `${this.frontendUrl}/tournaments/${params.tournamentId}/registration/success`,
      cancelUrl: `${this.frontendUrl}/tournaments/${params.tournamentId}/registration/cancel`,
      idempotencyKey: params.idempotencyKey,
    };

    try {
      return await this.gateway.createCheckoutSession(input);
    } catch (error) {
      if (error instanceof PaymentGatewayError && error.isAmbiguousTimeout) {
        try {
          return await this.gateway.createCheckoutSession(input);
        } catch (retryError) {
          this.logger.error({
            msg: 'Ambiguous timeout creating checkout session after retry; keeping hold intact',
            registrationId: params.registrationId,
            error:
              retryError instanceof Error
                ? retryError.message
                : String(retryError),
          });
          throw new BadGatewayException(
            'Payment gateway temporarily unavailable; please retry',
          );
        }
      }

      if (params.expireHoldOnFailure !== false) {
        await this.paymentsRepository.expireRegistrationHold(
          params.registrationId,
        );
      }

      this.logger.error({
        msg: 'Payment gateway rejected checkout session creation',
        registrationId: params.registrationId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new BadGatewayException('Failed to create payment session');
    }
  }

  private async bestEffortExpireGatewaySession(
    attemptId: string,
    providerSessionId: string,
  ): Promise<void> {
    try {
      await this.gateway.expireCheckoutSession(providerSessionId);
    } catch (error) {
      this.logger.warn({
        msg: 'Best-effort gateway session expiry failed',
        attemptId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    await this.paymentsRepository.markAttemptStatus(
      attemptId,
      payment_attempt_status.EXPIRED,
    );
  }

  private assertCanManageRegistrationPayment(
    actor: AuthenticatedUser,
    registration: PaymentRegistrationContextRow,
  ): void {
    if (actor.role === user_role.ADMIN) {
      return;
    }

    const ownsIndividual =
      registration.player_id !== null &&
      actor.playerId === registration.player_id;
    const ownsTeam =
      registration.team !== null &&
      actor.playerId === registration.team.captain_id;

    if (!ownsIndividual && !ownsTeam) {
      throw new ForbiddenException(
        'Only the registered entrant or an admin can retry this payment',
      );
    }
  }

  private extractRecipientEmail(
    registration: PaymentRegistrationContextRow,
  ): string | null {
    return (
      registration.player?.users.email ??
      registration.team?.player.users.email ??
      null
    );
  }
}
