import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { EMAIL_QUEUE } from './email-job.types';
import { EmailProcessor } from './email.processor';
import { EmailQueueService } from './email-queue.service';
import { MailerService } from './mailer.service';

const isTestEnv = process.env.NODE_ENV === 'test';

@Module({
  imports: isTestEnv
    ? []
    : [
        BullModule.registerQueue({
          name: EMAIL_QUEUE,
          defaultJobOptions: {
            attempts: 5,
            backoff: { type: 'exponential', delay: 30_000 },
            removeOnComplete: true,
            removeOnFail: { age: 24 * 3600, count: 1000 },
          },
        }),
      ],
  providers: isTestEnv
    ? [MailerService, EmailQueueService]
    : [MailerService, EmailQueueService, EmailProcessor],
  exports: [MailerService, EmailQueueService],
})
export class MailerModule {}
