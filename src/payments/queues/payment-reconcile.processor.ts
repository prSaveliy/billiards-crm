import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { PaymentsService } from '../payments.service';
import { PAYMENT_RECONCILE_QUEUE } from './payment-queues.constants';

@Processor(PAYMENT_RECONCILE_QUEUE, { concurrency: 1 })
export class PaymentReconcileProcessor extends WorkerHost {
  private readonly logger = new Logger(PaymentReconcileProcessor.name);

  constructor(private readonly paymentsService: PaymentsService) {
    super();
  }

  async process(): Promise<void> {
    const result = await this.paymentsService.reconcileStuckPayments();
    if (result.requeuedRefunds > 0 || result.expiredOpenAttempts > 0) {
      this.logger.log({
        msg: 'Payment reconciliation completed',
        ...result,
      });
    }
  }
}
