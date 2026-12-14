import { Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { RedisThrottlerStorage } from './redis-throttler.storage';

describe('RedisThrottlerStorage', () => {
  let evalMock: jest.Mock;
  let quitMock: jest.Mock;
  let storage: RedisThrottlerStorage;

  beforeEach(() => {
    evalMock = jest.fn();
    quitMock = jest.fn().mockResolvedValue('OK');
    const mockRedis = {
      eval: evalMock,
      quit: quitMock,
      disconnect: jest.fn(),
    } as unknown as Redis;
    storage = new RedisThrottlerStorage(mockRedis);
  });

  it('returns non-blocked sliding window record when under limit', async () => {
    evalMock.mockResolvedValue([3, 45, 0, 0]);

    const record = await storage.increment('ip-1', 60_000, 10, 0, 'default');

    expect(record).toEqual({
      totalHits: 3,
      timeToExpire: 45,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
    expect(evalMock).toHaveBeenCalledTimes(1);
  });

  it('returns blocked record when limit is exceeded', async () => {
    evalMock.mockResolvedValue([6, 30, 1, 30]);

    const record = await storage.increment('ip-1', 60_000, 5, 0, 'default');

    expect(record).toEqual({
      totalHits: 6,
      timeToExpire: 30,
      isBlocked: true,
      timeToBlockExpire: 30,
    });
  });

  it('fails open and logs error when Redis is unavailable', async () => {
    const errorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    evalMock.mockRejectedValue(new Error('ECONNREFUSED'));

    const record = await storage.increment('ip-1', 60_000, 5, 0, 'default');

    expect(record).toEqual({
      totalHits: 0,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });
});
