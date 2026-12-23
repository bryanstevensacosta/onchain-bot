import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  GeckoTerminalService,
  selectPoolQuote,
  type GeckoTerminalPoolResource,
} from 'provider/infrastructure/geckoterminal';
import {
  BirdeyeService,
  BIRDEYE_SUPPORTED_CHAINS,
} from 'provider/infrastructure/birdeye/birdeye.service';
import {
  GECKO_NETWORK_SLUGS,
  GECKO_SUPPORTED_CHAINS,
} from 'provider/infrastructure/quote-fetchers/provider-quote.fetchers';
import {
  deriveChange24hFromOhlcv,
  OHLC_CHANGE_PAST_TOLERANCE_MS,
  OHLC_CHANGE_WINDOW_MS,
  type OhlcvCandle,
} from '../domain/snapshot-ohlcv-change';
import {
  buildOhlcvSeedRows,
  deriveOutrightVsLiveChange,
  OHLC_BACKFILL_SOURCE,
  OHLC_BACKFILL_SOURCE_BIRDEYE,
  OHLC_BACKFILL_WINDOW_MS,
} from '../domain/snapshot-ohlcv-backfill';
import type { VenueMarketReading } from '../domain/snapshot-venue-market';
import { SnapshotHistoryRepository } from '../infrastructure/snapshot-history.repository';

export type GeckoPoolsAttempt =
  | {
      readonly status: 'ok';
      readonly pools: ReadonlyArray<GeckoTerminalPoolResource> | null;
    }
  | { readonly status: 'failed' }
  | null;

export interface DerivedChangeResolution {
  readonly change: number | null;
  readonly seeded: number;
  readonly source: string | null;
  readonly market: VenueMarketReading | null;
}

/**
 * OHLC-derived 24h change + venue market harvesting (fork B) +
 * hourly backfill seeding + outright-24h-vs-live anchor (dexter plan
 * todos 33, 46, 55, 72).
 *
 * Precedence is structural: a non-null `nativeChange` returns null
 * immediately with zero calls and zero seeds.
 */
@Injectable()
export class SnapshotOhlcvDerivationService {
  private readonly logger = new Logger(SnapshotOhlcvDerivationService.name);

  public constructor(
    private readonly history: SnapshotHistoryRepository,
    @Optional()
    @Inject(GeckoTerminalService)
    private readonly geckoterminal: GeckoTerminalService | null = null,
    @Optional()
    @Inject(BirdeyeService)
    private readonly birdeye: BirdeyeService | null = null,
  ) {}

  public async resolveDerivedChange24h(
    chain: string,
    address: string,
    nativeChange: number | null,
    live: {
      readonly priceUsd: number | null;
      readonly totalSupply: number | null;
      readonly maxSupply: number | null;
    },
    identity: { readonly key: string; readonly kind: string },
    options?: {
      readonly geckoPoolsAttempted?: GeckoPoolsAttempt;
      readonly geckoFetcherMissed?: boolean;
    },
  ): Promise<DerivedChangeResolution> {
    if (nativeChange !== null && nativeChange !== undefined) {
      return { change: null, seeded: 0, source: null, market: null };
    }
    const nowMs = Date.now();
    const acquired = await this.acquireDerivationCandles(
      chain,
      address,
      nowMs,
      options,
    );
    if (acquired === null) {
      return { change: null, seeded: 0, source: null, market: null };
    }
    if (acquired.market !== null && acquired.market.priceChange24h !== null) {
      return {
        change: acquired.market.priceChange24h,
        seeded: 0,
        source: null,
        market: acquired.market,
      };
    }
    try {
      const seeded = await this.seedOhlcvBackfill(
        identity.key,
        identity.kind,
        chain,
        address,
        acquired.candles,
        live,
        nowMs,
        acquired.source,
      );
      const outright = await this.resolveOutrightVsLiveChange(
        chain,
        address,
        live.priceUsd,
        nowMs,
      );
      if (outright !== null) {
        return {
          change: outright,
          seeded,
          source: acquired.source,
          market: acquired.market,
        };
      }
      return {
        change: deriveChange24hFromOhlcv(acquired.candles, nowMs),
        seeded,
        source: acquired.source,
        market: acquired.market,
      };
    } catch {
      return {
        change: null,
        seeded: 0,
        source: null,
        market: acquired.market,
      };
    }
  }

  private async acquireDerivationCandles(
    chain: string,
    address: string,
    nowMs: number,
    options?: {
      readonly geckoPoolsAttempted?: GeckoPoolsAttempt;
      readonly geckoFetcherMissed?: boolean;
    },
  ): Promise<{
    readonly candles: ReadonlyArray<OhlcvCandle> | null;
    readonly source: string;
    readonly market: VenueMarketReading | null;
  } | null> {
    let geckoPicked = false;
    let geckoAnswered = false;
    let candles: ReadonlyArray<OhlcvCandle> | null = null;
    let market: VenueMarketReading | null = null;
    if (
      this.geckoterminal !== null &&
      this.geckoterminal !== undefined &&
      GECKO_SUPPORTED_CHAINS.includes(chain)
    ) {
      try {
        const slug = GECKO_NETWORK_SLUGS[chain] ?? chain;
        const attempted = options?.geckoPoolsAttempted ?? null;
        const pools =
          attempted?.status === 'ok'
            ? attempted.pools
            : await this.geckoterminal.getTokenPools(slug, address);
        let pick = selectPoolQuote(pools, address);
        if (pick === null && options?.geckoFetcherMissed !== true) {
          const searchPools = this.geckoterminal.searchPools?.bind(
            this.geckoterminal,
          );
          if (typeof searchPools === 'function') {
            pick = selectPoolQuote(await searchPools(address), address);
          }
        }
        if (pick !== null) {
          market = {
            dexId: pick.dexId,
            liquidityUsd: pick.liquidityUsd,
            volume24hUsd: pick.volume24hUsd,
            priceChange24h: pick.priceChange24h,
            volume1hUsd: pick.volume1hUsd,
            priceChange1h: pick.priceChange1h,
            txns1hBuys: pick.txns1hBuys,
            txns1hSells: pick.txns1hSells,
            poolCreatedAtMs: pick.poolCreatedAtMs,
          };
          if (market.priceChange24h !== null) {
            return { candles: null, source: OHLC_BACKFILL_SOURCE, market };
          }
        }
        if (pick !== null && pick.poolAddress !== null) {
          geckoPicked = true;
          candles = await this.geckoterminal.getPoolOhlcv(
            slug,
            pick.poolAddress,
            pick.side ?? 'base',
          );
          geckoAnswered = true;
        } else {
          geckoAnswered = true;
        }
      } catch {
        // Gecko leg dead — Birdeye fallback below may still serve.
      }
    }
    let source: string | null =
      candles !== null && candles.length > 0 ? OHLC_BACKFILL_SOURCE : null;
    if (
      source === null &&
      this.birdeye !== null &&
      this.birdeye !== undefined &&
      BIRDEYE_SUPPORTED_CHAINS.includes(chain)
    ) {
      try {
        const tokenCandles = await this.birdeye.getTokenOhlcv(
          address,
          chain,
          '1H',
          Math.floor((nowMs - OHLC_BACKFILL_WINDOW_MS) / 1000),
          Math.floor(nowMs / 1000),
        );
        if (tokenCandles !== null && tokenCandles.length > 0) {
          candles = tokenCandles;
          source = OHLC_BACKFILL_SOURCE_BIRDEYE;
        }
      } catch {
        // Fallback dead — preserve whatever Gecko produced.
      }
    }
    if (source === null) {
      if (geckoPicked && geckoAnswered) {
        return { candles, source: OHLC_BACKFILL_SOURCE, market };
      }
      if (market !== null) {
        return { candles: null, source: OHLC_BACKFILL_SOURCE, market };
      }
      return null;
    }
    return { candles, source, market };
  }

  private async seedOhlcvBackfill(
    key: string,
    kind: string,
    chain: string,
    address: string,
    candles: ReadonlyArray<OhlcvCandle> | null,
    live: {
      readonly totalSupply: number | null;
      readonly maxSupply: number | null;
    },
    nowMs: number,
    source: string,
  ): Promise<number> {
    try {
      const rows = buildOhlcvSeedRows(
        candles,
        {
          key,
          chain,
          address,
          kind,
          totalSupply: live.totalSupply,
          maxSupply: live.maxSupply,
          source,
        },
        nowMs,
      );
      let seeded = 0;
      for (const row of rows) {
        const saved = await this.history.saveSeeded(row);
        if (saved !== null) seeded += 1;
      }
      if (seeded > 0) {
        this.logger.debug(
          `ohlcv-backfill seeded chain=${chain} address=${address} rows=${seeded}`,
        );
      }
      return seeded;
    } catch {
      return 0;
    }
  }

  private async resolveOutrightVsLiveChange(
    chain: string,
    address: string,
    livePriceUsd: number | null,
    nowMs: number,
  ): Promise<number | null> {
    try {
      const anchor = await this.history.findAnchorAt(
        chain,
        address,
        nowMs - OHLC_CHANGE_WINDOW_MS,
        OHLC_CHANGE_PAST_TOLERANCE_MS,
      );
      return deriveOutrightVsLiveChange(anchor?.quote?.priceUsd, livePriceUsd);
    } catch {
      return null;
    }
  }
}
