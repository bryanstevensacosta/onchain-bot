export interface DexScreenerPair {
  readonly chainId: string;
  readonly dexId: string;
  readonly url: string;
  readonly pairAddress: string;
  readonly labels?: ReadonlyArray<string> | null;
  readonly baseToken: {
    readonly address: string;
    readonly name: string;
    readonly symbol: string;
  };
  readonly quoteToken: {
    readonly address: string | null;
    readonly name: string | null;
    readonly symbol: string | null;
  };
  readonly priceNative: string;
  readonly priceUsd: string | null;
  readonly txns: Record<
    string,
    { readonly buys: number; readonly sells: number }
  >;
  readonly volume: Record<string, number>;
  readonly priceChange: Record<string, number> | null;
  readonly liquidity: {
    readonly usd: number | null;
    readonly base: number;
    readonly quote: number;
  } | null;
  readonly fdv: number | null;
  readonly marketCap: number | null;
  readonly pairCreatedAt: number | null;
  readonly info?: {
    readonly imageUrl?: string | null;
    readonly websites?: ReadonlyArray<{ readonly url: string }> | null;
    readonly socials?: ReadonlyArray<{
      readonly platform: string;
      readonly handle: string;
    }> | null;
  } | null;
  readonly boosts?: { readonly active: number } | null;
}

export interface DexScreenerPairsResponse {
  readonly pairs: ReadonlyArray<DexScreenerPair> | null;
}

export interface DexScreenerSearchResponse {
  readonly pairs: ReadonlyArray<DexScreenerPair> | null;
}

export interface DexScreenerTokenProfile {
  readonly url: string;
  readonly chainId: string;
  readonly tokenAddress: string;
  readonly icon: string;
  readonly header: string | null;
  readonly description: string | null;
  readonly links: ReadonlyArray<{
    readonly type: string | null;
    readonly label: string | null;
    readonly url: string;
  }> | null;
}

export interface DexScreenerTokenBoost {
  readonly chainId: string;
  readonly tokenAddress: string;
  readonly url: string;
  readonly icon: string;
  readonly header: string | null;
  readonly description: string | null;
  readonly links: ReadonlyArray<{
    readonly type: string | null;
    readonly label: string | null;
    readonly url: string;
  }> | null;
  readonly totalBoosts: number;
  readonly amount: number;
}

export interface DexScreenerOrder {
  readonly chainId: string;
  readonly tokenAddress: string;
  readonly type: 'buy' | 'sell';
  readonly price: number;
  readonly volume: number;
  readonly amount: number;
  readonly total: number;
}

export interface DexScreenerOrdersResponse {
  readonly pairs: ReadonlyArray<{
    readonly chainId: string;
    readonly tokenAddress: string;
    readonly orders: ReadonlyArray<DexScreenerOrder>;
  }>;
}

export interface DexScreenerMeta {
  readonly description: string;
  readonly icon: { readonly type: string; readonly value: string };
  readonly name: string;
  readonly slug: string;
  readonly marketCap: number;
  readonly liquidity: number;
  readonly volume: number;
  readonly tokenCount: number;
  readonly marketCapChange: {
    readonly m5: number;
    readonly h1: number;
    readonly h6: number;
    readonly h24: number;
  };
  readonly marketCapDelta: {
    readonly m5: number;
    readonly h1: number;
    readonly h6: number;
    readonly h24: number;
  };
}

export interface DexScreenerPairSummary {
  readonly pairAddress: string;
  readonly dexId: string;
  /**
   * Raw pair labels from the best-liquidity pair (dexter venue-line,
   * plan todo 14): e.g. `['v3']` (PancakeSwap), `['wp']` (Orca
   * whirlpool). Empty when the pair carries none — never null, so the
   * snapshot venue resolver can pass them through verbatim.
   */
  readonly labels: ReadonlyArray<string>;
  readonly baseToken: {
    readonly address: string;
    readonly name: string;
    readonly symbol: string;
  };
  /**
   * Quote side of the best-liquidity pair (plan todo 20,
   * pair-side attribution fix).
   *
   * The summary used to carry `baseToken` only, so the identity step
   * reported the base side unconditionally — a quote-side query (e.g.
   * USDC in a PUMP/USDC pool) inherited the base identity
   * (USDC -> `PUMP`). Carrying both sides lets the fetcher verify
   * which side the requested mint is on and take that side's
   * symbol/name. Same shape as `baseToken`, but every field nullable:
   * upstream `quoteToken` is optional and its fields may be null.
   */
  readonly quoteToken: {
    readonly address: string | null;
    readonly name: string | null;
    readonly symbol: string | null;
  };
  readonly priceUsd: string | null;
  readonly priceNative: string;
  readonly liquidityUsd: number | null;
  /**
   * Pair-level 24-hour volume in USD: raw `pair.volume.h24` ONLY
   * (rick-compact-card §10.20.7 T3). Never the h24+h6+h1+m5 sum — the
   * old bucket-sum overstated the card (DOGEOWEEN: 365.1 raw vs
   * 382.12 summed). Absent/non-finite → `null` (never `0`); a real
   * `0` survives. Both mappers apply the same guard — byte-parity
   * pinned.
   */
  readonly volume24h: number | null;
  /**
   * Pair-level 1-hour volume in USD (dexter `1H` row): raw
   * `pair.volume.h1`, NEVER summed with other buckets (the sibling
   * `volume24h` is raw `pair.volume.h24` only).
   * Absent/non-finite → `null` (never `0`); a real `0` survives.
   * Both mappers (`toPairSummary` in `dexscreener.service.ts` and
   * `toSummaryFromTripwire` in `discovery-cache.service.ts`) apply
   * the same guard — byte-parity pinned.
   */
  readonly volume1hUsd: number | null;
  /**
   * Pair-level 1-hour price change in percent (`pair.priceChange.h1`,
   * dexter `1H` row). Absent/non-finite → `null`; a real `0` survives.
   */
  readonly priceChange1h: number | null;
  readonly fdv: number | null;
  readonly marketCap: number | null;
  /**
   * Best-liquidity pair creation time, raw epoch ms (dexter plan todo
   * 63, dexter `{{age}}`). Carried from the pair object verbatim when
   * it passes the mapper guard (finite number, `> 0`), else `null` —
   * both mappers apply the same guard (`toPairSummary` in
   * `dexscreener.service.ts` and `toSummaryFromTripwire` in
   * `discovery-cache.service.ts`, byte-parity pinned). The snapshot
   * converts ONCE to ISO at `buildSnapshot`; this is PAIR age (the
   * best-liquidity pool), never token deploy age — a migration can
   * under-report (documented proxy caveat, todo 63).
   */
  readonly pairCreatedAt: number | null;
  readonly priceChange24h: number | null;
  readonly txns24h: { readonly buys: number; readonly sells: number };
  /**
   * Pair-level 1-hour transaction counts (`pair.txns.h1`). `null` when
   * `h1` is absent OR either side is not a finite number — NEVER
   * completed with a `{buys:0,sells:0}` default, because absence must
   * silence downstream instead of inventing zero trades.
   */
  readonly txns1h: {
    readonly buys: number;
    readonly sells: number;
  } | null;
  /**
   * Pair-level 5-minute volume in USD (`pair.volume.m5`, dexter `5M`
   * row) — the pump.fun pair's bucket, carried verbatim. Absent /
   * non-finite → `null` (never `0`); a real `0` survives. Both mappers
   * (`toPairSummary` in `dexscreener.service.ts` and
   * `toSummaryFromTripwire` in `discovery-cache.service.ts`) apply the
   * same guard — byte-parity pinned.
   */
  readonly volume5mUsd?: number | null;
  /**
   * Pair-level 5-minute price change in percent (`pair.priceChange.m5`).
   * Absent/non-finite → `null`; a real `0` survives.
   */
  readonly priceChange5m?: number | null;
  /**
   * Pair-level 5-minute transaction counts (`pair.txns.m5`), flattened
   * (the 1h set keeps the nested pair). WHOLE-PAIR rule: both are
   * `null` when `txns.m5` is absent OR either side is not a finite
   * number — never a `{buys:0,sells:0}` completion.
   */
  readonly txns5mBuys?: number | null;
  readonly txns5mSells?: number | null;
}
