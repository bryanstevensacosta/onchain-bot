import { SnapshotAggregatorService } from 'aggregators/application/snapshot-aggregator.service';
import { CircuitBreakerService } from 'shared/infrastructure/rate-limiter/application/circuit-breaker.service';
import {
  SnapshotFanoutPipelineService,
  snapshotBreakerKey,
} from './snapshot-fanout-pipeline.service';

describe('SnapshotFanoutPipelineService', () => {
  it('applies policy ordering, governor shedding, and breaker gating', () => {
    const providers = {
      listProviders: () => [
        { name: 'dexscreener', supportsChains: ['solana'] },
        { name: 'birdeye', supportsChains: ['solana'] },
      ],
      recordSuccess: jest.fn(),
      recordFailure: jest.fn(),
    };
    const fetchers = [
      { name: 'birdeye', supportsChains: ['solana'], fetch: async () => null },
      {
        name: 'dexscreener',
        supportsChains: ['solana'],
        fetch: async () => null,
      },
    ];
    const policy = {
      orderFetchers: jest.fn((list) => [...list].reverse()),
    };
    const governor = {
      evaluate: jest.fn(() => ({ level: 1, skipTiers: [2] })),
      observe: jest.fn(),
    };
    const service = new SnapshotFanoutPipelineService(
      providers as never,
      new SnapshotAggregatorService(),
      fetchers,
      null,
      policy,
      null,
      governor as never,
    );

    const prepared = service.prepareFetcherChain('token', 'solana', 'mint1');
    expect(policy.orderFetchers).toHaveBeenCalledTimes(1);
    expect(governor.evaluate).toHaveBeenCalledTimes(1);
    expect(prepared.breakerAdmitted).toEqual(['dexscreener']);
    expect(prepared.shedCount).toBe(1);
    expect(prepared.governor?.key).toBe('governor:shed-tier-2');
  });

  it('closes half-open breaker on both contribution-success and idle-success', () => {
    const breaker = new CircuitBreakerService();
    const keyDex = snapshotBreakerKey('dexscreener');
    const keyGecko = snapshotBreakerKey('geckoterminal');
    for (let i = 0; i < 5; i += 1) {
      breaker.recordFailure(keyDex);
      breaker.recordFailure(keyGecko);
    }
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    expect(breaker.canExecute(keyDex)).toBe(true);
    expect(breaker.canExecute(keyGecko)).toBe(true);
    expect(breaker.getState(keyDex)).toBe('half-open');
    expect(breaker.getState(keyGecko)).toBe('half-open');

    const providers = {
      listProviders: () => [
        { name: 'dexscreener', supportsChains: ['solana'] },
        { name: 'geckoterminal', supportsChains: ['solana'] },
      ],
      recordSuccess: jest.fn(),
      recordFailure: jest.fn(),
    };
    const service = new SnapshotFanoutPipelineService(
      providers as never,
      new SnapshotAggregatorService(),
      [],
      null,
      null,
      breaker,
      null,
    );

    service.recordProviderTelemetry({
      sources: ['dexscreener'],
      outcomeErrors: {},
      breakerAdmitted: ['dexscreener', 'geckoterminal'],
      outcomeIsAggregate: true,
    });
    expect(breaker.getState(keyDex)).toBe('closed');
    expect(breaker.getState(keyGecko)).toBe('closed');
    expect(providers.recordSuccess).toHaveBeenCalledWith('dexscreener', 0);
    nowSpy.mockRestore();
  });

  it('never throws from observeGovernor even if governor fails', () => {
    const providers = {
      listProviders: () => [],
      recordSuccess: jest.fn(),
      recordFailure: jest.fn(),
    };
    const governor = {
      evaluate: jest.fn(() => ({ level: 0, skipTiers: [] })),
      observe: jest.fn(() => {
        throw new Error('boom');
      }),
    };
    const service = new SnapshotFanoutPipelineService(
      providers as never,
      new SnapshotAggregatorService(),
      [],
      null,
      null,
      null,
      governor as never,
    );
    expect(() => service.observeGovernor({ birdeye: '429' })).not.toThrow();
  });
});
