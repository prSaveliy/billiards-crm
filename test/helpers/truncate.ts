import { PrismaService } from '../../src/prisma/prisma.service';

export async function truncateAllTables(prisma: PrismaService): Promise<void> {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Refusing to truncate database: NODE_ENV is not "test"');
  }

  await prisma.$executeRaw`
    TRUNCATE TABLE
      "match_participant",
      "match",
      "tournament_registration",
      "tournament_sponsor",
      "tournament",
      "billiard_table",
      "club",
      "sponsor",
      "team_member",
      "team",
      "player",
      "refresh_token",
      "refresh_session",
      "auth_token",
      "users"
    RESTART IDENTITY CASCADE;
  `;
}
