import { Injectable } from '@nestjs/common';
import {
  payment_attempt_status,
  payment_status,
  Prisma,
  tournament_status,
} from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface LockedPaymentTournamentRow {
  tournament_id: string;
  tournament_name: string;
  tournament_status: tournament_status;
  max_participants: number;
  entry_fee: Prisma.Decimal;
  registration_deadline: Date;
  director_id: string;
  db_now: Date;
}

export const paymentRegistrationSelect = {
  tournament_registration_id: true,
  tournament_id: true,
  player_id: true,
  team_id: true,
  payment_status: true,
  hold_expires_at: true,
  hold_generation: true,
  tournament: {
    select: {
      tournament_id: true,
      tournament_name: true,
      tournament_status: true,
      entry_fee: true,
      registration_deadline: true,
    },
  },
  player: {
    select: {
      player_id: true,
      users: {
        select: {
          email: true,
        },
      },
    },
  },
  team: {
    select: {
      team_id: true,
      captain_id: true,
      player: {
        select: {
          users: {
            select: {
              email: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.tournament_registrationSelect;

export const paymentAttemptWithContextSelect = {
  attempt_id: true,
  registration_id: true,
  hold_generation: true,
  attempt_number: true,
  provider: true,
  provider_session_id: true,
  provider_charge_id: true,
  checkout_url: true,
  amount: true,
  currency: true,
  status: true,
  failure_reason: true,
  expires_at: true,
  created_at: true,
  updated_at: true,
  tournament_registration: {
    select: paymentRegistrationSelect,
  },
} satisfies Prisma.payment_attemptSelect;

export type PaymentRegistrationContextRow =
  Prisma.tournament_registrationGetPayload<{
    select: typeof paymentRegistrationSelect;
  }>;

export type PaymentAttemptWithContextRow = Prisma.payment_attemptGetPayload<{
  select: typeof paymentAttemptWithContextSelect;
}>;

@Injectable()
export class PaymentsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async lockTournamentForUpdate(
    tx: Prisma.TransactionClient,
    tournamentId: string,
  ): Promise<LockedPaymentTournamentRow | null> {
    const rows = await tx.$queryRaw<LockedPaymentTournamentRow[]>(Prisma.sql`
      SELECT
        tournament_id,
        tournament_name,
        tournament_status,
        max_participants,
        entry_fee,
        registration_deadline,
        director_id,
        NOW() AS db_now
      FROM tournament
      WHERE tournament_id = ${tournamentId}::uuid
      FOR NO KEY UPDATE
    `);
    return rows[0] ?? null;
  }

  async countActiveRegistrations(
    tx: Prisma.TransactionClient,
    tournamentId: string,
  ): Promise<number> {
    const rows = await tx.$queryRaw<Array<{ active_count: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS active_count
      FROM tournament_registration
      WHERE tournament_id = ${tournamentId}::uuid
        AND (
          payment_status IN ('PAID', 'WAIVED')
          OR (payment_status = 'PENDING' AND hold_expires_at > NOW())
        )
    `);
    return rows[0]?.active_count ?? 0;
  }

  async countOtherActiveRegistrations(
    tx: Prisma.TransactionClient,
    tournamentId: string,
    excludeRegistrationId: string,
  ): Promise<number> {
    const rows = await tx.$queryRaw<Array<{ active_count: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS active_count
      FROM tournament_registration
      WHERE tournament_id = ${tournamentId}::uuid
        AND tournament_registration_id <> ${excludeRegistrationId}::uuid
        AND (
          payment_status IN ('PAID', 'WAIVED')
          OR (payment_status = 'PENDING' AND hold_expires_at > NOW())
        )
    `);
    return rows[0]?.active_count ?? 0;
  }

  async insertWebhookEventIfNew(
    tx: Prisma.TransactionClient,
    params: {
      provider: string;
      providerEventId: string;
      eventType: string;
      registrationId: string | null;
    },
  ): Promise<boolean> {
    const rows = await tx.$queryRaw<Array<{ event_id: string }>>(Prisma.sql`
      INSERT INTO webhook_event (
        provider,
        provider_event_id,
        event_type,
        registration_id
      )
      VALUES (
        ${params.provider},
        ${params.providerEventId},
        ${params.eventType},
        ${params.registrationId}::uuid
      )
      ON CONFLICT (provider, provider_event_id) DO NOTHING
      RETURNING event_id
    `);
    return rows.length > 0;
  }

  async findAttemptByProviderSessionId(
    providerSessionId: string,
  ): Promise<PaymentAttemptWithContextRow | null> {
    return this.prisma.payment_attempt.findUnique({
      where: { provider_session_id: providerSessionId },
      select: paymentAttemptWithContextSelect,
    });
  }

  async findAttemptByProviderChargeId(
    providerChargeId: string,
  ): Promise<PaymentAttemptWithContextRow | null> {
    return this.prisma.payment_attempt.findUnique({
      where: { provider_charge_id: providerChargeId },
      select: paymentAttemptWithContextSelect,
    });
  }

  async findAttemptById(
    attemptId: string,
  ): Promise<PaymentAttemptWithContextRow | null> {
    return this.prisma.payment_attempt.findUnique({
      where: { attempt_id: attemptId },
      select: paymentAttemptWithContextSelect,
    });
  }

  async findRegistrationForPayment(
    tournamentId: string,
    registrationId: string,
  ): Promise<PaymentRegistrationContextRow | null> {
    return this.prisma.tournament_registration.findFirst({
      where: {
        tournament_registration_id: registrationId,
        tournament_id: tournamentId,
      },
      select: paymentRegistrationSelect,
    });
  }

  async findRegistrationById(
    registrationId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<PaymentRegistrationContextRow | null> {
    const client = tx ?? this.prisma;
    return client.tournament_registration.findUnique({
      where: { tournament_registration_id: registrationId },
      select: paymentRegistrationSelect,
    });
  }

  async findAttemptsForGeneration(
    registrationId: string,
    holdGeneration: number,
  ) {
    return this.prisma.payment_attempt.findMany({
      where: {
        registration_id: registrationId,
        hold_generation: holdGeneration,
      },
      orderBy: { attempt_number: 'asc' },
    });
  }

  async countAllAttemptsForRegistration(
    registrationId: string,
  ): Promise<number> {
    return this.prisma.payment_attempt.count({
      where: { registration_id: registrationId },
    });
  }

  async findOpenAttemptsForRegistration(registrationId: string) {
    return this.prisma.payment_attempt.findMany({
      where: {
        registration_id: registrationId,
        status: payment_attempt_status.OPEN,
      },
    });
  }

  async createPaymentAttempt(data: {
    registrationId: string;
    holdGeneration: number;
    attemptNumber: number;
    provider: string;
    providerSessionId: string;
    checkoutUrl: string;
    amount: string;
    currency: string;
    expiresAt: Date;
  }) {
    try {
      const attempt = await this.prisma.payment_attempt.create({
        data: {
          registration_id: data.registrationId,
          hold_generation: data.holdGeneration,
          attempt_number: data.attemptNumber,
          provider: data.provider,
          provider_session_id: data.providerSessionId,
          checkout_url: data.checkoutUrl,
          amount: new Prisma.Decimal(data.amount),
          currency: data.currency,
          status: payment_attempt_status.OPEN,
          expires_at: data.expiresAt,
        },
      });
      return { attempt, alreadyExisted: false };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const existing = await this.prisma.payment_attempt.findUnique({
          where: {
            registration_id_hold_generation_attempt_number: {
              registration_id: data.registrationId,
              hold_generation: data.holdGeneration,
              attempt_number: data.attemptNumber,
            },
          },
        });
        if (existing) {
          return { attempt: existing, alreadyExisted: true };
        }
      }
      throw error;
    }
  }

  async markAttemptStatus(
    attemptId: string,
    status: payment_attempt_status,
    extra?: {
      providerChargeId?: string;
      failureReason?: string;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    await client.payment_attempt.update({
      where: { attempt_id: attemptId },
      data: {
        status,
        ...(extra?.providerChargeId !== undefined
          ? { provider_charge_id: extra.providerChargeId }
          : {}),
        ...(extra?.failureReason !== undefined
          ? { failure_reason: extra.failureReason }
          : {}),
      },
    });
  }

  async markOpenAttemptsExpired(
    registrationId: string,
    holdGeneration?: number,
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    const client = tx ?? this.prisma;
    const result = await client.payment_attempt.updateMany({
      where: {
        registration_id: registrationId,
        status: payment_attempt_status.OPEN,
        ...(holdGeneration !== undefined
          ? { hold_generation: holdGeneration }
          : {}),
      },
      data: {
        status: payment_attempt_status.EXPIRED,
      },
    });
    return result.count;
  }

  async markRegistrationPaid(
    tx: Prisma.TransactionClient,
    registrationId: string,
  ): Promise<number> {
    const result = await tx.tournament_registration.updateMany({
      where: {
        tournament_registration_id: registrationId,
        payment_status: payment_status.PENDING,
      },
      data: {
        payment_status: payment_status.PAID,
        hold_expires_at: null,
      },
    });
    return result.count;
  }

  async markRegistrationRefundedIfUnpaid(
    registrationId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    const client = tx ?? this.prisma;
    const result = await client.tournament_registration.updateMany({
      where: {
        tournament_registration_id: registrationId,
        payment_status: {
          notIn: [payment_status.PAID, payment_status.WAIVED],
        },
      },
      data: {
        payment_status: payment_status.REFUNDED,
        hold_expires_at: null,
      },
    });
    return result.count;
  }

  async expireRegistrationHold(
    registrationId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    await client.$executeRaw(Prisma.sql`
      UPDATE tournament_registration
      SET hold_expires_at = NOW(), updated_at = NOW()
      WHERE tournament_registration_id = ${registrationId}::uuid
        AND payment_status = 'PENDING'
    `);
  }

  async findStuckOpenAttempts(cutoff: Date, limit = 100) {
    return this.prisma.payment_attempt.findMany({
      where: {
        status: payment_attempt_status.OPEN,
        expires_at: { lte: cutoff },
      },
      orderBy: { expires_at: 'asc' },
      take: limit,
    });
  }

  async findStuckRefundPendingAttempts(cutoff: Date, limit = 100) {
    return this.prisma.payment_attempt.findMany({
      where: {
        status: payment_attempt_status.REFUND_PENDING,
        updated_at: { lte: cutoff },
      },
      orderBy: { updated_at: 'asc' },
      take: limit,
    });
  }
}
