import { SnapshotHistoryRepository } from '../infrastructure/snapshot-history.repository';
import { SnapshotOhlcvDerivationService } from './snapshot-ohlcv-derivation.service';
import type { GeckoTerminalPoolResource } from 'provider/infrastructure/geckoterminal';

function poolResource(
  address: string,
  overrides: Partial<GeckoTerminalPoolResource['attributes']> = {},
): GeckoTerminalPoolResource {
  return {
    id: `solana_${address}`,
    type: 'pool',
    attributes: {
      address,
      reserve_in_usd: '50000',
      volume_usd: { h24: '10000', h1: '1000' },
      price_change_percentage: { h24: null, h1: null },
      transactions: { h1: { buys: 5, sells: 3 } },
      pool_created_at: '2026-10-01T00:00:00.000Z',
      ...overrides,
    },
    relationships: {
      base_token: { data: { id: 'solana_mint1', type: 'token' } },
      quote_token: { data: { id: 'solana_sol', type: 'token' } },
      dex: { data: { id: 'raydium', type: 'dex' } },
    },
  } as unknown as GeckoTerminalPoolResource;
}

describe('SnapshotOhlcvDerivationService', () => {
  it('short-circuits with zero calls when native change is present', async () => {
    const history = {
      saveSeeded: jest.fn(),
      findAnchorAt: jest.fn(),
    } as unknown as SnapshotHistoryRepository;
    const gecko = { getTokenPools: jest.fn(), getPoolOhlcv: jest.fn() };
    const birdeye = { getTokenOhlcv: jest.fn() };
    const service = new SnapshotOhlcvDerivationService(
      history,
      gecko as never,
      birdeye as never,
    );

    const res = await service.resolveDerivedChange24h(
      'solana',
      'mint1',
      5.5,
      { priceUsd: 1, totalSupply: 100, maxSupply: null },
      { key: 'solana:mint1', kind: 'token' },
    );
    expect(res).toEqual({
      change: null,
      seeded: 0,
      source: null,
      market: null,
    });
    expect(gecko.getTokenPools).not.toHaveBeenCalled();
    expect(birdeye.getTokenOhlcv).not.toHaveBeenCalled();
  });

  it('reuses geckoPoolsAttempted and early-returns fork-B native venue change without OHLC call', async () => {
    const history = {
      saveSeeded: jest.fn(),
      findAnchorAt: jest.fn(),
    } as unknown as SnapshotHistoryRepository;
    const gecko = {
      getTokenPools: jest.fn(),
      searchPools: jest.fn(),
      getPoolOhlcv: jest.fn(),
    };
    const service = new SnapshotOhlcvDerivationService(
      history,
      gecko as never,
      null,
    );
    const res = await service.resolveDerivedChange24h(
      'solana',
      'mint1',
      null,
      { priceUsd: 1, totalSupply: 100, maxSupply: null },
      { key: 'solana:mint1', kind: 'token' },
      {
        geckoPoolsAttempted: {
          status: 'ok',
          pools: [
            poolResource('pool1', {
              price_change_percentage: { h24: '22.5', h1: '1.0' },
            }),
          ],
        },
      },
    );
    expect(gecko.getTokenPools).not.toHaveBeenCalled();
    expect(gecko.getPoolOhlcv).not.toHaveBeenCalled();
    expect(res.change).toBe(22.5);
    expect(res.source).toBeNull();
    expect(res.market?.dexId).toBe('raydium');
  });

  it('falls back to Birdeye OHLC when Gecko has no pool and skips searchPools when fetcher missed', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const history = {
      saveSeeded: jest.fn(async (row: unknown) => row),
      findAnchorAt: jest.fn(async () => null),
    } as unknown as SnapshotHistoryRepository;
    const gecko = {
      getTokenPools: jest.fn(async () => []),
      searchPools: jest.fn(),
      getPoolOhlcv: jest.fn(),
    };
    const birdeye = {
      getTokenOhlcv: jest.fn(async () => [
        [nowSec - 86_400, 1, 1.2, 0.9, 1, 100],
        [nowSec - 3_600, 1, 1.6, 1, 1.5, 200],
      ]),
    };
    const service = new SnapshotOhlcvDerivationService(
      history,
      gecko as never,
      birdeye as never,
    );
    const res = await service.resolveDerivedChange24h(
      'solana',
      'mint1',
      null,
      { priceUsd: 1.5, totalSupply: 100, maxSupply: null },
      { key: 'solana:mint1', kind: 'token' },
      { geckoFetcherMissed: true },
    );
    expect(gecko.searchPools).not.toHaveBeenCalled();
    expect(birdeye.getTokenOhlcv).toHaveBeenCalledTimes(1);
    expect(res.source).toBe('birdeye-ohlcv');
    expect(res.change).toBeCloseTo(50, 5);
    expect(res.seeded).toBeGreaterThan(0);
  });

  it('prefers outright 24h history anchor over candle-pure change', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const history = {
      saveSeeded: jest.fn(async () => null),
      findAnchorAt: jest.fn(async () => ({ quote: { priceUsd: 2 } })),
    } as unknown as SnapshotHistoryRepository;
    const gecko = {
      getTokenPools: jest.fn(async () => [poolResource('pool1')]),
      getPoolOhlcv: jest.fn(async () => [
        [nowSec - 86_400, 1, 1.2, 0.9, 1, 100],
        [nowSec - 3_600, 1, 1.6, 1, 1.5, 200],
      ]),
    };
    const service = new SnapshotOhlcvDerivationService(
      history,
      gecko as never,
      null,
    );
    const res = await service.resolveDerivedChange24h(
      'solana',
      'mint1',
      null,
      { priceUsd: 3, totalSupply: 100, maxSupply: null },
      { key: 'solana:mint1', kind: 'token' },
    );
    expect(res.change).toBeCloseTo(50, 5);
    expect(res.source).toBe('geckoterminal-ohlcv');
  });
});
