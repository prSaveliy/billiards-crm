import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { TokenCleanupProcessor } from './token-cleanup.processor';
import { TokenCleanupRepository } from './token-cleanup.repository';
import {
  TOKEN_CLEANUP_QUEUE,
  TokenCleanupService,
} from './token-cleanup.service';

const isTestEnv = process.env.NODE_ENV === 'test';

@Module({
  imports: isTestEnv
    ? [PrismaModule]
    : [PrismaModule, BullModule.registerQueue({ name: TOKEN_CLEANUP_QUEUE })],
  providers: isTestEnv
    ? [TokenCleanupRepository, TokenCleanupService]
    : [TokenCleanupRepository, TokenCleanupService, TokenCleanupProcessor],
  exports: [TokenCleanupService],
})
export class TokenCleanupModule {}
