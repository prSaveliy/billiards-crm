import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class TokenCleanupRepository {
  constructor(private readonly prisma: PrismaService) {}

  deleteExpiredRefreshTokensBatch(
    cutoff: Date,
    batchSize: number,
  ): Promise<number> {
    return this.prisma.$executeRaw(Prisma.sql`
      DELETE FROM "refresh_token"
      WHERE "token_id" IN (
        SELECT "token_id"
        FROM "refresh_token"
        WHERE "expires_at" < ${cutoff}
        LIMIT ${batchSize}
      )
    `);
  }

  deleteEmptyRefreshSessionsBatch(batchSize: number): Promise<number> {
    return this.prisma.$executeRaw(Prisma.sql`
      DELETE FROM "refresh_session"
      WHERE "session_id" IN (
        SELECT rs."session_id"
        FROM "refresh_session" rs
        WHERE NOT EXISTS (
          SELECT 1
          FROM "refresh_token" rt
          WHERE rt."session_id" = rs."session_id"
        )
        LIMIT ${batchSize}
      )
    `);
  }

  deleteExpiredAuthTokensBatch(
    cutoff: Date,
    batchSize: number,
  ): Promise<number> {
    return this.prisma.$executeRaw(Prisma.sql`
      DELETE FROM "auth_token"
      WHERE "token_id" IN (
        SELECT "token_id"
        FROM "auth_token"
        WHERE "expires_at" < ${cutoff}
        LIMIT ${batchSize}
      )
    `);
  }
}
