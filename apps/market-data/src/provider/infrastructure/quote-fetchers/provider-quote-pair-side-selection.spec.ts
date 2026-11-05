import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { DexScreenerService } from 'provider/infrastructure/dexscreener';
import {
  DEXSCREENER_CONFIG,
  type DexScreenerConfig,
} from 'provider/infrastructure/dexscreener/dexscreener.config';
import type { DexScreenerPair } from 'provider/infrastructure/dexscreener/dexscreener.types';
import { buildProviderQuoteFetchers } from 'provider/infrastructure/quote-fetchers/provider-quote.fetchers';

/**
 * Base-side preference + quote-side withholding (`rick-compact-card`
 * §10.20.13, option C).
 *
 * `priceUsd`, `fdv`, `marketCap` and `priceChange` are properties of the
 * pair's BASE token. The pre-fix pick was pure best-liquidity, ignoring
 * the side, so a quote-side pool served ANOTHER token's market numbers
 * under the requested address. Measured on the live `:4010` build
 * (2026-11-04, USDC mint `EPjFWdd5…`): a fresh serve returned
 * `priceUsd 0.2572`, `fdvUsd 2.21B`, `marketCapUsd 18.16B` — USDC trades
 * at ~1.0, and the only DexScreener pair for that mint quotes it
 * (`base` = the other token).
 *
 * Two rules pinned here:
 *   1. SELECTION prefers a base-side pair; only when none exists does it
 *      fall back to the overall best-liquidity pair (so stables/majors
 *      keep their block instead of disappearing).
 *   2. WITHHOLDING: on a quote-side pick the price-derived fields are
 *      `null`; the pair-level facts (liquidity, volume, txns) still
 *      serve — they describe the pool, not one of its tokens.
 */
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const PUMP = 'pumpCmXweJgJGVT4V9M9tB6VsWTxMTZQV5PiHfVPWU5';
const WIF = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm';

function pair(overrides: Partial<DexScreenerPair> = {}): DexScreenerPair {
  return {
    chainId: 'solana',
    dexId: 'raydium',
    url: 'https://dexscreener.com/solana/pair',
    pairAddress: 'pair1',
    labels: [],
    baseToken: { address: PUMP, name: 'Pump', symbol: 'PUMP' },
    quoteToken: { address: USDC, name: 'USD Coin', symbol: 'USDC' },
    priceNative: '1000',
    priceUsd: '0.9998',
    txns: { h24: { buys: 10, sells: 9 } },
    volume: { h24: 5000 },
    priceChange: { h24: 0.1 },
    liquidity: { usd: 250_000, base: 1, quote: 1 },
    fdv: 1_000_000,
    marketCap: 999_000,
    pairCreatedAt: null,
    ...overrides,
  };
}

async function realService(): Promise<DexScreenerService> {
  const module = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true })],
    providers: [
      DexScreenerService,
      { provide: DEXSCREENER_CONFIG, useValue: {} as DexScreenerConfig },
    ],
  }).compile();
  return module.get(DexScreenerService);
}

describe('base-side preference in the discovery pick (§10.20.13)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('prefers a SHALLOWER base-side pair over a deeper quote-side pool', async () => {
    const service = await realService();
    jest.spyOn(service, 'getPairsByChain').mockResolvedValue([
      // Deeper, but our mint is the QUOTE side: its base token owns
      // priceUsd/fdv/marketCap.
      pair({
        pairAddress: 'deepQuoteSide',
        baseToken: { address: WIF, name: 'dogwifhat', symbol: 'WIF' },
        liquidity: { usd: 5_000_000, base: 1, quote: 1 },
      }),
      // Shallower, but our mint IS the base token.
      pair({
        pairAddress: 'shallowBaseSide',
        baseToken: { address: USDC, name: 'USD Coin', symbol: 'USDC' },
        quoteToken: { address: WIF, name: 'dogwifhat', symbol: 'WIF' },
        liquidity: { usd: 40_000, base: 1, quote: 1 },
      }),
    ]);

    const summary = await service.getBestPairSummaryForChain('solana', USDC);
    expect(summary?.pairAddress).toBe('shallowBaseSide');
    expect(summary?.baseToken.symbol).toBe('USDC');
  });

  it('picks the DEEPEST base-side pair when several exist', async () => {
    const service = await realService();
    const base = { address: USDC, name: 'USD Coin', symbol: 'USDC' };
    jest.spyOn(service, 'getPairsByChain').mockResolvedValue([
      pair({
        pairAddress: 'baseShallow',
        baseToken: base,
        liquidity: { usd: 10_000, base: 1, quote: 1 },
      }),
      pair({
        pairAddress: 'baseDeep',
        baseToken: base,
        liquidity: { usd: 900_000, base: 1, quote: 1 },
      }),
    ]);

    const summary = await service.getBestPairSummaryForChain('solana', USDC);
    expect(summary?.pairAddress).toBe('baseDeep');
  });

  it('falls back to the overall best-liquidity pair when NO base-side pair exists', async () => {
    const service = await realService();
    jest.spyOn(service, 'getPairsByChain').mockResolvedValue([
      // Quote-side only: the fallback must still return it (a stable
      // with no base-side pool keeps its liquidity/volume block).
      pair({
        pairAddress: 'quoteOnly',
        baseToken: { address: WIF, name: 'dogwifhat', symbol: 'WIF' },
        liquidity: { usd: 300_000, base: 1, quote: 1 },
      }),
    ]);

    const summary = await service.getBestPairSummaryForChain('solana', USDC);
    expect(summary?.pairAddress).toBe('quoteOnly');
    expect(summary?.quoteToken?.address).toBe(USDC);
  });

  it('keeps the chain filter: a foreign-chain base-side pair is not eligible', async () => {
    const service = await realService();
    jest.spyOn(service, 'getPairsByChain').mockResolvedValue([
      pair({
        chainId: 'ethereum',
        pairAddress: 'foreignBaseSide',
        baseToken: { address: USDC, name: 'USD Coin', symbol: 'USDC' },
        liquidity: { usd: 9_000_000, base: 1, quote: 1 },
      }),
      pair({ chainId: 'solana', pairAddress: 'solanaQuoteSide' }),
    ]);

    const summary = await service.getBestPairSummaryForChain('solana', USDC);
    expect(summary?.pairAddress).toBe('solanaQuoteSide');
  });

  it('an absent/blank preference keeps the previous best-liquidity behavior', async () => {
    const service = await realService();
    jest.spyOn(service, 'getPairsByToken').mockResolvedValue([
      pair({
        pairAddress: 'deep',
        baseToken: { address: WIF, name: 'dogwifhat', symbol: 'WIF' },
        liquidity: { usd: 800_000, base: 1, quote: 1 },
      }),
      pair({
        pairAddress: 'shallow',
        baseToken: { address: USDC, name: 'USD Coin', symbol: 'USDC' },
        liquidity: { usd: 1_000, base: 1, quote: 1 },
      }),
    ]);

    // Legacy cross-chain summary: no address to prefer on.
    const summary = await service.getBestPairSummary(USDC);
    expect(summary?.pairAddress).toBe('deep');
  });
});

describe('dexscreener fetcher withholds price-derived fields on a quote-side pick (§10.20.13)', () => {
  function dexFetcher(summary: unknown) {
    const fetchers = buildProviderQuoteFetchers({
      dexscreener: {
        getBestPairSummaryForChain: async () => summary as never,
      },
      geckoterminal: { getTokenInfo: async () => null },
      birdeye: { getTokenOverview: async () => null },
      ccxt: { defaultExchange: 'binance', fetchTicker: async () => null },
      coingecko: { getTokenContractInfo: async () => null },
      mobula: { getTokenMarkets: async () => null },
      moralis: {
        getTokenAnalytics: async () => null,
        getTokenHolders: async () => null,
      },
      rugcheck: { getSummary: async () => null },
      solanaRpc: {
        getTokenSupply: async () => null,
        getTokenLargestAccounts: async () => null,
      },
    } as unknown as Parameters<typeof buildProviderQuoteFetchers>[0]);
    const dex = fetchers.find((fetcher) => fetcher.name === 'dexscreener');
    if (!dex) throw new Error('dexscreener fetcher missing');
    return dex;
  }

  function summaryOf(overrides: Record<string, unknown> = {}) {
    return {
      pairAddress: 'pair1',
      dexId: 'raydium',
      labels: [],
      baseToken: { address: WIF, name: 'dogwifhat', symbol: 'WIF' },
      quoteToken: { address: USDC, name: 'USD Coin', symbol: 'USDC' },
      priceUsd: '0.2572',
      priceNative: '1000',
      liquidityUsd: 3_728_810.14,
      volume24h: 4_168_642.45,
      volume1hUsd: 12_345,
      fdv: 2_213_920_637.75,
      marketCap: 18_163_534_821,
      priceChange1h: 5.95,
      priceChange24h: 10.39,
      txns24h: { buys: 10, sells: 9 },
      txns1h: { buys: 4, sells: 6 },
      ...overrides,
    };
  }

  it('nulls priceUsd/fdv/marketCap/change for a quote-side mint', async () => {
    const quote = await dexFetcher(summaryOf()).fetch('solana', USDC);
    expect(quote?.symbol).toBe('USDC');
    expect(quote?.name).toBe('USD Coin');
    // The BASE token's market numbers never ride our address.
    expect(quote?.priceUsd).toBeNull();
    expect(quote?.fdvUsd).toBeNull();
    expect(quote?.dexscreenerFdvUsd).toBeNull();
    expect(quote?.marketCapUsd).toBeNull();
    expect(quote?.priceChange1h).toBeNull();
    expect(quote?.priceChange24h).toBeNull();
  });

  it('keeps the pair-level facts on a quote-side pick', async () => {
    const quote = await dexFetcher(summaryOf()).fetch('solana', USDC);
    // Depth, turnover and txns describe the POOL, not one of its tokens.
    expect(quote?.liquidityUsd).toBe(3_728_810.14);
    expect(quote?.volume24hUsd).toBe(4_168_642.45);
    expect(quote?.volume1hUsd).toBe(12_345);
    expect(quote?.txns1hBuys).toBe(4);
    expect(quote?.txns1hSells).toBe(6);
  });

  it('serves every price-derived field on a base-side mint (unchanged)', async () => {
    const quote = await dexFetcher(
      summaryOf({
        baseToken: { address: USDC, name: 'USD Coin', symbol: 'USDC' },
        quoteToken: { address: WIF, name: 'dogwifhat', symbol: 'WIF' },
      }),
    ).fetch('solana', USDC);
    expect(quote?.symbol).toBe('USDC');
    expect(quote?.priceUsd).toBe(0.2572);
    expect(quote?.fdvUsd).toBe(2_213_920_637.75);
    expect(quote?.dexscreenerFdvUsd).toBe(2_213_920_637.75);
    expect(quote?.marketCapUsd).toBe(18_163_534_821);
    expect(quote?.priceChange1h).toBe(5.95);
    expect(quote?.priceChange24h).toBe(10.39);
  });
});
