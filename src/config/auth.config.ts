import { registerAs } from '@nestjs/config';
import { getValidatedEnv } from './env.validation';

export const authConfig = registerAs('auth', () => {
  const env = getValidatedEnv();
  return {
    accessSecret: env.JWT_ACCESS_SECRET,
    refreshSecret: env.JWT_REFRESH_SECRET,
    accessTtl: env.JWT_ACCESS_TTL,
    refreshTtl: env.JWT_REFRESH_TTL,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    refreshReuseGraceMs: env.REFRESH_REUSE_GRACE_MS,
    cookieSecure: env.COOKIE_SECURE,
    tokenCleanupEnabled: env.TOKEN_CLEANUP_ENABLED,
    bcryptRounds: env.BCRYPT_ROUNDS,
  };
});
