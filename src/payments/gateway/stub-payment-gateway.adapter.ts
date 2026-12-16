import {
  BadRequestException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import * as crypto from 'node:crypto';
import { appConfig, paymentConfig } from '../../config';
import {
  CheckoutSessionResult,
  CreateCheckoutSessionInput,
  GatewaySessionStatus,
  NormalizedWebhookEvent,
  NormalizedWebhookEventType,
  PaymentGatewayPort,
  RefundResult,
} from './payment-gateway.port';

export const STUB_SIGNATURE_HEADER = 'x-stub-signature';
const REPLAY_WINDOW_SECONDS = 300;
const STUB_MIN_SESSION_TTL_MS = 15 * 60 * 1000;

interface StubSessionRecord {
  providerSessionId: string;
  checkoutUrl: string;
  expiresAt: Date;
  status: GatewaySessionStatus;
}

interface StubWebhookPayload {
  eventId?: unknown;
  eventType?: unknown;
  sessionId?: unknown;
  chargeId?: unknown;
  amount?: unknown;
  currency?: unknown;
  failureReason?: unknown;
}

const VALID_EVENT_TYPES: ReadonlySet<string> = new Set<string>([
  'charge.successful',
  'charge.failed',
  'charge.refunded',
]);

export function signStubWebhookPayload(
  rawBody: string | Buffer,
  secret: string,
  timestampSec = Math.floor(Date.now() / 1000),
): string {
  const payload =
    typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${timestampSec}.${payload}`)
    .digest('hex');
  return `t=${timestampSec},v1=${signature}`;
}

@Injectable()
export class StubPaymentGatewayAdapter implements PaymentGatewayPort {
  readonly providerName = 'stub';
  readonly minSessionTtlMs = STUB_MIN_SESSION_TTL_MS;

  private readonly sessionsById = new Map<string, StubSessionRecord>();
  private readonly sessionsByIdempotencyKey = new Map<
    string,
    StubSessionRecord
  >();
  private readonly refundsByIdempotencyKey = new Map<string, RefundResult>();
  private readonly webhookSecret: string;
  private readonly frontendUrl: string;

  constructor(
    @Inject(paymentConfig.KEY)
    payment: ConfigType<typeof paymentConfig>,
    @Inject(appConfig.KEY)
    app: ConfigType<typeof appConfig>,
  ) {
    this.webhookSecret = payment.webhookSecret;
    this.frontendUrl = app.frontendUrl.replace(/\/+$/, '');
  }

  createCheckoutSession(
    input: CreateCheckoutSessionInput,
  ): Promise<CheckoutSessionResult> {
    const existing = this.sessionsByIdempotencyKey.get(input.idempotencyKey);
    if (existing) {
      return Promise.resolve({
        providerSessionId: existing.providerSessionId,
        checkoutUrl: existing.checkoutUrl,
        expiresAt: existing.expiresAt,
      });
    }

    const providerSessionId = `stub_cs_${crypto.randomUUID().replace(/-/g, '')}`;
    const checkoutUrl = `${this.frontendUrl}/stub-checkout/${providerSessionId}`;
    const record: StubSessionRecord = {
      providerSessionId,
      checkoutUrl,
      expiresAt: input.expiresAt,
      status: 'OPEN',
    };

    this.sessionsById.set(providerSessionId, record);
    this.sessionsByIdempotencyKey.set(input.idempotencyKey, record);

    return Promise.resolve({
      providerSessionId,
      checkoutUrl,
      expiresAt: input.expiresAt,
    });
  }

  expireCheckoutSession(providerSessionId: string): Promise<void> {
    const record = this.sessionsById.get(providerSessionId);
    if (record && record.status === 'OPEN') {
      record.status = 'EXPIRED';
    }
    return Promise.resolve();
  }

  refundCharge(
    _providerChargeId: string,
    idempotencyKey: string,
  ): Promise<RefundResult> {
    const existing = this.refundsByIdempotencyKey.get(idempotencyKey);
    if (existing) {
      return Promise.resolve(existing);
    }

    const result: RefundResult = {
      providerRefundId: `stub_re_${crypto.randomUUID().replace(/-/g, '')}`,
      status: 'SUCCEEDED',
    };
    this.refundsByIdempotencyKey.set(idempotencyKey, result);
    return Promise.resolve(result);
  }

  getSessionStatus(providerSessionId: string): Promise<GatewaySessionStatus> {
    const record = this.sessionsById.get(providerSessionId);
    if (!record) {
      return Promise.resolve('EXPIRED');
    }
    if (record.status === 'OPEN' && record.expiresAt.getTime() <= Date.now()) {
      record.status = 'EXPIRED';
    }
    return Promise.resolve(record.status);
  }

  verifyAndParseWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): NormalizedWebhookEvent {
    const rawHeader = headers[STUB_SIGNATURE_HEADER];
    const headerValue = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    if (!headerValue) {
      throw new UnauthorizedException('Missing webhook signature header');
    }

    const parts = new Map<string, string>();
    for (const part of headerValue.split(',')) {
      const [key, value] = part.split('=');
      if (key && value) {
        parts.set(key.trim(), value.trim());
      }
    }

    const timestampStr = parts.get('t');
    const providedSig = parts.get('v1');
    if (!timestampStr || !providedSig) {
      throw new UnauthorizedException('Malformed webhook signature header');
    }

    const timestampSec = Number(timestampStr);
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      !Number.isInteger(timestampSec) ||
      Math.abs(nowSec - timestampSec) > REPLAY_WINDOW_SECONDS
    ) {
      throw new UnauthorizedException(
        'Webhook timestamp outside replay window',
      );
    }

    const expectedSig = crypto
      .createHmac('sha256', this.webhookSecret)
      .update(`${timestampSec}.${rawBody.toString('utf8')}`)
      .digest('hex');

    const providedBuf = Buffer.from(providedSig, 'hex');
    const expectedBuf = Buffer.from(expectedSig, 'hex');
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      throw new UnauthorizedException('Invalid webhook signature');
    }

    let parsed: StubWebhookPayload;
    try {
      parsed = JSON.parse(rawBody.toString('utf8')) as StubWebhookPayload;
    } catch {
      throw new BadRequestException('Invalid webhook JSON payload');
    }

    if (
      typeof parsed.eventId !== 'string' ||
      parsed.eventId.length === 0 ||
      typeof parsed.eventType !== 'string' ||
      !VALID_EVENT_TYPES.has(parsed.eventType) ||
      typeof parsed.sessionId !== 'string' ||
      parsed.sessionId.length === 0 ||
      (typeof parsed.amount !== 'string' &&
        typeof parsed.amount !== 'number') ||
      typeof parsed.currency !== 'string' ||
      parsed.currency.length !== 3
    ) {
      throw new BadRequestException(
        'Missing or invalid webhook payload fields',
      );
    }

    const numericAmount = Number(parsed.amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      throw new BadRequestException('Invalid webhook amount');
    }

    const eventType = parsed.eventType as NormalizedWebhookEventType;
    const session = this.sessionsById.get(parsed.sessionId);
    if (session) {
      if (eventType === 'charge.successful') {
        session.status = 'SUCCEEDED';
      } else if (eventType === 'charge.failed') {
        session.status = 'FAILED';
      }
    }

    return {
      provider: this.providerName,
      providerEventId: parsed.eventId,
      eventType,
      providerSessionId: parsed.sessionId,
      providerChargeId:
        typeof parsed.chargeId === 'string' && parsed.chargeId.length > 0
          ? parsed.chargeId
          : undefined,
      amount: numericAmount.toFixed(2),
      currency: parsed.currency.toUpperCase(),
      failureReason:
        typeof parsed.failureReason === 'string'
          ? parsed.failureReason
          : undefined,
    };
  }
}
