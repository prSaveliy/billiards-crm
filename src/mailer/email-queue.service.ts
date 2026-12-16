import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, Optional } from '@nestjs/common';
import type { JobsOptions, Queue } from 'bullmq';
import { EMAIL_QUEUE, EmailJobData, EmailJobName } from './email-job.types';

export const EMAIL_DEDUP_TTL_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class EmailQueueService {
  private readonly logger = new Logger(EmailQueueService.name);

  constructor(
    @Optional()
    @InjectQueue(EMAIL_QUEUE)
    private readonly emailQueue?: Queue<EmailJobData, void, EmailJobName>,
  ) {}

  async enqueueVerificationEmail(to: string, token: string): Promise<void> {
    await this.enqueue('verify-email', { to, token });
  }

  async enqueuePasswordResetEmail(to: string, token: string): Promise<void> {
    await this.enqueue('reset-password', { to, token });
  }

  async enqueueTournamentRegistrationEmail(
    to: string,
    tournamentName: string,
    registrationId?: string,
  ): Promise<void> {
    await this.enqueue(
      'tournament-registration',
      { to, tournamentName },
      registrationId
        ? {
            deduplication: {
              id: `tournament-registration:${registrationId}`,
              ttl: EMAIL_DEDUP_TTL_MS,
            },
          }
        : undefined,
    );
  }

  async enqueuePaymentConfirmationEmail(
    to: string,
    tournamentName: string,
    status: string,
    registrationId?: string,
  ): Promise<void> {
    await this.enqueue(
      'payment-confirmation',
      { to, tournamentName, status },
      registrationId
        ? {
            deduplication: {
              id: `payment-confirmation:${registrationId}:${status}`,
              ttl: EMAIL_DEDUP_TTL_MS,
            },
          }
        : undefined,
    );
  }

  async enqueueSessionExpiredEmail(
    to: string,
    tournamentName: string,
    registrationId?: string,
    holdGeneration?: number,
  ): Promise<void> {
    await this.enqueue(
      'session-expired',
      { to, tournamentName },
      registrationId
        ? {
            deduplication: {
              id: `session-expired:${registrationId}:${holdGeneration ?? 1}`,
              ttl: EMAIL_DEDUP_TTL_MS,
            },
          }
        : undefined,
    );
  }

  private async enqueue(
    name: EmailJobName,
    data: EmailJobData,
    opts?: JobsOptions,
  ): Promise<void> {
    if (!this.emailQueue) {
      this.logger.warn({
        msg: 'Email queue is disabled; skipping enqueue',
        jobName: name,
      });
      return;
    }

    try {
      if (opts) {
        await this.emailQueue.add(name, data, opts);
      } else {
        await this.emailQueue.add(name, data);
      }
    } catch (error) {
      this.logger.error(
        {
          msg: 'Failed to enqueue email job',
          jobName: name,
          error: error instanceof Error ? error.message : String(error),
        },
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}
