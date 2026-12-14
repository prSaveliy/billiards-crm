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
import { authConfig } from '../config';
import { TokenCleanupRepository } from './token-cleanup.repository';

export const TOKEN_CLEANUP_QUEUE = 'token-cleanup';
export const TOKEN_CLEANUP_BATCH_SIZE = 1_000;
const RETENTION_GRACE_MS = 24 * 60 * 60 * 1000;

export interface TokenPurgeSummary {
  deletedRefreshTokens: number;
  deletedRefreshSessions: number;
  deletedAuthTokens: number;
}

@Injectable()
export class TokenCleanupService implements OnModuleInit {
  private readonly logger = new Logger(TokenCleanupService.name);
  private readonly enabled: boolean;

  constructor(
    private readonly repository: TokenCleanupRepository,
    @Inject(authConfig.KEY)
    auth: ConfigType<typeof authConfig>,
    @Optional()
    @InjectQueue(TOKEN_CLEANUP_QUEUE)
    private readonly cleanupQueue?: Queue,
  ) {
    this.enabled = auth.tokenCleanupEnabled;
  }

  async onModuleInit(): Promise<void> {
    if (!this.enabled || !this.cleanupQueue) {
      return;
    }

    await this.cleanupQueue.upsertJobScheduler(
      'purge-expired-tokens',
      { pattern: '0 * * * *' },
      {
        name: 'purge-expired',
        opts: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 30_000 },
          removeOnComplete: true,
          removeOnFail: { age: 24 * 3600 },
        },
      },
    );
  }

  async purgeExpired(now = new Date()): Promise<TokenPurgeSummary> {
    const cutoff = new Date(now.getTime() - RETENTION_GRACE_MS);

    const deletedRefreshTokens = await this.drainBatches(() =>
      this.repository.deleteExpiredRefreshTokensBatch(
        cutoff,
        TOKEN_CLEANUP_BATCH_SIZE,
      ),
    );
    const deletedRefreshSessions = await this.drainBatches(() =>
      this.repository.deleteEmptyRefreshSessionsBatch(TOKEN_CLEANUP_BATCH_SIZE),
    );
    const deletedAuthTokens = await this.drainBatches(() =>
      this.repository.deleteExpiredAuthTokensBatch(
        cutoff,
        TOKEN_CLEANUP_BATCH_SIZE,
      ),
    );

    const summary: TokenPurgeSummary = {
      deletedRefreshTokens,
      deletedRefreshSessions,
      deletedAuthTokens,
    };

    this.logger.log({
      msg: 'Expired token cleanup completed',
      ...summary,
    });

    return summary;
  }

  private async drainBatches(
    deleteBatch: () => Promise<number>,
  ): Promise<number> {
    let total = 0;
    while (true) {
      const deleted = await deleteBatch();
      total += deleted;
      if (deleted < TOKEN_CLEANUP_BATCH_SIZE) {
        return total;
      }
    }
  }
}
