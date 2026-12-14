import { Injectable } from '@nestjs/common';
import { auth_token_type, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type UserWithPlayer = Prisma.usersGetPayload<{
  include: { player: true };
}>;

@Injectable()
export class AuthRepository {
  constructor(private readonly prisma: PrismaService) {}

  findUserByEmail(
    email: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<UserWithPlayer | null> {
    return tx.users.findUnique({
      where: { email },
      include: { player: true },
    });
  }

  findActiveUserById(
    userId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<UserWithPlayer | null> {
    return tx.users.findFirst({
      where: { user_id: userId, deleted_at: null },
      include: { player: true },
    });
  }

  async createUserWithPlayerAndVerificationToken(
    data: {
      firstName: string;
      lastName: string;
      email: string;
      passwordHash: string;
      dateOfBirth: Date;
      verificationTokenHash: string;
      verificationExpiresAt: Date;
    },
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<UserWithPlayer> {
    const user = await tx.users.create({
      data: {
        first_name: data.firstName,
        last_name: data.lastName,
        email: data.email,
        password_hash: data.passwordHash,
        date_of_birth: data.dateOfBirth,
        player: {
          create: {},
        },
        auth_token: {
          create: {
            type: auth_token_type.EMAIL_VERIFICATION,
            token_hash: data.verificationTokenHash,
            expires_at: data.verificationExpiresAt,
          },
        },
      },
      include: { player: true },
    });

    return user;
  }

  findValidAuthToken(
    tokenHash: string,
    type: auth_token_type,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    return tx.auth_token.findFirst({
      where: {
        token_hash: tokenHash,
        type,
        used_at: null,
        expires_at: { gt: new Date() },
        users: { deleted_at: null },
      },
    });
  }

  private async consumeAuthToken(
    tokenId: string,
    now: Date,
    tx: Prisma.TransactionClient,
  ): Promise<boolean> {
    const { count } = await tx.auth_token.updateMany({
      where: {
        token_id: tokenId,
        used_at: null,
        expires_at: { gt: now },
        users: { deleted_at: null },
      },
      data: { used_at: now },
    });

    return count === 1;
  }

  async markEmailVerifiedAndTokenUsed(
    userId: string,
    tokenId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<boolean> {
    const now = new Date();
    const consumed = await this.consumeAuthToken(tokenId, now, tx);
    if (!consumed) {
      return false;
    }

    await tx.users.update({
      where: { user_id: userId },
      data: { email_verified_at: now },
    });
    return true;
  }

  async replaceUnusedAuthToken(
    userId: string,
    type: auth_token_type,
    tokenHash: string,
    expiresAt: Date,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const now = new Date();
    await tx.auth_token.updateMany({
      where: {
        user_id: userId,
        type,
        used_at: null,
      },
      data: { used_at: now },
    });
    await tx.auth_token.create({
      data: {
        user_id: userId,
        type,
        token_hash: tokenHash,
        expires_at: expiresAt,
      },
    });
  }

  createRefreshToken(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    return tx.refresh_session.create({
      data: {
        user_id: userId,
        refresh_token: {
          create: {
            token_hash: tokenHash,
            expires_at: expiresAt,
          },
        },
      },
    });
  }

  findRefreshTokenWithSession(
    tokenHash: string,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    return tx.refresh_token.findUnique({
      where: { token_hash: tokenHash },
      include: { refresh_session: true },
    });
  }

  async rotateRefreshToken(
    oldTokenId: string,
    sessionId: string,
    newTokenHash: string,
    newExpiresAt: Date,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<boolean> {
    const now = new Date();
    const { count } = await tx.refresh_token.updateMany({
      where: {
        token_id: oldTokenId,
        revoked_at: null,
        refresh_session: { revoked_at: null },
      },
      data: { revoked_at: now },
    });

    if (count !== 1) {
      return false;
    }

    await tx.refresh_token.create({
      data: {
        session_id: sessionId,
        token_hash: newTokenHash,
        expires_at: newExpiresAt,
      },
    });

    return true;
  }

  async revokeSession(
    sessionId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await tx.refresh_session.updateMany({
      where: { session_id: sessionId, revoked_at: null },
      data: { revoked_at: new Date() },
    });
  }

  async revokeSessionByTokenHash(
    tokenHash: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await tx.refresh_session.updateMany({
      where: {
        revoked_at: null,
        refresh_token: { some: { token_hash: tokenHash } },
      },
      data: { revoked_at: new Date() },
    });
  }

  async revokeAllSessionsForUser(
    userId: string,
    exceptTokenHash?: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await tx.refresh_session.updateMany({
      where: {
        user_id: userId,
        revoked_at: null,
        ...(exceptTokenHash
          ? { refresh_token: { none: { token_hash: exceptTokenHash } } }
          : {}),
      },
      data: { revoked_at: new Date() },
    });
  }

  async revokeAllSessionsAndBumpTokenVersion(
    userId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await tx.users.update({
      where: { user_id: userId },
      data: { token_version: { increment: 1 } },
    });
    await this.revokeAllSessionsForUser(userId, undefined, tx);
  }

  async resetPasswordAndClearSessions(
    userId: string,
    tokenId: string,
    newPasswordHash: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<boolean> {
    const now = new Date();
    const consumed = await this.consumeAuthToken(tokenId, now, tx);
    if (!consumed) {
      return false;
    }

    await tx.users.update({
      where: { user_id: userId },
      data: {
        password_hash: newPasswordHash,
        token_version: { increment: 1 },
      },
    });
    await this.revokeAllSessionsForUser(userId, undefined, tx);
    return true;
  }

  async updatePasswordAndClearOtherSessions(
    userId: string,
    newPasswordHash: string,
    keepTokenHash?: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await tx.users.update({
      where: { user_id: userId },
      data: {
        password_hash: newPasswordHash,
        token_version: { increment: 1 },
      },
    });
    await this.revokeAllSessionsForUser(userId, keepTokenHash, tx);
  }
}
