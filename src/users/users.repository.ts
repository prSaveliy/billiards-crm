import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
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
}
