import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

export class VerifyEmailDto {
  @ApiProperty({ description: '64-character hex verification token' })
  @IsString()
  @Length(64, 64)
  token!: string;
}
