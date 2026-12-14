import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import {
  TOKEN_CLEANUP_QUEUE,
  TokenCleanupService,
} from './token-cleanup.service';

@Processor(TOKEN_CLEANUP_QUEUE, { concurrency: 1 })
export class TokenCleanupProcessor extends WorkerHost {
  private readonly logger = new Logger(TokenCleanupProcessor.name);

  constructor(private readonly tokenCleanupService: TokenCleanupService) {
    super();
  }

  async process(): Promise<void> {
    await this.tokenCleanupService.purgeExpired();
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.error({
      msg: 'Token cleanup job failed',
      jobId: job?.id,
      attemptsMade: job?.attemptsMade,
      error: err.message,
    });
  }
}
