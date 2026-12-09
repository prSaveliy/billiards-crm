import { appConfig } from './app.config';
import { authConfig } from './auth.config';
import { databaseConfig } from './database.config';
import { mailerConfig } from './mailer.config';

export { appConfig, authConfig, databaseConfig, mailerConfig };

export const configLoaders = [
  appConfig,
  databaseConfig,
  authConfig,
  mailerConfig,
];
