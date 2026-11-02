import type {
  DexScreenerPair,
  DexScreenerPairSummary,
} from './dexscreener.types';
import { selectBestPairSummaryForSlug } from './dexscreener.service';
import { DiscoveryCacheService } from 'snapshot/application/discovery-cache.service';
import { DiscoveryCacheRepository } from 'snapshot/infrastructure/discovery-cache.repository';

/**
 * 24-hour volume semantics (rick-compact-card §10.20.7 T3).
 *
 * `volume24h` is raw `pair.volume.h24` ONLY — never the
 * h24+h6+h1+m5 bucket-sum. The reference capture below is the
 * DOGEOWEEN pump.fun pair (mint `4knP…pump`, captured 2026-10-31):
 * `h24` 365.1 vs bucket-sum 382.12, which is exactly the delta Rick's
 * card showed (365.1) against our old serve (382.12).
 *
 * BOTH mappers must stay byte-parity (`toPairSummary` in
 * `dexscreener.service.ts` and `toSummaryFromTripwire` in
 * `discovery-cache.service.ts`), and the regression is pinned the
 * other way: a fixture whose ONLY volume is h6/h1/m5 must resolve
 * `null`, never the sum.
 */
const SLUG = 'solana';
const MINT = '4knPNtzr1KgN9G4AtJTyCUAXZkndqZGcMXX5Fu8cpump';

/** Verbatim DexScreener pair capture (2026-10-31). */
const DOGEOWEEN_PAIR: DexScreenerPair = {
  chainId: 'solana',
  dexId: 'pumpfun',
  url: 'https://dexscreener.com/solana/cegqp2nffkgpsbnx8vkpprxwv2e4qra7sltexeypltq3',
  pairAddress: 'Cegqp2NFfKGpsbnx8vKpPRxwV2E4QRa7SLTExEYpLTQ3',
  labels: [],
  baseToken: {
    address: MINT,
    name: 'DOGEOWEEN',
    symbol: 'DOGEOWEEN',
  },
  quoteToken: {
    address: 'DoGEV7LASBkQbibMc5k5vKnTZoMg423GpJ5QtJEGfm7R',
    name: 'Dogecoin',
    symbol: 'DOGE',
  },
  priceNative: '0.00004121',
  priceUsd: '0.000003119',
  txns: {
    m5: { buys: 0, sells: 0 },
    h1: { buys: 0, sells: 0 },
    h6: { buys: 0, sells: 3 },
    h24: { buys: 3, sells: 20 },
  },
  volume: { h24: 365.1, h6: 17.02, h1: 0, m5: 0 },
  priceChange: { h6: -0.82, h24: -11.43 },
  // The live capture carries no `liquidity` key; the type normalizes
  // an absent/null side to `null` (never a fake 0).
  liquidity: null,
  fdv: 3119.68,
  marketCap: 3119.68,
  pairCreatedAt: 1793447979000,
};

const viaServiceMapper = (input: DexScreenerPair): DexScreenerPairSummary => {
  const summary = selectBestPairSummaryForSlug([input], SLUG);
  if (summary === null) throw new Error('service mapper returned null');
  return summary;
};

const viaTripwireMapper = async (
  input: DexScreenerPair,
): Promise<DexScreenerPairSummary> => {
  const repo = new DiscoveryCacheRepository();
  await repo.save(SLUG, MINT, input.pairAddress, input.dexId);
  const service = new DiscoveryCacheService(repo, {
    getPairByAddress: async () => input,
  } as never);
  const summary = await service.resolveDiscovery(SLUG, MINT);
  if (summary === null) throw new Error('tripwire mapper returned null');
  return summary;
};

const MAPPERS: ReadonlyArray<
  [
    name: string,
    map: (input: DexScreenerPair) => Promise<DexScreenerPairSummary>,
  ]
> = [
  ['toPairSummary (service)', async (p) => viaServiceMapper(p)],
  ['toSummaryFromTripwire (discovery cache)', viaTripwireMapper],
];

describe.each(MAPPERS)('volume24h = raw volume.h24 — %s', (_name, map) => {
  it('serves h24 raw (365.1), never the 382.12 bucket-sum', async () => {
    const summary = await map(DOGEOWEEN_PAIR);
    expect(summary.volume24h).toBe(365.1);
    // Explicit regression pin: the four buckets sum to 382.12.
    const bucketSum = Object.values(DOGEOWEEN_PAIR.volume).reduce(
      (sum, v) => sum + v,
      0,
    );
    expect(bucketSum).toBeCloseTo(382.12, 10);
    expect(summary.volume24h).not.toBeCloseTo(bucketSum, 10);
  });

  it('stays raw when only the other buckets are present (null, no sum)', async () => {
    const summary = await map({
      ...DOGEOWEEN_PAIR,
      volume: { h6: 17.02, h1: 0, m5: 0 },
    });
    expect(summary.volume24h).toBeNull();
  });

  it('nulls a non-finite h24 instead of coercing it', async () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const summary = await map({
        ...DOGEOWEEN_PAIR,
        volume: { h24: bad, h6: 17.02 },
      });
      expect(summary.volume24h).toBeNull();
    }
  });

  it('keeps a real 0', async () => {
    const summary = await map({
      ...DOGEOWEEN_PAIR,
      volume: { h24: 0 },
    });
    expect(summary.volume24h).toBe(0);
  });
});

describe('24h volume parity across both mappers', () => {
  it('service and tripwire emit the same raw h24', async () => {
    const service = viaServiceMapper(DOGEOWEEN_PAIR);
    const tripwire = await viaTripwireMapper(DOGEOWEEN_PAIR);
    expect(tripwire.volume24h).toBe(service.volume24h);
  });
});
