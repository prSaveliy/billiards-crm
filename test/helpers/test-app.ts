import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { MailerService } from '../../src/mailer/mailer.service';
import { PrismaService } from '../../src/prisma/prisma.service';

export interface SentEmail {
  type: 'verification' | 'password-reset' | 'registration' | 'payment';
  to: string;
  token?: string;
  tournamentName?: string;
  status?: string;
}

export class InMemoryMailerSpy {
  readonly sent: SentEmail[] = [];

  clear(): void {
    this.sent.length = 0;
  }

  sendVerificationEmail(to: string, token: string): Promise<void> {
    this.sent.push({ type: 'verification', to, token });
    return Promise.resolve();
  }

  sendPasswordResetEmail(to: string, token: string): Promise<void> {
    this.sent.push({ type: 'password-reset', to, token });
    return Promise.resolve();
  }

  sendTournamentRegistrationEmail(
    to: string,
    tournamentName: string,
  ): Promise<void> {
    this.sent.push({ type: 'registration', to, tournamentName });
    return Promise.resolve();
  }

  sendPaymentConfirmationEmail(
    to: string,
    tournamentName: string,
    status: string,
  ): Promise<void> {
    this.sent.push({ type: 'payment', to, tournamentName, status });
    return Promise.resolve();
  }
}

export function applyTestEnv(): void {
  process.env.NODE_ENV = 'test';
  process.env.PORT = process.env.PORT ?? '3001';
  process.env.APP_URL = process.env.APP_URL ?? 'http://localhost:3001';
  process.env.DATABASE_URL =
    process.env.TEST_DATABASE_URL ??
    'postgresql://postgres:postgres@localhost:5432/testdb?schema=public';
  process.env.JWT_ACCESS_SECRET =
    'test-access-secret-key-at-least-32-characters-long';
  process.env.JWT_REFRESH_SECRET =
    'test-refresh-secret-key-at-least-32-characters-long';
  process.env.JWT_ACCESS_TTL = '15m';
  process.env.JWT_REFRESH_TTL = '7d';
  process.env.COOKIE_SECURE = 'false';
  process.env.BCRYPT_ROUNDS = '4';
  process.env.SMTP_HOST = 'localhost';
  process.env.SMTP_PORT = '1025';
  process.env.SMTP_FROM = 'noreply@billiard-crm.test';
}

export interface TestAppContext {
  app: INestApplication;
  prisma: PrismaService;
  mailer: InMemoryMailerSpy;
}

export async function createTestApp(): Promise<TestAppContext> {
  applyTestEnv();

  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Refusing to start test app: NODE_ENV is not "test"');
  }

  const mailer = new InMemoryMailerSpy();

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(MailerService)
    .useValue(mailer)
    .overrideProvider(ThrottlerGuard)
    .useValue({ canActivate: () => true })
    .compile();

  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();

  const prisma = moduleRef.get(PrismaService);
  return { app, prisma, mailer };
}
