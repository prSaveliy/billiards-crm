import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import {
  signStubWebhookPayload,
  STUB_SIGNATURE_HEADER,
  StubPaymentGatewayAdapter,
} from './stub-payment-gateway.adapter';

describe('StubPaymentGatewayAdapter', () => {
  const secret = 'test-webhook-secret-with-at-least-32-chars';
  const createAdapter = () =>
    new StubPaymentGatewayAdapter(
      {
        provider: 'stub',
        apiKey: '',
        webhookSecret: secret,
        holdTtlMinutes: 15,
        currency: 'UAH',
        reconcileEnabled: false,
      },
      {
        nodeEnv: 'test',
        port: 3000,
        appUrl: 'http://localhost:3000',
        frontendUrl: 'http://localhost:5173',
        corsOrigins: ['http://localhost:5173'],
      },
    );

  it('creates idempotent checkout sessions and expires them', async () => {
    const adapter = createAdapter();
    const expiresAt = new Date(Date.now() + 15 * 60_000);
    const input = {
      registrationId: 'reg-1',
      tournamentName: 'Kyiv Open',
      amount: '500.00',
      currency: 'UAH',
      customerEmail: 'p@club.local',
      expiresAt,
      successUrl: 'http://localhost:5173/success',
      cancelUrl: 'http://localhost:5173/cancel',
      idempotencyKey: 'checkout:reg-1:1:1',
    };

    const first = await adapter.createCheckoutSession(input);
    const second = await adapter.createCheckoutSession(input);

    expect(first.providerSessionId).toBe(second.providerSessionId);
    expect(first.checkoutUrl).toContain(first.providerSessionId);
    expect(await adapter.getSessionStatus(first.providerSessionId)).toBe(
      'OPEN',
    );

    await adapter.expireCheckoutSession(first.providerSessionId);
    expect(await adapter.getSessionStatus(first.providerSessionId)).toBe(
      'EXPIRED',
    );
  });

  it('processes idempotent refunds', async () => {
    const adapter = createAdapter();
    const first = await adapter.refundCharge('ch_1', 'refund:ch_1');
    const second = await adapter.refundCharge('ch_1', 'refund:ch_1');

    expect(first.status).toBe('SUCCEEDED');
    expect(first.providerRefundId).toBe(second.providerRefundId);
  });

  it('verifies valid HMAC webhook signatures and normalizes payload', () => {
    const adapter = createAdapter();
    const rawBody = Buffer.from(
      JSON.stringify({
        eventId: 'evt_1',
        eventType: 'charge.successful',
        sessionId: 'stub_cs_123',
        chargeId: 'ch_123',
        amount: 500,
        currency: 'uah',
      }),
    );
    const signature = signStubWebhookPayload(rawBody, secret);

    const event = adapter.verifyAndParseWebhook(rawBody, {
      [STUB_SIGNATURE_HEADER]: signature,
    });

    expect(event).toEqual({
      provider: 'stub',
      providerEventId: 'evt_1',
      eventType: 'charge.successful',
      providerSessionId: 'stub_cs_123',
      providerChargeId: 'ch_123',
      amount: '500.00',
      currency: 'UAH',
      failureReason: undefined,
    });
  });

  it('rejects missing, invalid, or stale webhook signatures with 401', () => {
    const adapter = createAdapter();
    const rawBody = Buffer.from(
      JSON.stringify({
        eventId: 'evt_1',
        eventType: 'charge.successful',
        sessionId: 'stub_cs_123',
        amount: '500.00',
        currency: 'UAH',
      }),
    );

    expect(() => adapter.verifyAndParseWebhook(rawBody, {})).toThrow(
      UnauthorizedException,
    );

    const wrongSig = signStubWebhookPayload(rawBody, 'wrong-secret');
    expect(() =>
      adapter.verifyAndParseWebhook(rawBody, {
        [STUB_SIGNATURE_HEADER]: wrongSig,
      }),
    ).toThrow(UnauthorizedException);

    const staleTimestamp = Math.floor(Date.now() / 1000) - 600;
    const staleSig = signStubWebhookPayload(rawBody, secret, staleTimestamp);
    expect(() =>
      adapter.verifyAndParseWebhook(rawBody, {
        [STUB_SIGNATURE_HEADER]: staleSig,
      }),
    ).toThrow(UnauthorizedException);
  });

  it('rejects malformed payload fields with 400', () => {
    const adapter = createAdapter();
    const rawBody = Buffer.from(
      JSON.stringify({
        eventId: 'evt_bad',
        eventType: 'unknown.event',
        sessionId: 'stub_cs_123',
        amount: '500.00',
        currency: 'UAH',
      }),
    );
    const sig = signStubWebhookPayload(rawBody, secret);

    expect(() =>
      adapter.verifyAndParseWebhook(rawBody, {
        [STUB_SIGNATURE_HEADER]: sig,
      }),
    ).toThrow(BadRequestException);
  });
});
