import { Injectable } from '@nestjs/common';
import { Prisma, user_role } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type ActiveAuthUser = Prisma.usersGetPayload<{
  select: {
    user_id: true;
    email: true;
    role: true;
    token_version: true;
    player: {
      select: { player_id: true };
    };
  };
}>;

export const userProfileSelect = {
  user_id: true,
  first_name: true,
  last_name: true,
  email: true,
  date_of_birth: true,
  role: true,
  email_verified_at: true,
  created_at: true,
  player: {
    select: {
      player_id: true,
      rating: true,
      sports_title: true,
    },
  },
} satisfies Prisma.usersSelect;

export type ActiveUserProfile = Prisma.usersGetPayload<{
  select: typeof userProfileSelect;
}>;

@Injectable()
export class UsersRepository {
  constructor(private readonly prisma: PrismaService) {}

  findActiveAuthUser(userId: string): Promise<ActiveAuthUser | null> {
    return this.prisma.users.findFirst({
      where: {
        user_id: userId,
        deleted_at: null,
      },
      select: {
        user_id: true,
        email: true,
        role: true,
        token_version: true,
        player: {
          select: { player_id: true },
        },
      },
    });
  }

  findActiveProfileById(
    userId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<ActiveUserProfile | null> {
    const client = tx ?? this.prisma;
    return client.users.findFirst({
      where: {
        user_id: userId,
        deleted_at: null,
      },
      select: userProfileSelect,
    });
  }

  updateProfile(
    userId: string,
    data: {
      first_name?: string;
      last_name?: string;
      date_of_birth?: Date;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<ActiveUserProfile> {
    const client = tx ?? this.prisma;
    return client.users.update({
      where: { user_id: userId },
      data,
      select: userProfileSelect,
    });
  }

  updateRole(
    userId: string,
    role: user_role,
    tx?: Prisma.TransactionClient,
  ): Promise<ActiveUserProfile> {
    const client = tx ?? this.prisma;
    return client.users.update({
      where: { user_id: userId },
      data: { role },
      select: userProfileSelect,
    });
  }

  async softDeleteActiveUser(
    userId: string,
    now: Date,
    tx: Prisma.TransactionClient,
  ): Promise<boolean> {
    const result = await tx.users.updateMany({
      where: {
        user_id: userId,
        deleted_at: null,
      },
      data: {
        deleted_at: now,
        token_version: { increment: 1 },
      },
    });
    return result.count === 1;
  }

  revokeAllUserSessions(
    userId: string,
    now: Date,
    tx: Prisma.TransactionClient,
  ): Promise<Prisma.BatchPayload> {
    return tx.refresh_session.updateMany({
      where: {
        user_id: userId,
        revoked_at: null,
      },
      data: {
        revoked_at: now,
      },
    });
  }
}
