import { ApiProperty } from '@nestjs/swagger';
import { sports_title, user_role } from '../../../generated/prisma/client';

export class AuthPlayerSummaryDto {
  @ApiProperty()
  playerId!: string;

  @ApiProperty({ nullable: true })
  rating!: number | null;

  @ApiProperty({ enum: sports_title })
  sportsTitle!: sports_title;
}

export class AuthUserResponseDto {
  @ApiProperty()
  userId!: string;

  @ApiProperty()
  firstName!: string;

  @ApiProperty()
  lastName!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty({ enum: user_role })
  role!: user_role;

  @ApiProperty({ nullable: true })
  emailVerifiedAt!: Date | null;

  @ApiProperty({ type: AuthPlayerSummaryDto, nullable: true })
  player!: AuthPlayerSummaryDto | null;
}

export class RegisterResponseDto {
  @ApiProperty()
  message!: string;

  @ApiProperty({ type: AuthUserResponseDto })
  user!: AuthUserResponseDto;
}

export class LoginResponseDto {
  @ApiProperty()
  accessToken!: string;

  @ApiProperty({ type: AuthUserResponseDto })
  user!: AuthUserResponseDto;
}

export class RefreshResponseDto {
  @ApiProperty()
  accessToken!: string;
}

export class MessageResponseDto {
  @ApiProperty()
  message!: string;
}
