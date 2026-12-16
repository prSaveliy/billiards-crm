import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { user_role } from '../../../generated/prisma/client';

export class UpdateUserRoleDto {
  @ApiProperty({ enum: user_role, example: user_role.DIRECTOR })
  @IsEnum(user_role)
  role!: user_role;
}
