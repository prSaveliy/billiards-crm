import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class WebhookAckResponseDto {
  @ApiProperty()
  received!: boolean;

  @ApiPropertyOptional()
  processed?: boolean;

  @ApiPropertyOptional()
  alreadyProcessed?: boolean;

  @ApiPropertyOptional()
  refundQueued?: boolean;
}

export class RetryPaymentResponseDto {
  @ApiProperty()
  registrationId!: string;

  @ApiProperty()
  checkoutUrl!: string;

  @ApiProperty()
  holdExpiresAt!: Date;

  @ApiProperty()
  attempt!: number;
}
