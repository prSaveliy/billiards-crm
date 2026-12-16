import {
  BadRequestException,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { WebhookAckResponseDto } from './dto/payment-response.dto';
import { PaymentsService } from './payments.service';

@ApiTags('webhooks')
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Public()
  @SkipThrottle()
  @Post('payments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Receive signed payment gateway webhooks',
  })
  @ApiResponse({ status: 200, type: WebhookAckResponseDto })
  async handlePaymentWebhook(
    @Req() req: RawBodyRequest<Request>,
  ): Promise<WebhookAckResponseDto> {
    if (!req.rawBody) {
      throw new BadRequestException('Raw request body is required');
    }

    return this.paymentsService.handleWebhook(req.rawBody, req.headers);
  }
}
