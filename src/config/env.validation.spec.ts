import { validateEnv } from './env.validation';

describe('validateEnv', () => {
  const baseEnv: Record<string, string> = {
    DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/billiard_crm',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
  };

  it('defaults COOKIE_SECURE to false in development', () => {
    const env = validateEnv({ ...baseEnv, NODE_ENV: 'development' });
    expect(env.COOKIE_SECURE).toBe(false);
    expect(env.JWT_ISSUER).toBe('billiard-crm-api');
    expect(env.JWT_AUDIENCE).toBe('billiard-crm-client');
  });

  const prodPaymentEnv: Record<string, string> = {
    PAYMENT_PROVIDER: 'stripe',
    PAYMENT_API_KEY: 'sk_live_example_key',
    PAYMENT_WEBHOOK_SECRET: 'w'.repeat(32),
  };

  it('defaults COOKIE_SECURE to true in production with https URLs', () => {
    const env = validateEnv({
      ...baseEnv,
      ...prodPaymentEnv,
      NODE_ENV: 'production',
      APP_URL: 'https://api.billiard-crm.example',
      FRONTEND_URL: 'https://app.billiard-crm.example',
    });
    expect(env.COOKIE_SECURE).toBe(true);
    expect(env.PAYMENT_PROVIDER).toBe('stripe');
  });

  it('rejects COOKIE_SECURE=false in production', () => {
    expect(() =>
      validateEnv({
        ...baseEnv,
        ...prodPaymentEnv,
        NODE_ENV: 'production',
        COOKIE_SECURE: 'false',
        APP_URL: 'https://api.billiard-crm.example',
        FRONTEND_URL: 'https://app.billiard-crm.example',
      }),
    ).toThrow('COOKIE_SECURE must be true in production');
  });

  it('rejects non-HTTPS APP_URL and FRONTEND_URL in production', () => {
    expect(() =>
      validateEnv({
        ...baseEnv,
        ...prodPaymentEnv,
        NODE_ENV: 'production',
        APP_URL: 'http://api.billiard-crm.example',
        FRONTEND_URL: 'http://app.billiard-crm.example',
      }),
    ).toThrow('APP_URL must use https:// in production');
  });

  it('rejects stub payment provider in production', () => {
    expect(() =>
      validateEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        APP_URL: 'https://api.billiard-crm.example',
        FRONTEND_URL: 'https://app.billiard-crm.example',
      }),
    ).toThrow('PAYMENT_PROVIDER cannot be stub in production');
  });

  it('requires PAYMENT_API_KEY and 32-char webhook secret for non-stub providers', () => {
    expect(() =>
      validateEnv({
        ...baseEnv,
        NODE_ENV: 'development',
        PAYMENT_PROVIDER: 'stripe',
        PAYMENT_API_KEY: '',
        PAYMENT_WEBHOOK_SECRET: 'short',
      }),
    ).toThrow('PAYMENT_API_KEY is required when PAYMENT_PROVIDER is not stub');
  });
});
