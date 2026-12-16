import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import {
  EMAIL_QUEUE,
  EmailJobData,
  EmailJobName,
  PaymentConfirmationJobData,
  ResetPasswordJobData,
  SessionExpiredJobData,
  TournamentRegistrationJobData,
  VerifyEmailJobData,
} from './email-job.types';
import { MailerService } from './mailer.service';

@Processor(EMAIL_QUEUE, { concurrency: 5 })
export class EmailProcessor extends WorkerHost {
  private readonly logger = new Logger(EmailProcessor.name);

  constructor(private readonly mailerService: MailerService) {
    super();
  }

  async process(job: Job<EmailJobData, void, EmailJobName>): Promise<void> {
    switch (job.name) {
      case 'verify-email': {
        const data = job.data as VerifyEmailJobData;
        await this.mailerService.sendVerificationEmail(data.to, data.token);
        return;
      }
      case 'reset-password': {
        const data = job.data as ResetPasswordJobData;
        await this.mailerService.sendPasswordResetEmail(data.to, data.token);
        return;
      }
      case 'tournament-registration': {
        const data = job.data as TournamentRegistrationJobData;
        await this.mailerService.sendTournamentRegistrationEmail(
          data.to,
          data.tournamentName,
        );
        return;
      }
      case 'payment-confirmation': {
        const data = job.data as PaymentConfirmationJobData;
        await this.mailerService.sendPaymentConfirmationEmail(
          data.to,
          data.tournamentName,
          data.status,
        );
        return;
      }
      case 'session-expired': {
        const data = job.data as SessionExpiredJobData;
        await this.mailerService.sendSessionExpiredEmail(
          data.to,
          data.tournamentName,
        );
        return;
      }
      default: {
        const exhaustive: never = job.name;
        this.logger.warn({
          msg: 'Unknown email job name received',
          jobId: job.id,
          name: exhaustive,
        });
      }
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<EmailJobData, void, EmailJobName> | undefined, err: Error) {
    this.logger.error({
      msg: 'Email job failed',
      jobId: job?.id,
      name: job?.name,
      attemptsMade: job?.attemptsMade,
      error: err.message,
    });
  }
}
