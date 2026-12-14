import { Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { EmailJobData, EmailJobName } from './email-job.types';
import { EmailQueueService } from './email-queue.service';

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
