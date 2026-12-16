export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');

export type NormalizedWebhookEventType =
  'charge.successful' | 'charge.failed' | 'charge.refunded' | 'ignored';

export type GatewaySessionStatus = 'OPEN' | 'SUCCEEDED' | 'FAILED' | 'EXPIRED';

export interface CreateCheckoutSessionInput {
  registrationId: string;
  tournamentName: string;
  amount: string;
  currency: string;
  customerEmail: string;
  expiresAt: Date;
  successUrl: string;
  cancelUrl: string;
  idempotencyKey: string;
}

export interface CheckoutSessionResult {
  providerSessionId: string;
  checkoutUrl: string;
  expiresAt: Date;
}

export interface RefundResult {
  providerRefundId: string;
  status: 'SUCCEEDED' | 'PENDING';
}

export interface NormalizedWebhookEvent {
  provider: string;
  providerEventId: string;
  eventType: NormalizedWebhookEventType;
  providerSessionId: string;
  providerChargeId?: string;
  amount: string;
  currency: string;
  failureReason?: string;
}

export class PaymentGatewayError extends Error {
  constructor(
    message: string,
    readonly isAmbiguousTimeout = false,
  ) {
    super(message);
    this.name = 'PaymentGatewayError';
  }
}

export interface PaymentGatewayPort {
  readonly providerName: string;
  readonly minSessionTtlMs: number;

  createCheckoutSession(
    input: CreateCheckoutSessionInput,
  ): Promise<CheckoutSessionResult>;

  expireCheckoutSession(providerSessionId: string): Promise<void>;

  refundCharge(
    providerChargeId: string,
    idempotencyKey: string,
  ): Promise<RefundResult>;

  getSessionStatus(providerSessionId: string): Promise<GatewaySessionStatus>;

  verifyAndParseWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): NormalizedWebhookEvent;
}
