import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { paymentConfig } from '../config';
import { MailerModule } from '../mailer/mailer.module';
import { PrismaModule } from '../prisma/prisma.module';
import {
  PAYMENT_GATEWAY,
  PaymentGatewayPort,
} from './gateway/payment-gateway.port';
import { StripePaymentGatewayAdapter } from './gateway/stripe-payment-gateway.adapter';
import { StubPaymentGatewayAdapter } from './gateway/stub-payment-gateway.adapter';
import { PaymentsRepository } from './payments.repository';
import { PaymentsService } from './payments.service';
import { PaymentHoldProcessor } from './queues/payment-hold.processor';
import { PaymentQueueService } from './queues/payment-queue.service';
import {
  PAYMENT_HOLDS_QUEUE,
  PAYMENT_RECONCILE_QUEUE,
  PAYMENT_REFUNDS_QUEUE,
} from './queues/payment-queues.constants';
import { PaymentReconcileProcessor } from './queues/payment-reconcile.processor';
import { PaymentRefundProcessor } from './queues/payment-refund.processor';
import { WebhooksController } from './webhooks.controller';

const isTestEnv = process.env.NODE_ENV === 'test';

@Module({
  imports: isTestEnv
    ? [PrismaModule, MailerModule]
    : [
        PrismaModule,
        MailerModule,
        BullModule.registerQueue(
          { name: PAYMENT_HOLDS_QUEUE },
          { name: PAYMENT_REFUNDS_QUEUE },
          { name: PAYMENT_RECONCILE_QUEUE },
        ),
      ],
  controllers: [WebhooksController],
  providers: [
    PaymentsRepository,
    PaymentQueueService,
    StubPaymentGatewayAdapter,
    StripePaymentGatewayAdapter,
    {
      provide: PAYMENT_GATEWAY,
      inject: [
        paymentConfig.KEY,
        StubPaymentGatewayAdapter,
        StripePaymentGatewayAdapter,
      ],
      useFactory: (
        cfg: ConfigType<typeof paymentConfig>,
        stub: StubPaymentGatewayAdapter,
        stripe: StripePaymentGatewayAdapter,
      ): PaymentGatewayPort => {
        switch (cfg.provider) {
          case 'stub':
            return stub;
          case 'stripe':
            return stripe;
          default:
            throw new Error(
              `Payment provider "${cfg.provider}" adapter is not yet registered`,
            );
        }
      },
    },
    PaymentsService,
    ...(isTestEnv
      ? []
      : [
          PaymentHoldProcessor,
          PaymentRefundProcessor,
          PaymentReconcileProcessor,
        ]),
  ],
  exports: [PaymentsService, PAYMENT_GATEWAY],
})
export class PaymentsModule {}
