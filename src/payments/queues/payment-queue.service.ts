import { InjectQueue } from '@nestjs/bullmq';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { paymentConfig } from '../../config';
import {
  AUTO_REFUND_JOB,
  AutoRefundJobData,
  HOLD_EXPIRED_JOB,
  HoldExpiredJobData,
  PAYMENT_HOLDS_QUEUE,
  PAYMENT_RECONCILE_QUEUE,
  PAYMENT_REFUNDS_QUEUE,
  RECONCILE_PAYMENTS_JOB,
} from './payment-queues.constants';

export const REFUND_DEDUP_TTL_MS = 24 * 60 * 60 * 1000;
export const AUTO_REFUND_MAX_ATTEMPTS = 10;

@Injectable()
export class PaymentQueueService implements OnModuleInit {
  private readonly logger = new Logger(PaymentQueueService.name);
  private readonly reconcileEnabled: boolean;

  constructor(
    @Inject(paymentConfig.KEY)
    payment: ConfigType<typeof paymentConfig>,
    @Optional()
    @InjectQueue(PAYMENT_HOLDS_QUEUE)
    private readonly holdsQueue?: Queue<HoldExpiredJobData>,
    @Optional()
    @InjectQueue(PAYMENT_REFUNDS_QUEUE)
    private readonly refundsQueue?: Queue<AutoRefundJobData>,
    @Optional()
    @InjectQueue(PAYMENT_RECONCILE_QUEUE)
    private readonly reconcileQueue?: Queue,
  ) {
    this.reconcileEnabled = payment.reconcileEnabled;
  }

  async onModuleInit(): Promise<void> {
    if (!this.reconcileEnabled || !this.reconcileQueue) {
      return;
    }

    await this.reconcileQueue.upsertJobScheduler(
      'reconcile-stuck-payments',
      { pattern: '*/5 * * * *' },
      {
        name: RECONCILE_PAYMENTS_JOB,
        opts: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 15_000 },
          removeOnComplete: true,
          removeOnFail: { age: 24 * 3600 },
        },
      },
    );
  }

  async scheduleHoldExpiry(
    registrationId: string,
    holdGeneration: number,
    holdExpiresAt: Date,
  ): Promise<void> {
    if (!this.holdsQueue) {
      return;
    }

    const delay = Math.max(0, holdExpiresAt.getTime() - Date.now());
    const jobId = `hold-exp-${registrationId}-${holdExpiresAt.getTime()}`;

    try {
      await this.holdsQueue.add(
        HOLD_EXPIRED_JOB,
        { registrationId, holdGeneration },
        {
          jobId,
          delay,
          attempts: 3,
          backoff: { type: 'exponential', delay: 5_000 },
          removeOnComplete: true,
          removeOnFail: { age: 24 * 3600 },
        },
      );
    } catch (error) {
      this.logger.error({
        msg: 'Failed to schedule hold expiry job',
        registrationId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async enqueueAutoRefund(
    attemptId: string,
    providerChargeId: string,
  ): Promise<void> {
    if (!this.refundsQueue) {
      return;
    }

    try {
      await this.refundsQueue.add(
        AUTO_REFUND_JOB,
        { attemptId, providerChargeId },
        {
          attempts: AUTO_REFUND_MAX_ATTEMPTS,
          backoff: { type: 'exponential', delay: 10_000 },
          deduplication: {
            id: `refund:${providerChargeId}`,
            ttl: REFUND_DEDUP_TTL_MS,
          },
          removeOnComplete: true,
          removeOnFail: { age: 7 * 24 * 3600 },
        },
      );
    } catch (error) {
      this.logger.error({
        msg: 'Failed to enqueue auto-refund job; reconciliation sweeper will recover',
        attemptId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
