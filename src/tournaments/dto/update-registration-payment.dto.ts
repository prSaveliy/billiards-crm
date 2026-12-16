import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { payment_status } from '../../../generated/prisma/client';

export class UpdateRegistrationPaymentDto {
  @ApiPropertyOptional({ enum: payment_status, example: payment_status.PAID })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsEnum(payment_status)
  paymentStatus?: payment_status;

  @ApiPropertyOptional({ nullable: true, minimum: 1, maximum: 32767 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  seedNumber?: number | null;

  @ApiPropertyOptional({ nullable: true, minimum: 1, maximum: 32767 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  finalPlacement?: number | null;

  @ApiPropertyOptional({ minimum: 0, example: 10000 })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  prizeWon?: number;
}
