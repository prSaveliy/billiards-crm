import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import * as bcrypt from 'bcrypt';
import { Pool } from 'pg';
import {
  discipline,
  format,
  match_stage,
  match_status,
  participant_side,
  payment_status,
  PrismaClient,
  sports_title,
  table_status,
  table_type,
  tournament_status,
  user_role,
} from '../generated/prisma/client';

const DEMO_PASSWORD = 'DemoPassword123!';

const IDS = {
  clubKyiv: '01950000-0000-7000-8000-000000000001',
  clubLviv: '01950000-0000-7000-8000-000000000002',
  tournamentPool: '01950000-0000-7000-8000-000000000101',
  tournamentSnooker: '01950000-0000-7000-8000-000000000102',
  tournamentOpen: '01950000-0000-7000-8000-000000000103',
  match1: '01950000-0000-7000-8000-000000000201',
  match2: '01950000-0000-7000-8000-000000000202',
  match3: '01950000-0000-7000-8000-000000000203',
  match4: '01950000-0000-7000-8000-000000000204',
};

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required to run prisma/seed.ts');
  }

  const pool = new Pool({ connectionString });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  try {
    const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
    const verifiedAt = new Date();

    const upsertUserWithPlayer = async (params: {
      email: string;
      firstName: string;
      lastName: string;
      dob: string;
      role: user_role;
      rating?: number;
      title?: sports_title;
    }) => {
      const user = await prisma.users.upsert({
        where: { email: params.email },
        update: {
          first_name: params.firstName,
          last_name: params.lastName,
          role: params.role,
          email_verified_at: verifiedAt,
        },
        create: {
          email: params.email,
          first_name: params.firstName,
          last_name: params.lastName,
          password_hash: passwordHash,
          date_of_birth: new Date(params.dob),
          role: params.role,
          email_verified_at: verifiedAt,
        },
      });

      const player = await prisma.player.upsert({
        where: { person_id: user.user_id },
        update: {
          rating: params.rating ?? 1500,
          sports_title: params.title ?? sports_title.NONE,
        },
        create: {
          person_id: user.user_id,
          rating: params.rating ?? 1500,
          sports_title: params.title ?? sports_title.NONE,
        },
      });

      return { user, player };
    };

    await upsertUserWithPlayer({
      email: 'admin@billiard-crm.local',
      firstName: 'System',
      lastName: 'Admin',
      dob: '1988-01-15',
      role: user_role.ADMIN,
      rating: 1600,
    });

    const director = await upsertUserWithPlayer({
      email: 'director@billiard-crm.local',
      firstName: 'Oleg',
      lastName: 'Kovalenko',
      dob: '1985-04-20',
      role: user_role.DIRECTOR,
      rating: 1650,
      title: sports_title.CANDIDATE_MASTER_OF_SPORTS,
    });

    const p1 = await upsertUserWithPlayer({
      email: 'alice@billiard-crm.local',
      firstName: 'Alice',
      lastName: 'Shevchenko',
      dob: '1993-03-10',
      role: user_role.PLAYER,
      rating: 1780,
      title: sports_title.MASTER_OF_SPORTS,
    });

    const p2 = await upsertUserWithPlayer({
      email: 'bohdan@billiard-crm.local',
      firstName: 'Bohdan',
      lastName: 'Melnyk',
      dob: '1991-07-22',
      role: user_role.PLAYER,
      rating: 1690,
      title: sports_title.CANDIDATE_MASTER_OF_SPORTS,
    });

    const p3 = await upsertUserWithPlayer({
      email: 'daria@billiard-crm.local',
      firstName: 'Daria',
      lastName: 'Bondar',
      dob: '1996-11-05',
      role: user_role.PLAYER,
      rating: 1610,
      title: sports_title.FIRST_CATEGORY,
    });

    const p4 = await upsertUserWithPlayer({
      email: 'taras@billiard-crm.local',
      firstName: 'Taras',
      lastName: 'Tkachenko',
      dob: '1998-02-14',
      role: user_role.PLAYER,
      rating: 1520,
      title: sports_title.SECOND_CATEGORY,
    });

    // Clubs & Tables
    const clubKyiv = await prisma.club.upsert({
      where: { club_id: IDS.clubKyiv },
      update: { club_name: 'Kyiv Grand Cue', city: 'Kyiv' },
      create: {
        club_id: IDS.clubKyiv,
        club_name: 'Kyiv Grand Cue',
        city: 'Kyiv',
        address: '10 Khreshchatyk St',
      },
    });

    const clubLviv = await prisma.club.upsert({
      where: { club_id: IDS.clubLviv },
      update: { club_name: 'Lviv Snooker Hall', city: 'Lviv' },
      create: {
        club_id: IDS.clubLviv,
        club_name: 'Lviv Snooker Hall',
        city: 'Lviv',
        address: '5 Rynok Sq',
      },
    });

    for (const [clubId, type] of [
      [clubKyiv.club_id, table_type.POOL_9FT],
      [clubLviv.club_id, table_type.SNOOKER_12FT],
    ] as const) {
      for (let num = 1; num <= 4; num++) {
        await prisma.billiard_table.upsert({
          where: {
            club_id_table_number: { club_id: clubId, table_number: num },
          },
          update: { table_type: type, table_status: table_status.AVAILABLE },
          create: {
            club_id: clubId,
            table_number: num,
            table_type: type,
            table_status: table_status.AVAILABLE,
          },
        });
      }
    }

    // Team
    const team = await prisma.team.upsert({
      where: { team_name: 'Kyiv Sharks' },
      update: { captain_id: p1.player.player_id },
      create: {
        team_name: 'Kyiv Sharks',
        captain_id: p1.player.player_id,
      },
    });

    for (const playerId of [p1.player.player_id, p2.player.player_id]) {
      await prisma.team_member.upsert({
        where: {
          team_id_player_id: { team_id: team.team_id, player_id: playerId },
        },
        update: {},
        create: { team_id: team.team_id, player_id: playerId },
      });
    }

    // Sponsors
    const sponsorPredator = await prisma.sponsor.upsert({
      where: { sponsor_name: 'Predator Cues' },
      update: {},
      create: {
        sponsor_name: 'Predator Cues',
        website_url: 'https://predatorcues.example',
        contact_email: 'partners@predatorcues.example',
      },
    });

    const sponsorAramith = await prisma.sponsor.upsert({
      where: { sponsor_name: 'Aramith Balls' },
      update: {},
      create: {
        sponsor_name: 'Aramith Balls',
        website_url: 'https://aramith.example',
        contact_email: 'events@aramith.example',
      },
    });

    // Dates spanning last month, current month, and upcoming month
    const now = new Date();
    const prevMonthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 12, 10, 0, 0),
    );
    const prevMonthEnd = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 12, 16, 0, 0),
    );
    const currMonthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 4, 10, 0, 0),
    );
    const currMonthEnd = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 4, 16, 0, 0),
    );
    const futureDeadline = new Date(now.getTime() + 14 * 24 * 3_600_000);
    const futureStart = new Date(now.getTime() + 21 * 24 * 3_600_000);

    const tPool = await prisma.tournament.upsert({
      where: { tournament_id: IDS.tournamentPool },
      update: {},
      create: {
        tournament_id: IDS.tournamentPool,
        club_id: clubKyiv.club_id,
        director_id: director.user.user_id,
        tournament_name: 'Kyiv Autumn 9-Ball Open',
        max_participants: 16,
        entry_fee: 500,
        prize_pool: 4000,
        discipline: discipline.POOL_9_BALL,
        format: format.SINGLE_ELIMINATION,
        tournament_status: tournament_status.FINISHED,
        registration_deadline: prevMonthStart,
        start_date: prevMonthStart,
        end_date: prevMonthEnd,
      },
    });

    const tSnooker = await prisma.tournament.upsert({
      where: { tournament_id: IDS.tournamentSnooker },
      update: {},
      create: {
        tournament_id: IDS.tournamentSnooker,
        club_id: clubLviv.club_id,
        director_id: director.user.user_id,
        tournament_name: 'Lviv Winter Snooker Masters',
        max_participants: 16,
        entry_fee: 600,
        prize_pool: 3000,
        discipline: discipline.SNOOKER,
        format: format.SINGLE_ELIMINATION,
        tournament_status: tournament_status.FINISHED,
        registration_deadline: currMonthStart,
        start_date: currMonthStart,
        end_date: currMonthEnd,
      },
    });

    await prisma.tournament.upsert({
      where: { tournament_id: IDS.tournamentOpen },
      update: {},
      create: {
        tournament_id: IDS.tournamentOpen,
        club_id: clubKyiv.club_id,
        director_id: director.user.user_id,
        tournament_name: 'Kyiv Grand Pyramid Cup',
        max_participants: 32,
        entry_fee: 500,
        prize_pool: 10000,
        discipline: discipline.FREE_PYRAMID,
        format: format.DOUBLE_ELIMINATION,
        tournament_status: tournament_status.REGISTRATION_OPEN,
        registration_deadline: futureDeadline,
        start_date: futureStart,
      },
    });

    // Tournament sponsors
    await prisma.tournament_sponsor.upsert({
      where: {
        tournament_id_sponsor_id: {
          tournament_id: tPool.tournament_id,
          sponsor_id: sponsorPredator.sponsor_id,
        },
      },
      update: {},
      create: {
        tournament_id: tPool.tournament_id,
        sponsor_id: sponsorPredator.sponsor_id,
        contribution_amount: 3500,
      },
    });

    await prisma.tournament_sponsor.upsert({
      where: {
        tournament_id_sponsor_id: {
          tournament_id: tSnooker.tournament_id,
          sponsor_id: sponsorAramith.sponsor_id,
        },
      },
      update: {},
      create: {
        tournament_id: tSnooker.tournament_id,
        sponsor_id: sponsorAramith.sponsor_id,
        contribution_amount: 2000,
      },
    });

    // Registrations
    const allPlayers = [p1, p2, p3, p4];
    for (const tournamentId of [tPool.tournament_id, tSnooker.tournament_id]) {
      for (const entry of allPlayers) {
        await prisma.tournament_registration.upsert({
          where: {
            tournament_id_player_id: {
              tournament_id: tournamentId,
              player_id: entry.player.player_id,
            },
          },
          update: { payment_status: payment_status.PAID },
          create: {
            tournament_id: tournamentId,
            player_id: entry.player.player_id,
            payment_status: payment_status.PAID,
          },
        });
      }
    }

    // Completed matches (idempotent via fixed match_id)
    const upsertCompletedMatch = async (params: {
      matchId: string;
      tournamentId: string;
      stage: match_stage;
      startedAt: Date;
      finishedAt: Date;
      winnerId: string;
      loserId: string;
      winnerFrames: number;
      loserFrames: number;
    }) => {
      const existing = await prisma.match.findUnique({
        where: { match_id: params.matchId },
      });
      if (existing) {
        return;
      }

      await prisma.match.create({
        data: {
          match_id: params.matchId,
          tournament_id: params.tournamentId,
          stage: params.stage,
          race_to_frames: params.winnerFrames,
          match_status: match_status.COMPLETED,
          started_at: params.startedAt,
          finished_at: params.finishedAt,
          match_participant: {
            create: [
              {
                player_id: params.winnerId,
                side: participant_side.SIDE_1,
                frames_won: params.winnerFrames,
                is_winner: true,
              },
              {
                player_id: params.loserId,
                side: participant_side.SIDE_2,
                frames_won: params.loserFrames,
                is_winner: false,
              },
            ],
          },
        },
      });
    };

    await upsertCompletedMatch({
      matchId: IDS.match1,
      tournamentId: tPool.tournament_id,
      stage: match_stage.SEMIFINAL,
      startedAt: prevMonthStart,
      finishedAt: new Date(prevMonthStart.getTime() + 90 * 60_000),
      winnerId: p1.player.player_id,
      loserId: p3.player.player_id,
      winnerFrames: 5,
      loserFrames: 2,
    });

    await upsertCompletedMatch({
      matchId: IDS.match2,
      tournamentId: tPool.tournament_id,
      stage: match_stage.FINAL,
      startedAt: new Date(prevMonthStart.getTime() + 120 * 60_000),
      finishedAt: prevMonthEnd,
      winnerId: p1.player.player_id,
      loserId: p2.player.player_id,
      winnerFrames: 5,
      loserFrames: 4,
    });

    await upsertCompletedMatch({
      matchId: IDS.match3,
      tournamentId: tSnooker.tournament_id,
      stage: match_stage.SEMIFINAL,
      startedAt: currMonthStart,
      finishedAt: new Date(currMonthStart.getTime() + 90 * 60_000),
      winnerId: p2.player.player_id,
      loserId: p4.player.player_id,
      winnerFrames: 4,
      loserFrames: 1,
    });

    await upsertCompletedMatch({
      matchId: IDS.match4,
      tournamentId: tSnooker.tournament_id,
      stage: match_stage.FINAL,
      startedAt: new Date(currMonthStart.getTime() + 120 * 60_000),
      finishedAt: currMonthEnd,
      winnerId: p2.player.player_id,
      loserId: p1.player.player_id,
      winnerFrames: 4,
      loserFrames: 3,
    });

    console.log(
      'Demo seed completed idempotently (default password: DemoPassword123!).',
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

void main();
