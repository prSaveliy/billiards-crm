import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { PaymentsService } from '../payments.service';
import {
  HoldExpiredJobData,
  PAYMENT_HOLDS_QUEUE,
} from './payment-queues.constants';

@Processor(PAYMENT_HOLDS_QUEUE, { concurrency: 5 })
export class PaymentHoldProcessor extends WorkerHost {
  constructor(private readonly paymentsService: PaymentsService) {
    super();
  }

  async process(job: Job<HoldExpiredJobData>): Promise<void> {
    await this.paymentsService.handleHoldExpired(
      job.data.registrationId,
      job.data.holdGeneration,
    );
  }
}
