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

export interface TestAppContext {
  app: INestApplication;
  prisma: PrismaService;
  mailer: InMemoryMailerSpy;
}

export async function createTestApp(
  options: { enableThrottling?: boolean } = {},
): Promise<TestAppContext> {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Refusing to start test app: NODE_ENV is not "test"');
  }

  const mailer = new InMemoryMailerSpy();

  const builder = Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(MailerService)
    .useValue(mailer);

  if (!options.enableThrottling) {
    builder
      .overrideProvider(ThrottlerGuard)
      .useValue({ canActivate: () => true });
  }

  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();

  const prisma = moduleRef.get(PrismaService);
  return { app, prisma, mailer };
}
