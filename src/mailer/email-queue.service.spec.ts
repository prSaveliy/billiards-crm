import { Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { EmailJobData, EmailJobName } from './email-job.types';
import { EMAIL_DEDUP_TTL_MS, EmailQueueService } from './email-queue.service';

describe('EmailQueueService', () => {
  it('enqueues verification email job', async () => {
    const addMock = jest.fn().mockResolvedValue(undefined);
    const queue = { add: addMock } as unknown as Queue<
      EmailJobData,
      void,
      EmailJobName
    >;
    const service = new EmailQueueService(queue);

    await service.enqueueVerificationEmail('p@club.local', 'tok-1');

    expect(addMock).toHaveBeenCalledWith('verify-email', {
      to: 'p@club.local',
      token: 'tok-1',
    });
  });

  it('passes BullMQ deduplication options for tournament registration and payment emails', async () => {
    const addMock = jest.fn().mockResolvedValue(undefined);
    const queue = { add: addMock } as unknown as Queue<
      EmailJobData,
      void,
      EmailJobName
    >;
    const service = new EmailQueueService(queue);

    await service.enqueueTournamentRegistrationEmail(
      'p@club.local',
      'Kyiv Open',
      'reg-1',
    );
    await service.enqueuePaymentConfirmationEmail(
      'p@club.local',
      'Kyiv Open',
      'PAID',
      'reg-1',
    );
    await service.enqueueSessionExpiredEmail(
      'p@club.local',
      'Kyiv Open',
      'reg-1',
      2,
    );

    expect(addMock).toHaveBeenNthCalledWith(
      1,
      'tournament-registration',
      { to: 'p@club.local', tournamentName: 'Kyiv Open' },
      {
        deduplication: {
          id: 'tournament-registration:reg-1',
          ttl: EMAIL_DEDUP_TTL_MS,
        },
      },
    );
    expect(addMock).toHaveBeenNthCalledWith(
      2,
      'payment-confirmation',
      { to: 'p@club.local', tournamentName: 'Kyiv Open', status: 'PAID' },
      {
        deduplication: {
          id: 'payment-confirmation:reg-1:PAID',
          ttl: EMAIL_DEDUP_TTL_MS,
        },
      },
    );
    expect(addMock).toHaveBeenNthCalledWith(
      3,
      'session-expired',
      { to: 'p@club.local', tournamentName: 'Kyiv Open' },
      {
        deduplication: {
          id: 'session-expired:reg-1:2',
          ttl: EMAIL_DEDUP_TTL_MS,
        },
      },
    );
  });

  it('logs and swallows Redis errors so HTTP callers do not fail with 500', async () => {
    const addMock = jest.fn().mockRejectedValue(new Error('Redis down'));
    const queue = { add: addMock } as unknown as Queue<
      EmailJobData,
      void,
      EmailJobName
    >;
    const errorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const service = new EmailQueueService(queue);

    await expect(
      service.enqueuePasswordResetEmail('p@club.local', 'tok-2'),
    ).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });
});
