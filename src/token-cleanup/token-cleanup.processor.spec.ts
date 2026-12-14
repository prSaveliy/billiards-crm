import { TokenCleanupProcessor } from './token-cleanup.processor';
import { TokenCleanupService } from './token-cleanup.service';

describe('TokenCleanupProcessor', () => {
  it('delegates job execution to TokenCleanupService.purgeExpired()', async () => {
    const purgeExpired = jest.fn().mockResolvedValue({
      deletedRefreshTokens: 2,
      deletedRefreshSessions: 1,
      deletedAuthTokens: 3,
    });
    const service = { purgeExpired } as unknown as TokenCleanupService;
    const processor = new TokenCleanupProcessor(service);

    await processor.process();

    expect(purgeExpired).toHaveBeenCalledTimes(1);
  });
});
