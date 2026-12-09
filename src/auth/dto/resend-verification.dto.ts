import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, MaxLength } from 'class-validator';

export class ResendVerificationDto {
  @ApiProperty({ example: 'palamar@billiard-crm.local' })
  @IsEmail()
  @MaxLength(320)
  email!: string;
}
