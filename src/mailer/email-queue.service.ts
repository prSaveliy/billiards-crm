import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, Optional } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { EMAIL_QUEUE, EmailJobData, EmailJobName } from './email-job.types';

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
  ): Promise<void> {
    await this.enqueue('tournament-registration', { to, tournamentName });
  }

  async enqueuePaymentConfirmationEmail(
    to: string,
    tournamentName: string,
    status: string,
  ): Promise<void> {
    await this.enqueue('payment-confirmation', { to, tournamentName, status });
  }

  private async enqueue(name: EmailJobName, data: EmailJobData): Promise<void> {
    if (!this.emailQueue) {
      this.logger.warn({
        msg: 'Email queue is disabled; skipping enqueue',
        jobName: name,
      });
      return;
    }

    try {
      await this.emailQueue.add(name, data);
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
