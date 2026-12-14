import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import * as crypto from 'node:crypto';
import { auth_token_type } from '../../generated/prisma/client';
import { authConfig } from '../config';
import { EmailQueueService } from '../mailer/email-queue.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthRepository, UserWithPlayer } from './auth.repository';
import {
  AuthUserResponseDto,
  LoginResponseDto,
  MessageResponseDto,
  RefreshResponseDto,
  RegisterResponseDto,
} from './dto/auth-response.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ResendVerificationDto } from './dto/resend-verification.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { VerifyEmailDto } from './dto/verify-email.dto';

interface RefreshTokenPayload {
  sub: string;
  jti: string;
  type: string;
}

const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

export function parseTtlToMs(ttl: string): number {
  const match = /^(\d+)([smhd])$/.exec(ttl.trim());
  if (!match) {
    throw new Error(`Invalid TTL format: ${ttl}`);
  }
  const value = Number(match[1]);
  const unit = match[2];
  const multipliers: Record<string, number> = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return value * multipliers[unit];
}

export class RefreshRaceUnauthorizedException extends UnauthorizedException {
  constructor() {
    super('Refresh token was just rotated');
  }
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly accessSecret: string;
  private readonly refreshSecret: string;
  private readonly accessTtlMs: number;
  private readonly refreshTtlMs: number;
  private readonly jwtIssuer: string;
  private readonly jwtAudience: string;
  private readonly refreshReuseGraceMs: number;
  private readonly bcryptRounds: number;
  private readonly cookieSecure: boolean;
  private readonly dummyHash: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authRepository: AuthRepository,
    private readonly jwtService: JwtService,
    @Inject(authConfig.KEY)
    auth: ConfigType<typeof authConfig>,
    private readonly emailQueue: EmailQueueService,
  ) {
    this.accessSecret = auth.accessSecret;
    this.refreshSecret = auth.refreshSecret;
    this.accessTtlMs = parseTtlToMs(auth.accessTtl);
    this.refreshTtlMs = parseTtlToMs(auth.refreshTtl);
    this.jwtIssuer = auth.issuer;
    this.jwtAudience = auth.audience;
    this.refreshReuseGraceMs = auth.refreshReuseGraceMs;
    this.bcryptRounds = auth.bcryptRounds;
    this.cookieSecure = auth.cookieSecure;
    this.dummyHash = bcrypt.hashSync(
      'dummy-password-for-timing-safety',
      this.bcryptRounds,
    );
  }

  getRefreshCookieOptions() {
    return {
      httpOnly: true,
      sameSite: 'strict' as const,
      secure: this.cookieSecure,
      path: '/api/auth',
      maxAge: this.refreshTtlMs,
    };
  }

  async register(dto: RegisterDto): Promise<RegisterResponseDto> {
    const email = dto.email.trim().toLowerCase();
    const dateOfBirth = new Date(dto.dateOfBirth);
    const now = new Date();
    if (
      Number.isNaN(dateOfBirth.getTime()) ||
      dateOfBirth > now ||
      dateOfBirth < new Date('1900-01-01')
    ) {
      throw new BadRequestException('Invalid date of birth');
    }

    const existing = await this.authRepository.findUserByEmail(email);
    if (existing) {
      throw new ConflictException('An account with this email already exists');
    }

    const passwordHash = await bcrypt.hash(dto.password, this.bcryptRounds);
    const rawToken = this.generateRandomToken();
    const tokenHash = this.sha256(rawToken);
    const expiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS);

    const user =
      await this.authRepository.createUserWithPlayerAndVerificationToken({
        firstName: dto.firstName.trim(),
        lastName: dto.lastName.trim(),
        email,
        passwordHash,
        dateOfBirth,
        verificationTokenHash: tokenHash,
        verificationExpiresAt: expiresAt,
      });

    await this.emailQueue.enqueueVerificationEmail(user.email, rawToken);

    return {
      message: 'Registration successful. Please verify your email address.',
      user: this.toAuthUserDto(user),
    };
  }

  async verifyEmail(dto: VerifyEmailDto): Promise<MessageResponseDto> {
    const tokenHash = this.sha256(dto.token);
    const authToken = await this.authRepository.findValidAuthToken(
      tokenHash,
      auth_token_type.EMAIL_VERIFICATION,
    );

    if (!authToken) {
      throw new BadRequestException('Invalid or expired verification token');
    }

    const verified = await this.prisma.$transaction(tx =>
      this.authRepository.markEmailVerifiedAndTokenUsed(
        authToken.user_id,
        authToken.token_id,
        tx,
      ),
    );
    if (!verified) {
      throw new BadRequestException('Invalid or expired verification token');
    }

    return { message: 'Email verified successfully.' };
  }

  async resendVerification(
    dto: ResendVerificationDto,
  ): Promise<MessageResponseDto> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.authRepository.findUserByEmail(email);

    if (user && !user.deleted_at && !user.email_verified_at) {
      const rawToken = this.generateRandomToken();
      const tokenHash = this.sha256(rawToken);
      const expiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS);

      await this.prisma.$transaction(tx =>
        this.authRepository.replaceUnusedAuthToken(
          user.user_id,
          auth_token_type.EMAIL_VERIFICATION,
          tokenHash,
          expiresAt,
          tx,
        ),
      );

      await this.emailQueue.enqueueVerificationEmail(user.email, rawToken);
    }

    return {
      message:
        'If an unverified account exists for that email, a new verification message has been sent.',
    };
  }

  async login(
    dto: LoginDto,
  ): Promise<{ response: LoginResponseDto; refreshToken: string }> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.authRepository.findUserByEmail(email);

    const hashToVerify =
      user && !user.deleted_at ? user.password_hash : this.dummyHash;
    const isPasswordValid = await bcrypt.compare(dto.password, hashToVerify);

    if (!user || user.deleted_at || !isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (!user.email_verified_at) {
      throw new ForbiddenException(
        'Email address must be verified before logging in',
      );
    }

    const { accessToken, refreshToken, refreshExpiresAt } =
      await this.issueTokenPair(user);

    await this.authRepository.createRefreshToken(
      user.user_id,
      this.sha256(refreshToken),
      refreshExpiresAt,
    );

    return {
      response: {
        accessToken,
        user: this.toAuthUserDto(user),
      },
      refreshToken,
    };
  }

  async refresh(
    rawRefreshToken: string | undefined,
  ): Promise<{ response: RefreshResponseDto; refreshToken: string }> {
    if (!rawRefreshToken) {
      throw new UnauthorizedException('Missing refresh token');
    }

    let payload: RefreshTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<RefreshTokenPayload>(
        rawRefreshToken,
        {
          secret: this.refreshSecret,
          algorithms: ['HS256'],
          issuer: this.jwtIssuer,
          audience: this.jwtAudience,
        },
      );
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    if (payload.type !== 'refresh' || !payload.sub) {
      throw new UnauthorizedException('Invalid refresh token payload');
    }

    const tokenHash = this.sha256(rawRefreshToken);
    const storedToken =
      await this.authRepository.findRefreshTokenWithSession(tokenHash);
    if (!storedToken) {
      throw new UnauthorizedException('Refresh session revoked or expired');
    }

    if (storedToken.refresh_session.user_id !== payload.sub) {
      throw new UnauthorizedException('Invalid refresh token payload');
    }

    if (
      storedToken.refresh_session.revoked_at !== null ||
      storedToken.expires_at <= new Date()
    ) {
      throw new UnauthorizedException('Refresh session revoked or expired');
    }

    if (storedToken.revoked_at !== null) {
      const ageMs = Date.now() - storedToken.revoked_at.getTime();
      if (ageMs < this.refreshReuseGraceMs) {
        throw new RefreshRaceUnauthorizedException();
      }
      await this.authRepository.revokeSession(storedToken.session_id);
      this.logger.warn({
        msg: 'Refresh token reuse detected; session revoked',
        userId: storedToken.refresh_session.user_id,
        sessionId: storedToken.session_id,
      });
      throw new UnauthorizedException('Refresh token reuse detected');
    }

    const user = await this.authRepository.findActiveUserById(payload.sub);
    if (!user || !user.email_verified_at) {
      await this.authRepository.revokeSession(storedToken.session_id);
      throw new UnauthorizedException('Account is inactive');
    }

    const { accessToken, refreshToken, refreshExpiresAt } =
      await this.issueTokenPair(user);

    const rotated = await this.prisma.$transaction(tx =>
      this.authRepository.rotateRefreshToken(
        storedToken.token_id,
        storedToken.session_id,
        this.sha256(refreshToken),
        refreshExpiresAt,
        tx,
      ),
    );

    if (!rotated) {
      if (this.refreshReuseGraceMs === 0) {
        await this.authRepository.revokeSession(storedToken.session_id);
        this.logger.warn({
          msg: 'Refresh token reuse detected; session revoked',
          userId: storedToken.refresh_session.user_id,
          sessionId: storedToken.session_id,
        });
        throw new UnauthorizedException('Refresh token reuse detected');
      }
      throw new RefreshRaceUnauthorizedException();
    }

    return {
      response: { accessToken },
      refreshToken,
    };
  }

  async logout(
    rawRefreshToken: string | undefined,
  ): Promise<MessageResponseDto> {
    if (rawRefreshToken) {
      await this.authRepository.revokeSessionByTokenHash(
        this.sha256(rawRefreshToken),
      );
    }
    return { message: 'Logged out successfully.' };
  }

  async logoutAll(userId: string): Promise<MessageResponseDto> {
    await this.prisma.$transaction(tx =>
      this.authRepository.revokeAllSessionsAndBumpTokenVersion(userId, tx),
    );
    return { message: 'Logged out from all sessions.' };
  }

  async forgotPassword(dto: ForgotPasswordDto): Promise<MessageResponseDto> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.authRepository.findUserByEmail(email);

    if (user && !user.deleted_at) {
      const rawToken = this.generateRandomToken();
      const tokenHash = this.sha256(rawToken);
      const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);

      await this.prisma.$transaction(tx =>
        this.authRepository.replaceUnusedAuthToken(
          user.user_id,
          auth_token_type.PASSWORD_RESET,
          tokenHash,
          expiresAt,
          tx,
        ),
      );

      await this.emailQueue.enqueuePasswordResetEmail(user.email, rawToken);
    }

    return {
      message:
        'If an account exists for that email, a password reset message has been sent.',
    };
  }

  async resetPassword(dto: ResetPasswordDto): Promise<MessageResponseDto> {
    const tokenHash = this.sha256(dto.token);
    const authToken = await this.authRepository.findValidAuthToken(
      tokenHash,
      auth_token_type.PASSWORD_RESET,
    );

    if (!authToken) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    const newPasswordHash = await bcrypt.hash(
      dto.newPassword,
      this.bcryptRounds,
    );

    const reset = await this.prisma.$transaction(tx =>
      this.authRepository.resetPasswordAndClearSessions(
        authToken.user_id,
        authToken.token_id,
        newPasswordHash,
        tx,
      ),
    );
    if (!reset) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    return {
      message: 'Password reset successfully. Please log in again.',
    };
  }

  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
    currentRefreshToken?: string,
  ): Promise<MessageResponseDto> {
    const user = await this.authRepository.findActiveUserById(userId);
    if (!user) {
      throw new UnauthorizedException('Account is inactive');
    }

    const isCurrentValid = await bcrypt.compare(
      dto.currentPassword,
      user.password_hash,
    );
    if (!isCurrentValid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    const newPasswordHash = await bcrypt.hash(
      dto.newPassword,
      this.bcryptRounds,
    );
    const keepHash = currentRefreshToken
      ? this.sha256(currentRefreshToken)
      : undefined;

    await this.prisma.$transaction(tx =>
      this.authRepository.updatePasswordAndClearOtherSessions(
        userId,
        newPasswordHash,
        keepHash,
        tx,
      ),
    );

    return { message: 'Password updated successfully.' };
  }

  private async issueTokenPair(user: UserWithPlayer): Promise<{
    accessToken: string;
    refreshToken: string;
    refreshExpiresAt: Date;
  }> {
    const accessExpiresInSec = Math.floor(this.accessTtlMs / 1000);
    const refreshExpiresInSec = Math.floor(this.refreshTtlMs / 1000);
    const refreshExpiresAt = new Date(Date.now() + this.refreshTtlMs);

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(
        {
          sub: user.user_id,
          email: user.email,
          role: user.role,
          ver: user.token_version,
          type: 'access',
        },
        {
          secret: this.accessSecret,
          expiresIn: accessExpiresInSec,
          algorithm: 'HS256',
          issuer: this.jwtIssuer,
          audience: this.jwtAudience,
        },
      ),
      this.jwtService.signAsync(
        {
          sub: user.user_id,
          jti: crypto.randomUUID(),
          type: 'refresh',
        },
        {
          secret: this.refreshSecret,
          expiresIn: refreshExpiresInSec,
          algorithm: 'HS256',
          issuer: this.jwtIssuer,
          audience: this.jwtAudience,
        },
      ),
    ]);

    return { accessToken, refreshToken, refreshExpiresAt };
  }

  private generateRandomToken(): string {
    return crypto.randomBytes(32).toString('hex');
  }

  private sha256(value: string): string {
    return crypto.createHash('sha256').update(value).digest('hex');
  }

  private toAuthUserDto(user: UserWithPlayer): AuthUserResponseDto {
    return {
      userId: user.user_id,
      firstName: user.first_name,
      lastName: user.last_name,
      email: user.email,
      role: user.role,
      emailVerifiedAt: user.email_verified_at,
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
