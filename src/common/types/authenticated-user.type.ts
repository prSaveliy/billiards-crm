import type { user_role } from '../../../generated/prisma/client';

export interface AuthenticatedUser {
  userId: string;
  email: string;
  role: user_role;
  playerId: string | null;
}
