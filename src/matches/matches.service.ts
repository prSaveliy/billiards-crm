import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  match_status,
  Prisma,
  table_status,
  tournament_status,
  user_role,
} from '../../generated/prisma/client';
import {
  buildPaginatedResponse,
  getPaginationOffset,
} from '../common/dto/pagination.dto';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type';
import { PrismaService } from '../prisma/prisma.service';
import { TournamentsRepository } from '../tournaments/tournaments.repository';
import {
  CreateMatchDto,
  MatchParticipantInputDto,
} from './dto/create-match.dto';
import { ListMatchesQueryDto } from './dto/list-matches-query.dto';
import {
  MatchResponseDto,
  PaginatedMatchesResponseDto,
} from './dto/match-response.dto';
import { UpdateMatchDto } from './dto/update-match.dto';
import { calculateEloRatings } from './elo.util';
import { MatchDetailRow, MatchesRepository } from './matches.repository';

const ALLOWED_MATCH_TRANSITIONS: Record<match_status, match_status[]> = {
  [match_status.SCHEDULED]: [
    match_status.IN_PROGRESS,
    match_status.WALKOVER,
    match_status.CANCELLED,
  ],
  [match_status.IN_PROGRESS]: [
    match_status.COMPLETED,
    match_status.WALKOVER,
    match_status.CANCELLED,
  ],
  [match_status.COMPLETED]: [],
  [match_status.WALKOVER]: [],
  [match_status.CANCELLED]: [],
};

@Injectable()
export class MatchesService {
  constructor(
    private readonly matchesRepository: MatchesRepository,
    private readonly tournamentsRepository: TournamentsRepository,
    private readonly prisma: PrismaService,
  ) {}

  async listTournamentMatches(
    tournamentId: string,
    query: ListMatchesQueryDto,
  ): Promise<PaginatedMatchesResponseDto> {
    const tournament =
      await this.tournamentsRepository.findOwnershipInfo(tournamentId);
    if (!tournament) {
      throw new NotFoundException('Tournament not found');
    }

    const { rows, total } =
      await this.matchesRepository.findManyByTournamentPaginated({
        tournamentId,
        filter: {
          stage: query.stage,
          status: query.status,
          tableId: query.tableId,
        },
        sortBy: query.sortBy,
        sortOrder: query.sortOrder,
        skip: getPaginationOffset(query.page, query.limit),
        take: query.limit,
      });

    return buildPaginatedResponse(
      rows.map(row => this.toMatchResponse(row)),
      total,
      query.page,
      query.limit,
    );
  }

  async getMatchById(matchId: string): Promise<MatchResponseDto> {
    const match = await this.matchesRepository.findByIdDetailed(matchId);
    if (!match) {
      throw new NotFoundException('Match not found');
    }
    return this.toMatchResponse(match);
  }

  async createMatch(
    tournamentId: string,
    actor: AuthenticatedUser,
    dto: CreateMatchDto,
  ): Promise<MatchResponseDto> {
    this.validateRaceBaseline(
      dto.raceToFrames ?? null,
      dto.raceToPoints ?? null,
    );
    this.validateCreateParticipants(dto.participants);

    const created = await this.prisma.$transaction(async tx => {
      const tournament = await this.tournamentsRepository.findOwnershipInfo(
        tournamentId,
        tx,
      );
      if (!tournament) {
        throw new NotFoundException('Tournament not found');
      }
      this.assertCanManage(tournament.director_id, actor);

      if (
        tournament.tournament_status !== tournament_status.REGISTRATION_OPEN &&
        tournament.tournament_status !== tournament_status.ONGOING
      ) {
        throw new BadRequestException(
          'Matches can only be created when tournament is REGISTRATION_OPEN or ONGOING',
        );
      }

      if (dto.tableId) {
        const lockedTable =
          await this.matchesRepository.lockTableForReservation(dto.tableId, tx);
        if (!lockedTable) {
          throw new NotFoundException('Billiard table not found');
        }
        if (lockedTable.club_id !== tournament.club_id) {
          throw new BadRequestException(
            'Billiard table does not belong to the tournament host club',
          );
        }
        if (lockedTable.table_status !== table_status.AVAILABLE) {
          throw new ConflictException('Billiard table is not available');
        }
        await this.matchesRepository.updateTableStatus(
          dto.tableId,
          table_status.RESERVED,
          tx,
        );
      }

      return this.matchesRepository.createMatchWithParticipants(
        {
          tournament_id: tournamentId,
          table_id: dto.tableId ?? null,
          stage: dto.stage,
          race_to_frames: dto.raceToFrames ?? null,
          race_to_points: dto.raceToPoints ?? null,
          scheduled_at: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
        },
        dto.participants.map(p => ({
          side: p.side,
          player_id: p.playerId ?? null,
          team_id: p.teamId ?? null,
          race_to_frames: p.raceToFrames ?? null,
          race_to_points: p.raceToPoints ?? null,
          frame_points_target: p.framePointsTarget ?? null,
          frame_points_bonus: p.framePointsBonus ?? null,
        })),
        tx,
      );
    });

    return this.toMatchResponse(created);
  }

  async updateMatch(
    matchId: string,
    actor: AuthenticatedUser,
    dto: UpdateMatchDto,
  ): Promise<MatchResponseDto> {
    const updated = await this.prisma.$transaction(async tx => {
      const existing = await this.matchesRepository.findByIdDetailed(
        matchId,
        tx,
      );
      if (!existing) {
        throw new NotFoundException('Match not found');
      }
      this.assertCanManage(existing.tournament.director_id, actor);

      const isAlreadyCompleted =
        existing.match_status === match_status.COMPLETED;
      const targetStatus = dto.matchStatus ?? existing.match_status;

      if (targetStatus !== existing.match_status) {
        const allowed = ALLOWED_MATCH_TRANSITIONS[existing.match_status];
        if (!allowed.includes(targetStatus)) {
          throw new BadRequestException(
            `Invalid match status transition: ${existing.match_status} -> ${targetStatus}`,
          );
        }
      } else if (
        existing.match_status === match_status.CANCELLED ||
        existing.match_status === match_status.WALKOVER
      ) {
        throw new BadRequestException(
          `Cannot modify a match in ${existing.match_status} status`,
        );
      }

      // Validate race baseline XOR after patch
      const nextRaceFrames =
        dto.raceToFrames !== undefined
          ? dto.raceToFrames
          : existing.race_to_frames;
      const nextRacePoints =
        dto.raceToPoints !== undefined
          ? dto.raceToPoints
          : existing.race_to_points;
      this.validateRaceBaseline(nextRaceFrames, nextRacePoints);

      // Compute effective participant states & validate constraints
      const existingBySide = new Map(
        existing.match_participant.map(p => [p.side, p]),
      );
      const participantUpdates = dto.participants ?? [];
      const seenSides = new Set<string>();
      const effectiveWinners = new Map<string, boolean>(
        existing.match_participant.map(p => [p.side, p.is_winner]),
      );

      for (const patch of participantUpdates) {
        if (seenSides.has(patch.side)) {
          throw new BadRequestException(
            `Duplicate participant side in update: ${patch.side}`,
          );
        }
        seenSides.add(patch.side);

        const current = existingBySide.get(patch.side);
        if (!current) {
          throw new BadRequestException(
            `Participant side ${patch.side} does not exist in this match`,
          );
        }

        if (
          isAlreadyCompleted &&
          patch.isWinner !== undefined &&
          patch.isWinner !== current.is_winner
        ) {
          throw new BadRequestException(
            'Cannot change isWinner on an already COMPLETED match (scores and targets may still be corrected)',
          );
        }

        const nextFramesWon =
          patch.framesWon !== undefined ? patch.framesWon : current.frames_won;
        const nextPoints =
          patch.points !== undefined ? patch.points : current.points;
        if (nextFramesWon !== null && nextPoints !== null) {
          throw new BadRequestException(
            `Side ${patch.side} cannot have both framesWon and points set`,
          );
        }

        const nextPRaceFrames =
          patch.raceToFrames !== undefined
            ? patch.raceToFrames
            : current.race_to_frames;
        const nextPRacePoints =
          patch.raceToPoints !== undefined
            ? patch.raceToPoints
            : current.race_to_points;
        if (nextPRaceFrames !== null && nextPRacePoints !== null) {
          throw new BadRequestException(
            `Side ${patch.side} cannot have both raceToFrames and raceToPoints overrides`,
          );
        }

        const nextFrameTarget =
          patch.framePointsTarget !== undefined
            ? patch.framePointsTarget
            : current.frame_points_target;
        const nextFrameBonus =
          patch.framePointsBonus !== undefined
            ? patch.framePointsBonus
            : current.frame_points_bonus;
        if (nextFrameTarget !== null && nextFrameBonus !== null) {
          throw new BadRequestException(
            `Side ${patch.side} cannot have both framePointsTarget and framePointsBonus set`,
          );
        }

        if (patch.isWinner !== undefined) {
          effectiveWinners.set(patch.side, patch.isWinner);
        }
      }

      const winnerCount = Array.from(effectiveWinners.values()).filter(
        Boolean,
      ).length;
      if (winnerCount > 1) {
        throw new BadRequestException('A match can have at most one winner');
      }
      if (
        (targetStatus === match_status.COMPLETED ||
          targetStatus === match_status.WALKOVER) &&
        winnerCount !== 1
      ) {
        throw new BadRequestException(
          `Exactly one winner must be designated when setting status to ${targetStatus}`,
        );
      }

      const now = new Date();
      const matchPatchData: Prisma.matchUpdateManyMutationInput = {
        ...(dto.raceToFrames !== undefined
          ? { race_to_frames: dto.raceToFrames }
          : {}),
        ...(dto.raceToPoints !== undefined
          ? { race_to_points: dto.raceToPoints }
          : {}),
        ...(dto.scheduledAt !== undefined
          ? { scheduled_at: dto.scheduledAt ? new Date(dto.scheduledAt) : null }
          : {}),
      };

      if (targetStatus !== existing.match_status) {
        matchPatchData.match_status = targetStatus;
        if (targetStatus === match_status.IN_PROGRESS) {
          matchPatchData.started_at = now;
        } else if (targetStatus === match_status.COMPLETED) {
          matchPatchData.finished_at = now;
        }
      }

      const applied = await this.matchesRepository.updateMatchOptimistic(
        matchId,
        dto.version,
        matchPatchData,
        tx,
      );
      if (!applied) {
        throw new ConflictException(
          'Match was modified concurrently; refresh and retry with the latest version',
        );
      }

      for (const patch of participantUpdates) {
        await this.matchesRepository.updateParticipantBySide(
          matchId,
          patch.side,
          {
            ...(patch.framesWon !== undefined
              ? { frames_won: patch.framesWon }
              : {}),
            ...(patch.points !== undefined ? { points: patch.points } : {}),
            ...(patch.raceToFrames !== undefined
              ? { race_to_frames: patch.raceToFrames }
              : {}),
            ...(patch.raceToPoints !== undefined
              ? { race_to_points: patch.raceToPoints }
              : {}),
            ...(patch.framePointsTarget !== undefined
              ? { frame_points_target: patch.framePointsTarget }
              : {}),
            ...(patch.framePointsBonus !== undefined
              ? { frame_points_bonus: patch.framePointsBonus }
              : {}),
            ...(patch.isWinner !== undefined
              ? { is_winner: patch.isWinner }
              : {}),
          },
          tx,
        );
      }

      // Table lifecycle transitions
      if (existing.table_id && targetStatus !== existing.match_status) {
        if (targetStatus === match_status.IN_PROGRESS) {
          await this.matchesRepository.updateTableStatus(
            existing.table_id,
            table_status.OCCUPIED,
            tx,
          );
        } else if (
          targetStatus === match_status.COMPLETED ||
          targetStatus === match_status.WALKOVER ||
          targetStatus === match_status.CANCELLED
        ) {
          await this.matchesRepository.updateTableStatus(
            existing.table_id,
            table_status.AVAILABLE,
            tx,
          );
        }
      }

      // Elo K=32 on first transition to COMPLETED for 1v1 player matches
      if (
        !isAlreadyCompleted &&
        targetStatus === match_status.COMPLETED &&
        existing.match_participant.length === 2
      ) {
        const [pA, pB] = existing.match_participant;
        if (pA.player_id && pB.player_id && pA.player && pB.player) {
          const aWon = effectiveWinners.get(pA.side) === true;
          const { newRatingA, newRatingB } = calculateEloRatings(
            pA.player.rating,
            pB.player.rating,
            aWon,
          );
          await this.matchesRepository.updatePlayerRating(
            pA.player_id,
            newRatingA,
            tx,
          );
          await this.matchesRepository.updatePlayerRating(
            pB.player_id,
            newRatingB,
            tx,
          );
        }
      }

      const reloaded = await this.matchesRepository.findByIdDetailed(
        matchId,
        tx,
      );
      if (!reloaded) {
        throw new NotFoundException('Match not found');
      }
      return reloaded;
    });

    return this.toMatchResponse(updated);
  }

  async deleteMatch(matchId: string, actor: AuthenticatedUser): Promise<void> {
    await this.prisma.$transaction(async tx => {
      const existing = await this.matchesRepository.findByIdDetailed(
        matchId,
        tx,
      );
      if (!existing) {
        throw new NotFoundException('Match not found');
      }
      this.assertCanManage(existing.tournament.director_id, actor);

      if (existing.match_status !== match_status.SCHEDULED) {
        throw new BadRequestException(
          'Only SCHEDULED matches can be hard-deleted',
        );
      }

      await this.matchesRepository.deleteMatch(matchId, tx);

      if (existing.table_id) {
        await this.matchesRepository.updateTableStatus(
          existing.table_id,
          table_status.AVAILABLE,
          tx,
        );
      }
    });
  }

  private assertCanManage(directorId: string, actor: AuthenticatedUser): void {
    const isAdmin = actor.role === user_role.ADMIN;
    const isOwnerDirector =
      actor.role === user_role.DIRECTOR && directorId === actor.userId;
    if (!isAdmin && !isOwnerDirector) {
      throw new ForbiddenException(
        'Only the tournament director or an administrator can manage matches',
      );
    }
  }

  private validateRaceBaseline(
    raceToFrames: number | null,
    raceToPoints: number | null,
  ): void {
    const count =
      (raceToFrames !== null ? 1 : 0) + (raceToPoints !== null ? 1 : 0);
    if (count !== 1) {
      throw new BadRequestException(
        'Exactly one of raceToFrames or raceToPoints must be set',
      );
    }
  }

  private validateCreateParticipants(
    participants: MatchParticipantInputDto[],
  ): void {
    const sides = new Set<string>();
    const players = new Set<string>();
    const teams = new Set<string>();

    for (const p of participants) {
      if (sides.has(p.side)) {
        throw new BadRequestException(`Duplicate participant side: ${p.side}`);
      }
      sides.add(p.side);

      const hasPlayer = p.playerId !== undefined;
      const hasTeam = p.teamId !== undefined;
      if (hasPlayer === hasTeam) {
        throw new BadRequestException(
          `Participant on ${p.side} must specify either playerId or teamId (XOR)`,
        );
      }

      if (p.playerId) {
        if (players.has(p.playerId)) {
          throw new BadRequestException(
            `Duplicate playerId in match: ${p.playerId}`,
          );
        }
        players.add(p.playerId);
      }

      if (p.teamId) {
        if (teams.has(p.teamId)) {
          throw new BadRequestException(
            `Duplicate teamId in match: ${p.teamId}`,
          );
        }
        teams.add(p.teamId);
      }

      if (p.raceToFrames !== undefined && p.raceToPoints !== undefined) {
        throw new BadRequestException(
          `Participant on ${p.side} cannot set both raceToFrames and raceToPoints`,
        );
      }

      if (
        p.framePointsTarget !== undefined &&
        p.framePointsBonus !== undefined
      ) {
        throw new BadRequestException(
          `Participant on ${p.side} cannot set both framePointsTarget and framePointsBonus`,
        );
      }
    }
  }

  private toMatchResponse(row: MatchDetailRow): MatchResponseDto {
    return {
      matchId: row.match_id,
      tournamentId: row.tournament_id,
      table: row.billiard_table
        ? {
            tableId: row.billiard_table.table_id,
            tableNumber: row.billiard_table.table_number,
            tableType: row.billiard_table.table_type,
            tableStatus: row.billiard_table.table_status,
          }
        : null,
      stage: row.stage,
      raceToFrames: row.race_to_frames,
      raceToPoints: row.race_to_points,
      status: row.match_status,
      scheduledAt: row.scheduled_at,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      version: row.version,
      participants: row.match_participant.map(p => ({
        matchParticipantId: p.match_participant_id,
        side: p.side,
        playerId: p.player_id,
        playerName: p.player
          ? `${p.player.users.first_name} ${p.player.users.last_name}`
          : null,
        teamId: p.team_id,
        teamName: p.team ? p.team.team_name : null,
        framesWon: p.frames_won,
        points: p.points,
        raceToFrames: p.race_to_frames,
        raceToPoints: p.race_to_points,
        framePointsTarget: p.frame_points_target,
        framePointsBonus: p.frame_points_bonus,
        isWinner: p.is_winner,
      })),
      createdAt: row.created_at,
    };
  }
}
