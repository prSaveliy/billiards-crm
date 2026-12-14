process.env.NODE_ENV = 'test';
process.env.PORT = process.env.PORT ?? '3001';
process.env.APP_URL = process.env.APP_URL ?? 'http://localhost:3001';
process.env.FRONTEND_URL = process.env.FRONTEND_URL ?? 'http://localhost:5173';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://postgres:postgres@localhost:5432/testdb?schema=public';
process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
process.env.JWT_ACCESS_SECRET =
  process.env.JWT_ACCESS_SECRET ??
  'test-access-secret-key-at-least-32-characters-long';
process.env.JWT_REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET ??
  'test-refresh-secret-key-at-least-32-characters-long';
process.env.JWT_ACCESS_TTL = process.env.JWT_ACCESS_TTL ?? '15m';
process.env.JWT_REFRESH_TTL = process.env.JWT_REFRESH_TTL ?? '7d';
process.env.JWT_ISSUER = process.env.JWT_ISSUER ?? 'billiard-crm-api';
process.env.JWT_AUDIENCE = process.env.JWT_AUDIENCE ?? 'billiard-crm-client';
process.env.REFRESH_REUSE_GRACE_MS =
  process.env.REFRESH_REUSE_GRACE_MS ?? '5000';
process.env.COOKIE_SECURE = 'false';
process.env.TOKEN_CLEANUP_ENABLED = 'false';
process.env.BCRYPT_ROUNDS = '4';
process.env.SMTP_HOST = process.env.SMTP_HOST ?? 'localhost';
process.env.SMTP_PORT = process.env.SMTP_PORT ?? '1025';
process.env.SMTP_FROM = process.env.SMTP_FROM ?? 'noreply@billiard-crm.test';
