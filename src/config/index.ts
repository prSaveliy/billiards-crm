import { appConfig } from './app.config';
import { authConfig } from './auth.config';
import { databaseConfig } from './database.config';
import { mailerConfig } from './mailer.config';
import { paymentConfig } from './payment.config';
import { redisConfig } from './redis.config';

export {
  appConfig,
  authConfig,
  databaseConfig,
  mailerConfig,
  paymentConfig,
  redisConfig,
};

export const configLoaders = [
  appConfig,
  databaseConfig,
  authConfig,
  mailerConfig,
  paymentConfig,
  redisConfig,
];
