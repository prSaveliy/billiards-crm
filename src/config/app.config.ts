import { registerAs } from '@nestjs/config';
import { getValidatedEnv } from './env.validation';

export const appConfig = registerAs('app', () => {
  const env = getValidatedEnv();
  return {
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    appUrl: env.APP_URL,
    frontendUrl: env.FRONTEND_URL,
    corsOrigins: env.CORS_ORIGINS.split(',')
      .map(origin => origin.trim())
      .filter(Boolean),
  };
});
