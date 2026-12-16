import { UnauthorizedException } from '@nestjs/common';
import Stripe from 'stripe';
import {
  STRIPE_SIGNATURE_HEADER,
  StripePaymentGatewayAdapter,
} from './stripe-payment-gateway.adapter';

describe('StripePaymentGatewayAdapter', () => {
  const webhookSecret = 'whsec_test_secret_with_at_least_32_characters';
  const createAdapter = () =>
    new StripePaymentGatewayAdapter({
      provider: 'stripe',
      apiKey: 'sk_test_dummy_key',
      webhookSecret,
      holdTtlMinutes: 30,
      currency: 'UAH',
      reconcileEnabled: false,
    });

  function signStripeEvent(payload: Record<string, unknown>): {
    rawBody: Buffer;
    header: string;
  } {
    const rawStr = JSON.stringify(payload);
    const header = Stripe.webhooks.generateTestHeaderString({
      payload: rawStr,
      secret: webhookSecret,
    });
    return { rawBody: Buffer.from(rawStr), header };
  }

  it('exposes providerName "stripe" and 30-minute minimum session TTL', () => {
    const adapter = createAdapter();
    expect(adapter.providerName).toBe('stripe');
    expect(adapter.minSessionTtlMs).toBe(30 * 60 * 1000);
  });

  it('verifies and normalizes checkout.session.completed (paid) events', () => {
    const adapter = createAdapter();
    const { rawBody, header } = signStripeEvent({
      id: 'evt_test_1',
      object: 'event',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_123',
          object: 'checkout.session',
          payment_status: 'paid',
          payment_intent: 'pi_test_999',
          amount_total: 50000,
          currency: 'uah',
        },
      },
    });

    const normalized = adapter.verifyAndParseWebhook(rawBody, {
      [STRIPE_SIGNATURE_HEADER]: header,
    });

    expect(normalized).toEqual({
      provider: 'stripe',
      providerEventId: 'evt_test_1',
      eventType: 'charge.successful',
      providerSessionId: 'cs_test_123',
      providerChargeId: 'pi_test_999',
      amount: '500.00',
      currency: 'UAH',
    });
  });

  it('normalizes checkout.session.expired to charge.failed', () => {
    const adapter = createAdapter();
    const { rawBody, header } = signStripeEvent({
      id: 'evt_exp_1',
      object: 'event',
      type: 'checkout.session.expired',
      data: {
        object: {
          id: 'cs_test_exp',
          object: 'checkout.session',
          amount_total: 25000,
          currency: 'usd',
        },
      },
    });

    const normalized = adapter.verifyAndParseWebhook(rawBody, {
      [STRIPE_SIGNATURE_HEADER]: header,
    });

    expect(normalized).toEqual({
      provider: 'stripe',
      providerEventId: 'evt_exp_1',
      eventType: 'charge.failed',
      providerSessionId: 'cs_test_exp',
      amount: '250.00',
      currency: 'USD',
      failureReason: 'checkout_session_expired',
    });
  });

  it('normalizes charge.refunded using payment_intent as providerChargeId', () => {
    const adapter = createAdapter();
    const { rawBody, header } = signStripeEvent({
      id: 'evt_ref_1',
      object: 'event',
      type: 'charge.refunded',
      data: {
        object: {
          id: 'ch_test_1',
          object: 'charge',
          payment_intent: 'pi_test_999',
          amount: 50000,
          amount_refunded: 50000,
          currency: 'uah',
        },
      },
    });

    const normalized = adapter.verifyAndParseWebhook(rawBody, {
      [STRIPE_SIGNATURE_HEADER]: header,
    });

    expect(normalized).toEqual({
      provider: 'stripe',
      providerEventId: 'evt_ref_1',
      eventType: 'charge.refunded',
      providerSessionId: '',
      providerChargeId: 'pi_test_999',
      amount: '500.00',
      currency: 'UAH',
    });
  });

  it('returns eventType "ignored" for non-actionable Stripe events like payment_intent.created', () => {
    const adapter = createAdapter();
    const { rawBody, header } = signStripeEvent({
      id: 'evt_pi_created',
      object: 'event',
      type: 'payment_intent.created',
      data: { object: { id: 'pi_1', object: 'payment_intent' } },
    });

    const normalized = adapter.verifyAndParseWebhook(rawBody, {
      [STRIPE_SIGNATURE_HEADER]: header,
    });

    expect(normalized.eventType).toBe('ignored');
    expect(normalized.providerEventId).toBe('evt_pi_created');
  });

  it('rejects missing or invalid stripe-signature headers with 401', () => {
    const adapter = createAdapter();
    const rawBody = Buffer.from(JSON.stringify({ id: 'evt_bad' }));

    expect(() => adapter.verifyAndParseWebhook(rawBody, {})).toThrow(
      UnauthorizedException,
    );

    expect(() =>
      adapter.verifyAndParseWebhook(rawBody, {
        [STRIPE_SIGNATURE_HEADER]: 't=12345,v1=deadbeef',
      }),
    ).toThrow(UnauthorizedException);
  });
});
