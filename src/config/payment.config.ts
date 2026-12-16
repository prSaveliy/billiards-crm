import { registerAs } from '@nestjs/config';
import { getValidatedEnv } from './env.validation';

export const paymentConfig = registerAs('payment', () => {
  const env = getValidatedEnv();
  return {
    provider: env.PAYMENT_PROVIDER,
    apiKey: env.PAYMENT_API_KEY,
    webhookSecret: env.PAYMENT_WEBHOOK_SECRET,
    holdTtlMinutes: env.PAYMENT_HOLD_TTL_MINUTES,
    currency: env.PAYMENT_CURRENCY,
    reconcileEnabled: env.PAYMENT_RECONCILE_ENABLED,
  };
});
