import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import Stripe from 'stripe';
import { paymentConfig } from '../../config';
import {
  CheckoutSessionResult,
  CreateCheckoutSessionInput,
  GatewaySessionStatus,
  NormalizedWebhookEvent,
  PaymentGatewayError,
  PaymentGatewayPort,
  RefundResult,
} from './payment-gateway.port';

export const STRIPE_SIGNATURE_HEADER = 'stripe-signature';
const STRIPE_MIN_SESSION_TTL_MS = 30 * 60 * 1000;
const STRIPE_MIN_EXPIRES_OFFSET_SEC = 30 * 60 + 5;
const STRIPE_MAX_EXPIRES_OFFSET_SEC = 24 * 60 * 60 - 60;

@Injectable()
export class StripePaymentGatewayAdapter implements PaymentGatewayPort {
  readonly providerName = 'stripe';
  readonly minSessionTtlMs = STRIPE_MIN_SESSION_TTL_MS;

  private client: Stripe | null = null;
  private readonly apiKey: string;
  private readonly webhookSecret: string;

  constructor(
    @Inject(paymentConfig.KEY)
    payment: ConfigType<typeof paymentConfig>,
  ) {
    this.apiKey = payment.apiKey;
    this.webhookSecret = payment.webhookSecret;
  }

  async createCheckoutSession(
    input: CreateCheckoutSessionInput,
  ): Promise<CheckoutSessionResult> {
    const stripe = this.getClient();
    const unitAmount = Math.round(Number(input.amount) * 100);
    const nowSec = Math.floor(Date.now() / 1000);
    const requestedSec = Math.floor(input.expiresAt.getTime() / 1000);
    const clampedExpiresAtSec = Math.min(
      Math.max(requestedSec, nowSec + STRIPE_MIN_EXPIRES_OFFSET_SEC),
      nowSec + STRIPE_MAX_EXPIRES_OFFSET_SEC,
    );

    try {
      const session = await stripe.checkout.sessions.create(
        {
          mode: 'payment',
          customer_email: input.customerEmail || undefined,
          client_reference_id: input.registrationId,
          expires_at: clampedExpiresAtSec,
          success_url: input.successUrl,
          cancel_url: input.cancelUrl,
          metadata: {
            registrationId: input.registrationId,
          },
          payment_intent_data: {
            metadata: {
              registrationId: input.registrationId,
            },
          },
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: input.currency.toLowerCase(),
                unit_amount: unitAmount,
                product_data: {
                  name: `Tournament entry: ${input.tournamentName}`,
                },
              },
            },
          ],
        },
        { idempotencyKey: input.idempotencyKey },
      );

      if (!session.url) {
        throw new PaymentGatewayError(
          'Stripe did not return a hosted checkout URL',
        );
      }

      return {
        providerSessionId: session.id,
        checkoutUrl: session.url,
        expiresAt: new Date(session.expires_at * 1000),
      };
    } catch (error) {
      if (error instanceof PaymentGatewayError) {
        throw error;
      }
      const isAmbiguous = error instanceof Stripe.errors.StripeConnectionError;
      throw new PaymentGatewayError(
        error instanceof Error ? error.message : String(error),
        isAmbiguous,
      );
    }
  }

  async expireCheckoutSession(providerSessionId: string): Promise<void> {
    const stripe = this.getClient();
    await stripe.checkout.sessions.expire(providerSessionId);
  }

  async refundCharge(
    providerChargeId: string,
    idempotencyKey: string,
  ): Promise<RefundResult> {
    const stripe = this.getClient();
    const params: Stripe.RefundCreateParams = providerChargeId.startsWith('pi_')
      ? { payment_intent: providerChargeId }
      : { charge: providerChargeId };

    const refund = await stripe.refunds.create(params, { idempotencyKey });
    return {
      providerRefundId: refund.id,
      status: refund.status === 'succeeded' ? 'SUCCEEDED' : 'PENDING',
    };
  }

  async getSessionStatus(
    providerSessionId: string,
  ): Promise<GatewaySessionStatus> {
    const stripe = this.getClient();
    const session = await stripe.checkout.sessions.retrieve(providerSessionId);

    if (session.payment_status === 'paid') {
      return 'SUCCEEDED';
    }
    if (session.status === 'expired') {
      return 'EXPIRED';
    }
    if (session.status === 'open') {
      return 'OPEN';
    }
    return 'FAILED';
  }

  verifyAndParseWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): NormalizedWebhookEvent {
    const rawHeader = headers[STRIPE_SIGNATURE_HEADER];
    const signature = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    if (!signature) {
      throw new UnauthorizedException('Missing stripe-signature header');
    }

    let event: Stripe.Event;
    try {
      event = Stripe.webhooks.constructEvent(
        rawBody,
        signature,
        this.webhookSecret,
      );
    } catch {
      throw new UnauthorizedException('Invalid Stripe webhook signature');
    }

    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const session = event.data.object;
        if (
          event.type === 'checkout.session.completed' &&
          session.payment_status !== 'paid'
        ) {
          return this.ignoredEvent(event.id);
        }

        const chargeId =
          typeof session.payment_intent === 'string'
            ? session.payment_intent
            : session.payment_intent?.id;

        return {
          provider: this.providerName,
          providerEventId: event.id,
          eventType: 'charge.successful',
          providerSessionId: session.id,
          providerChargeId: chargeId,
          amount: ((session.amount_total ?? 0) / 100).toFixed(2),
          currency: (session.currency ?? 'uah').toUpperCase(),
        };
      }

      case 'checkout.session.async_payment_failed':
      case 'checkout.session.expired': {
        const session = event.data.object;
        return {
          provider: this.providerName,
          providerEventId: event.id,
          eventType: 'charge.failed',
          providerSessionId: session.id,
          amount: ((session.amount_total ?? 0) / 100).toFixed(2),
          currency: (session.currency ?? 'uah').toUpperCase(),
          failureReason:
            event.type === 'checkout.session.expired'
              ? 'checkout_session_expired'
              : 'async_payment_failed',
        };
      }

      case 'charge.refunded': {
        const charge = event.data.object;
        const paymentIntentId =
          typeof charge.payment_intent === 'string'
            ? charge.payment_intent
            : charge.payment_intent?.id;

        return {
          provider: this.providerName,
          providerEventId: event.id,
          eventType: 'charge.refunded',
          providerSessionId: '',
          providerChargeId: paymentIntentId ?? charge.id,
          amount: ((charge.amount_refunded || charge.amount) / 100).toFixed(2),
          currency: charge.currency.toUpperCase(),
        };
      }

      default:
        return this.ignoredEvent(event.id);
    }
  }

  private ignoredEvent(providerEventId: string): NormalizedWebhookEvent {
    return {
      provider: this.providerName,
      providerEventId,
      eventType: 'ignored',
      providerSessionId: '',
      amount: '0.00',
      currency: 'UAH',
    };
  }

  private getClient(): Stripe {
    if (!this.client) {
      if (!this.apiKey) {
        throw new PaymentGatewayError('PAYMENT_API_KEY is not configured');
      }
      this.client = new Stripe(this.apiKey);
    }
    return this.client;
  }
}
