import { Logger, OnModuleDestroy } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import Redis from 'ioredis';
import * as crypto from 'node:crypto';

const SLIDING_WINDOW_LUA = `
local windowKey = KEYS[1]
local blockKey = KEYS[2]
local now = tonumber(ARGV[1])
local ttl = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local blockDuration = tonumber(ARGV[4])
local member = ARGV[5]

local blockPttl = redis.call('PTTL', blockKey)
if blockPttl > 0 then
  local windowPttl = redis.call('PTTL', windowKey)
  if windowPttl < 0 then windowPttl = ttl end
  return { limit + 1, math.ceil(windowPttl / 1000), 1, math.ceil(blockPttl / 1000) }
end

local windowStart = now - ttl
redis.call('ZREMRANGEBYSCORE', windowKey, 0, windowStart)
redis.call('ZADD', windowKey, now, member)
local hits = redis.call('ZCARD', windowKey)
redis.call('PEXPIRE', windowKey, ttl)

local oldest = redis.call('ZRANGE', windowKey, 0, 0, 'WITHSCORES')
local oldestTs = now
if oldest[2] then
  oldestTs = tonumber(oldest[2])
end
local remainingMs = math.max(0, (oldestTs + ttl) - now)
local timeToExpire = math.ceil(remainingMs / 1000)

if hits > limit then
  if blockDuration > 0 then
    redis.call('SET', blockKey, '1', 'PX', blockDuration)
    return { hits, timeToExpire, 1, math.ceil(blockDuration / 1000) }
  end
  return { hits, timeToExpire, 1, timeToExpire }
end

return { hits, timeToExpire, 0, 0 }
`;

export class RedisThrottlerStorage
  implements ThrottlerStorage, OnModuleDestroy
{
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  private readonly redis: Redis;

  constructor(redisOrUrl: string | Redis) {
    this.redis =
      typeof redisOrUrl === 'string'
        ? new Redis(redisOrUrl, {
            lazyConnect: true,
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
          })
        : redisOrUrl;
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const windowKey = `throttle:${throttlerName}:${key}`;
    const blockKey = `throttle:block:${throttlerName}:${key}`;
    const now = Date.now();
    const member = `${now}:${crypto.randomUUID()}`;

    try {
      const result = (await this.redis.eval(
        SLIDING_WINDOW_LUA,
        2,
        windowKey,
        blockKey,
        now,
        ttl,
        limit,
        blockDuration,
        member,
      )) as [number, number, number, number];

      return {
        totalHits: Number(result[0]),
        timeToExpire: Number(result[1]),
        isBlocked: Number(result[2]) === 1,
        timeToBlockExpire: Number(result[3]),
      };
    } catch (error) {
      this.logger.error({
        msg: 'Redis throttler storage error; failing open',
        key: windowKey,
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        totalHits: 0,
        timeToExpire: Math.ceil(ttl / 1000),
        isBlocked: false,
        timeToBlockExpire: 0,
      };
    }
  }
}
