import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsInt, Min } from 'class-validator';
import { tournament_status } from '../../../generated/prisma/client';

export class UpdateTournamentStatusDto {
  @ApiProperty({
    enum: tournament_status,
    example: tournament_status.REGISTRATION_OPEN,
  })
  @IsEnum(tournament_status)
  status!: tournament_status;

  @ApiProperty({
    minimum: 1,
    example: 1,
    description: 'Current optimistic lock version',
  })
  @IsInt()
  @Min(1)
  version!: number;
}
