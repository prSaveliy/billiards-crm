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

  it('defaults COOKIE_SECURE to true in production with https URLs', () => {
    const env = validateEnv({
      ...baseEnv,
      NODE_ENV: 'production',
      APP_URL: 'https://api.billiard-crm.example',
      FRONTEND_URL: 'https://app.billiard-crm.example',
    });
    expect(env.COOKIE_SECURE).toBe(true);
  });

  it('rejects COOKIE_SECURE=false in production', () => {
    expect(() =>
      validateEnv({
        ...baseEnv,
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
        NODE_ENV: 'production',
        APP_URL: 'http://api.billiard-crm.example',
        FRONTEND_URL: 'http://app.billiard-crm.example',
      }),
    ).toThrow('APP_URL must use https:// in production');
  });
});
