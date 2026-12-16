import { ApiProperty } from '@nestjs/swagger';
import { sports_title, user_role } from '../../../generated/prisma/client';

export class UserPlayerSummaryDto {
  @ApiProperty({ format: 'uuid' })
  playerId!: string;

  @ApiProperty({ nullable: true, example: 1500 })
  rating!: number | null;

  @ApiProperty({ enum: sports_title, example: sports_title.NONE })
  sportsTitle!: sports_title;
}

export class UserProfileResponseDto {
  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty({ example: 'Oleksandr' })
  firstName!: string;

  @ApiProperty({ example: 'Kovalenko' })
  lastName!: string;

  @ApiProperty({ example: 'player@club.com' })
  email!: string;

  @ApiProperty({ example: '1995-04-12' })
  dateOfBirth!: string;

  @ApiProperty({ enum: user_role, example: user_role.PLAYER })
  role!: user_role;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  emailVerifiedAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: UserPlayerSummaryDto, nullable: true })
  player!: UserPlayerSummaryDto | null;
}
