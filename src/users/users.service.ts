import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { CookieOptions } from 'express';
import { authConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdateUserRoleDto } from './dto/update-user-role.dto';
import { UserProfileResponseDto } from './dto/user-response.dto';
import { ActiveUserProfile, UsersRepository } from './users.repository';

const MIN_DOB = new Date('1900-01-01T00:00:00.000Z');

@Injectable()
export class UsersService {
  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly prisma: PrismaService,
    @Inject(authConfig.KEY)
    private readonly authCfg: ConfigType<typeof authConfig>,
  ) {}

  getRefreshCookieClearOptions(): CookieOptions {
    return {
      httpOnly: true,
      sameSite: 'strict',
      secure: this.authCfg.cookieSecure,
      path: '/api/auth',
    };
  }

  async getMe(userId: string): Promise<UserProfileResponseDto> {
    const user = await this.usersRepository.findActiveProfileById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return this.toProfileResponse(user);
  }

  async updateMe(
    userId: string,
    dto: UpdateProfileDto,
  ): Promise<UserProfileResponseDto> {
    if (
      dto.firstName === undefined &&
      dto.lastName === undefined &&
      dto.dateOfBirth === undefined
    ) {
      throw new BadRequestException(
        'At least one profile field must be provided',
      );
    }

    const data: {
      first_name?: string;
      last_name?: string;
      date_of_birth?: Date;
    } = {};

    if (dto.firstName !== undefined) {
      data.first_name = dto.firstName;
    }
    if (dto.lastName !== undefined) {
      data.last_name = dto.lastName;
    }
    if (dto.dateOfBirth !== undefined) {
      data.date_of_birth = this.parseAndValidateDob(dto.dateOfBirth);
    }

    const existing = await this.usersRepository.findActiveProfileById(userId);
    if (!existing) {
      throw new NotFoundException('User not found');
    }

    const updated = await this.usersRepository.updateProfile(userId, data);
    return this.toProfileResponse(updated);
  }

  async softDeleteMe(userId: string): Promise<void> {
    const deleted = await this.softDeleteUserInTransaction(userId);
    if (!deleted) {
      throw new NotFoundException('User not found');
    }
  }

  async updateUserRole(
    targetUserId: string,
    actorUserId: string,
    dto: UpdateUserRoleDto,
  ): Promise<UserProfileResponseDto> {
    if (targetUserId === actorUserId) {
      throw new BadRequestException(
        'Administrators cannot change their own role',
      );
    }

    const existing =
      await this.usersRepository.findActiveProfileById(targetUserId);
    if (!existing) {
      throw new NotFoundException('User not found');
    }

    const updated = await this.usersRepository.updateRole(
      targetUserId,
      dto.role,
    );
    return this.toProfileResponse(updated);
  }

  async softDeleteUserByAdmin(
    targetUserId: string,
    actorUserId: string,
  ): Promise<void> {
    if (targetUserId === actorUserId) {
      throw new BadRequestException(
        'Use DELETE /api/users/me to deactivate your own account',
      );
    }

    const deleted = await this.softDeleteUserInTransaction(targetUserId);
    if (!deleted) {
      throw new NotFoundException('User not found');
    }
  }

  private softDeleteUserInTransaction(userId: string): Promise<boolean> {
    const now = new Date();
    return this.prisma.$transaction(async tx => {
      const deleted = await this.usersRepository.softDeleteActiveUser(
        userId,
        now,
        tx,
      );
      if (!deleted) {
        return false;
      }
      await this.usersRepository.revokeAllUserSessions(userId, now, tx);
      return true;
    });
  }

  private parseAndValidateDob(raw: string): Date {
    const parsed = new Date(raw);
    const todayEnd = new Date();
    todayEnd.setUTCHours(23, 59, 59, 999);
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed < MIN_DOB ||
      parsed > todayEnd
    ) {
      throw new BadRequestException(
        'dateOfBirth must be between 1900-01-01 and today',
      );
    }
    return parsed;
  }

  private toProfileResponse(user: ActiveUserProfile): UserProfileResponseDto {
    return {
      userId: user.user_id,
      firstName: user.first_name,
      lastName: user.last_name,
      email: user.email,
      dateOfBirth: user.date_of_birth.toISOString().slice(0, 10),
      role: user.role,
      emailVerifiedAt: user.email_verified_at,
      createdAt: user.created_at,
      player: user.player
        ? {
            playerId: user.player.player_id,
            rating: user.player.rating,
            sportsTitle: user.player.sports_title,
          }
        : null,
    };
  }
}
