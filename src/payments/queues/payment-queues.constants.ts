export const PAYMENT_HOLDS_QUEUE = 'payment-holds';
export const PAYMENT_REFUNDS_QUEUE = 'payment-refunds';
export const PAYMENT_RECONCILE_QUEUE = 'payment-reconcile';

export const HOLD_EXPIRED_JOB = 'registration-hold-expired';
export const AUTO_REFUND_JOB = 'auto-refund-payment';
export const RECONCILE_PAYMENTS_JOB = 'reconcile-payments';

export interface HoldExpiredJobData {
  registrationId: string;
  holdGeneration: number;
}

export interface AutoRefundJobData {
  attemptId: string;
  providerChargeId: string;
}
