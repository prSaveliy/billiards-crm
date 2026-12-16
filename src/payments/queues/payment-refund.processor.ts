import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { PaymentsService } from '../payments.service';
import { AUTO_REFUND_MAX_ATTEMPTS } from './payment-queue.service';
import {
  AutoRefundJobData,
  PAYMENT_REFUNDS_QUEUE,
} from './payment-queues.constants';

@Processor(PAYMENT_REFUNDS_QUEUE, { concurrency: 3 })
export class PaymentRefundProcessor extends WorkerHost {
  constructor(private readonly paymentsService: PaymentsService) {
    super();
  }

  async process(job: Job<AutoRefundJobData>): Promise<void> {
    await this.paymentsService.processAutoRefund(job.data.attemptId);
  }

  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<AutoRefundJobData> | undefined,
    err: Error,
  ): Promise<void> {
    if (!job) {
      return;
    }

    const maxAttempts = job.opts.attempts ?? AUTO_REFUND_MAX_ATTEMPTS;
    if (job.attemptsMade >= maxAttempts) {
      await this.paymentsService.markRefundExhausted(
        job.data.attemptId,
        err.message,
      );
    }
  }
}
