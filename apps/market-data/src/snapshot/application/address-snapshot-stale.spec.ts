import { AddressSnapshotService } from './address-snapshot.service';
import { SnapshotFanoutPipelineService } from './snapshot-fanout-pipeline.service';
import { SnapshotTailEnrichmentService } from './snapshot-tail-enrichment.service';
import { SnapshotOhlcvDerivationService } from './snapshot-ohlcv-derivation.service';
import { SnapshotFdvAthService } from './snapshot-fdv-ath.service';
import { SnapshotReplayPersistenceService } from './snapshot-replay-persistence.service';
import { SnapshotFinalizerService } from './snapshot-finalizer.service';
import { SnapshotAggregatorService } from 'aggregators/application/snapshot-aggregator.service';
import { SnapshotHistoryRepository } from '../infrastructure/snapshot-history.repository';
import {
  emptySnapshotQuote,
  type QuoteFetcher,
} from '../domain/snapshot-quote.types';

const ADDRESS = 'So11111111111111111111111111111111111111112';
const KEY = `solana:${ADDRESS.toLowerCase()}`;

function failFetcher(name: string): QuoteFetcher {
  return {
    name,
    supportsChains: ['solana'],
    fetch: async () => {
      throw new Error('down');
    },
  };
}

function readyFetcher(): QuoteFetcher {
  return {
    name: 'dexscreener',
    supportsChains: ['solana'],
    fetch: async () => ({ symbol: 'WIF', name: 'dogwifhat', priceUsd: 1.5 }),
  };
}

interface CacheStub {
  get: jest.Mock;
  set: jest.Mock;
}

function buildService(
  fetchers: ReadonlyArray<QuoteFetcher>,
  cache: CacheStub | null,
  history: SnapshotHistoryRepository,
) {
  const catalog = {
    findById: async (id: string) => (id === 'solana' ? { id } : null),
  };
  const registry = {
    listProviders: () => [
      { name: 'dexscreener', supportsChains: ['solana'] },
      { name: 'geckoterminal', supportsChains: ['solana'] },
    ],
    recordSuccess: jest.fn(),
    recordFailure: jest.fn(),
  };
  const kinds = {
    detect: async () => 'token' as const,
  };
  const fanoutPipeline = new SnapshotFanoutPipelineService(
    registry as never,
    new SnapshotAggregatorService(),
    fetchers,
  );
  const tailEnrichment = new SnapshotTailEnrichmentService();
  const ohlcvDerivation = new SnapshotOhlcvDerivationService(history);
  const fdvAth = new SnapshotFdvAthService(history);
  const replayPersistence = new SnapshotReplayPersistenceService(history);
  const finalizer = new SnapshotFinalizerService(
    fanoutPipeline,
    tailEnrichment,
    ohlcvDerivation,
    fdvAth,
    replayPersistence,
  );
  const service = new AddressSnapshotService(
    catalog as never,
    kinds as never,
    fanoutPipeline,
    replayPersistence,
    finalizer,
    cache as never,
  );
  return { service, history };
}

async function seedReady(history: SnapshotHistoryRepository, key = KEY) {
  await history.save({
    key,
    chain: 'solana',
    address: ADDRESS.toLowerCase(),
    kind: 'token',
    status: 'ready',
    quote: {
      ...emptySnapshotQuote(),
      symbol: 'WIF',
      name: 'dogwifhat',
      priceUsd: 1.5,
    },
    sources: ['dexscreener'],
    providerErrors: {},
  });
}

const INPUT = { chain: 'solana', value: ADDRESS };

/**
 * Serve-stale floor (dexter plan todo 19b1, NO background refresh):
 * when the fan-out fails, the newest ready history row replays WITH
 * the stale bit — never cached, never re-persisted, so the next
 * request retries providers naturally. Over-bound rows and
 * pendings-only histories answer honest pending.
 */
describe('AddressSnapshotService (serve-stale floor, no background refresh)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('replays the newest ready row with the stale bit when providers fail', async () => {
    const cache: CacheStub = {
      get: jest.fn(async () => null),
      set: jest.fn(async () => undefined),
    };
    const history = new SnapshotHistoryRepository();
    await seedReady(history);
    const { service } = buildService(
      [failFetcher('dexscreener'), failFetcher('geckoterminal')],
      cache,
      history,
    );
    const snapshot = await service.getSnapshot(INPUT);
    expect(snapshot.status).toBe('ready');
    expect(snapshot.stale).toBe(true);
    expect(typeof snapshot.staleAsOf).toBe('string');
    expect(typeof snapshot.staleAgeMs).toBe('number');
    expect(snapshot.symbol).toBe('WIF');
    expect(snapshot.priceUsd).toBe(1.5);
    expect(snapshot.sources).toEqual(['dexscreener']);
  });

  it('neither caches nor re-persists a stale replay', async () => {
    const cache: CacheStub = {
      get: jest.fn(async () => null),
      set: jest.fn(async () => undefined),
    };
    const history = new SnapshotHistoryRepository();
    await seedReady(history);
    const { service } = buildService(
      [failFetcher('dexscreener'), failFetcher('geckoterminal')],
      cache,
      history,
    );
    await service.getSnapshot(INPUT);
    await service.getSnapshot(INPUT);
    expect(cache.set).not.toHaveBeenCalled();
    expect(await history.count()).toBe(1);
  });

  it('answers honest pending when the newest ready row is over the 24h bound', async () => {
    const cache: CacheStub = {
      get: jest.fn(async () => null),
      set: jest.fn(async () => undefined),
    };
    const history = new SnapshotHistoryRepository();
    await seedReady(history);
    const { service } = buildService(
      [failFetcher('dexscreener'), failFetcher('geckoterminal')],
      cache,
      history,
    );
    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now + 25 * 60 * 60 * 1000);
    const snapshot = await service.getSnapshot(INPUT);
    expect(snapshot.status).toBe('pending');
    expect(snapshot.stale).toBe(false);
    expect(snapshot.staleAsOf).toBeNull();
    expect(snapshot.staleAgeMs).toBeNull();
  });

  it('answers honest pending when history holds only pendings', async () => {
    const cache: CacheStub = {
      get: jest.fn(async () => null),
      set: jest.fn(async () => undefined),
    };
    const history = new SnapshotHistoryRepository();
    await history.save({
      key: KEY,
      chain: 'solana',
      address: ADDRESS.toLowerCase(),
      kind: 'token',
      status: 'pending',
      quote: emptySnapshotQuote(),
      sources: [],
      providerErrors: { dexscreener: 'down' },
    });
    const { service } = buildService(
      [failFetcher('dexscreener'), failFetcher('geckoterminal')],
      cache,
      history,
    );
    const snapshot = await service.getSnapshot(INPUT);
    expect(snapshot.status).toBe('pending');
    expect(snapshot.stale).toBe(false);
  });

  it('replays holderConcentration from the ready row untouched (jsonb passthrough)', async () => {
    const cache: CacheStub = {
      get: jest.fn(async () => null),
      set: jest.fn(async () => undefined),
    };
    const history = new SnapshotHistoryRepository();
    const concentration = {
      topPercents: [4.3, 3.3, 2.8, 2.3, 1.8],
      top10Percent: 20,
    };
    await history.save({
      key: KEY,
      chain: 'solana',
      address: ADDRESS.toLowerCase(),
      kind: 'token',
      status: 'ready',
      quote: {
        ...emptySnapshotQuote(),
        symbol: 'WIF',
        name: 'dogwifhat',
        priceUsd: 1.5,
        holderConcentration: concentration,
      },
      sources: ['dexscreener'],
      providerErrors: {},
    });
    const { service } = buildService(
      [failFetcher('dexscreener'), failFetcher('geckoterminal')],
      cache,
      history,
    );
    const snapshot = await service.getSnapshot(INPUT);
    expect(snapshot.stale).toBe(true);
    // Replay serves the row's object verbatim (no recalculation) —
    // same honesty treatment as every other number on the card.
    expect(snapshot.holderConcentration).toEqual(concentration);
    expect(cache.set).not.toHaveBeenCalled();
  });

  it('never replays a ready row stored under a different key', async () => {
    const cache: CacheStub = {
      get: jest.fn(async () => null),
      set: jest.fn(async () => undefined),
    };
    const history = new SnapshotHistoryRepository();
    await seedReady(history, 'solana:otheraddress');
    const { service } = buildService(
      [failFetcher('dexscreener'), failFetcher('geckoterminal')],
      cache,
      history,
    );
    const snapshot = await service.getSnapshot(INPUT);
    expect(snapshot.status).toBe('pending');
    expect(snapshot.stale).toBe(false);
  });

  it('never replays an identity-less ready token row on the serve-stale floor', async () => {
    const cache: CacheStub = {
      get: jest.fn(async () => null),
      set: jest.fn(async () => undefined),
    };
    const history = new SnapshotHistoryRepository();
    await history.save({
      key: KEY,
      chain: 'solana',
      address: ADDRESS.toLowerCase(),
      kind: 'token',
      status: 'ready',
      quote: {
        ...emptySnapshotQuote(),
        symbol: null,
        name: null,
        totalSupply: 1_000_000_000,
      },
      sources: ['evm-rpc'],
      providerErrors: {},
    });
    const { service } = buildService(
      [failFetcher('dexscreener'), failFetcher('geckoterminal')],
      cache,
      history,
    );
    const snapshot = await service.getSnapshot(INPUT);
    expect(snapshot.status).toBe('pending');
    expect(snapshot.stale).toBe(false);
    expect(cache.set).not.toHaveBeenCalled();
  });

  it('marks fresh snapshots stale:false with null as-of/age (and caches them)', async () => {
    const cache: CacheStub = {
      get: jest.fn(async () => null),
      set: jest.fn(async () => undefined),
    };
    const history = new SnapshotHistoryRepository();
    const { service } = buildService([readyFetcher()], cache, history);
    const snapshot = await service.getSnapshot(INPUT);
    expect(snapshot.status).toBe('ready');
    expect(snapshot.stale).toBe(false);
    expect(snapshot.staleAsOf).toBeNull();
    expect(snapshot.staleAgeMs).toBeNull();
    expect(cache.set).toHaveBeenCalledTimes(1);
  });
});
