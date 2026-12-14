import { registerAs } from '@nestjs/config';

export const authConfig = registerAs('auth', () => ({
  accessSecret: process.env.JWT_ACCESS_SECRET ?? '',
  refreshSecret: process.env.JWT_REFRESH_SECRET ?? '',
  accessTtl: process.env.JWT_ACCESS_TTL ?? '15m',
  refreshTtl: process.env.JWT_REFRESH_TTL ?? '7d',
  refreshReuseGraceMs: Number(process.env.REFRESH_REUSE_GRACE_MS ?? 5000),
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS ?? 12),
}));
