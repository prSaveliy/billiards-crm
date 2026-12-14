import type { Job } from 'bullmq';
import { EmailJobData, EmailJobName } from './email-job.types';
import { EmailProcessor } from './email.processor';
import { MailerService } from './mailer.service';

describe('EmailProcessor', () => {
  let processor: EmailProcessor;
  let mailer: jest.Mocked<MailerService>;

  beforeEach(() => {
    mailer = {
      sendVerificationEmail: jest.fn().mockResolvedValue(undefined),
      sendPasswordResetEmail: jest.fn().mockResolvedValue(undefined),
      sendTournamentRegistrationEmail: jest.fn().mockResolvedValue(undefined),
      sendPaymentConfirmationEmail: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<MailerService>;

    processor = new EmailProcessor(mailer);
  });

  const makeJob = (
    name: EmailJobName,
    data: EmailJobData,
  ): Job<EmailJobData, void, EmailJobName> =>
    ({ id: 'job-1', name, data }) as unknown as Job<
      EmailJobData,
      void,
      EmailJobName
    >;

  it('routes verify-email jobs to sendVerificationEmail', async () => {
    await processor.process(
      makeJob('verify-email', { to: 'p@club.local', token: 'tok-1' }),
    );
    expect(mailer.sendVerificationEmail.mock.calls).toEqual([
      ['p@club.local', 'tok-1'],
    ]);
  });

  it('routes reset-password jobs to sendPasswordResetEmail', async () => {
    await processor.process(
      makeJob('reset-password', { to: 'p@club.local', token: 'tok-2' }),
    );
    expect(mailer.sendPasswordResetEmail.mock.calls).toEqual([
      ['p@club.local', 'tok-2'],
    ]);
  });

  it('routes tournament-registration jobs to sendTournamentRegistrationEmail', async () => {
    await processor.process(
      makeJob('tournament-registration', {
        to: 'p@club.local',
        tournamentName: 'Kyiv Open',
      }),
    );
    expect(mailer.sendTournamentRegistrationEmail.mock.calls).toEqual([
      ['p@club.local', 'Kyiv Open'],
    ]);
  });

  it('routes payment-confirmation jobs to sendPaymentConfirmationEmail', async () => {
    await processor.process(
      makeJob('payment-confirmation', {
        to: 'p@club.local',
        tournamentName: 'Kyiv Open',
        status: 'PAID',
      }),
    );
    expect(mailer.sendPaymentConfirmationEmail.mock.calls).toEqual([
      ['p@club.local', 'Kyiv Open', 'PAID'],
    ]);
  });
});
