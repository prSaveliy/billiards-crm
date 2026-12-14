import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length, MaxLength, MinLength } from 'class-validator';
import { MaxBytes } from '../../common/validators/max-bytes.validator';

export class ResetPasswordDto {
  @ApiProperty({ description: '64-character hex password reset token' })
  @IsString()
  @Length(64, 64)
  token!: string;

  @ApiProperty({ example: 'NewStrongPass123!', minLength: 8, maxLength: 72 })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @MaxBytes(72)
  newPassword!: string;
}
