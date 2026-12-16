import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

export class CreateRegistrationDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Player ID (XOR with teamId; defaults to current player)',
  })
  @IsOptional()
  @IsUUID()
  playerId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Team ID (XOR with playerId)',
  })
  @IsOptional()
  @IsUUID()
  teamId?: string;
}
