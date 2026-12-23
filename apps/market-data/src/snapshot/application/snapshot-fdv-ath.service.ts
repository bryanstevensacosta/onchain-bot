import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { GeckoTerminalService } from 'provider/infrastructure/geckoterminal';
import {
  GECKO_NETWORK_SLUGS,
  GECKO_SUPPORTED_CHAINS,
} from 'provider/infrastructure/quote-fetchers/provider-quote.fetchers';
import { RetryableProviderError } from 'provider/domain/retryable-provider.error';
import {
  AthSeedNegativeMemo,
  AthSeedTransientBackoff,
  buildFdvAthSeedRow,
  resolveAthSeedDays,
  resolveAthSeedEnabled,
  SNAPSHOT_ATH_SEED_TIMEOUT_MS,
} from '../domain/snapshot-ath-seed';
import { clampFdvAth } from '../domain/snapshot-card.builder';
import type { SnapshotFdvAth } from '../domain/snapshot-fdv-ath';
import { SnapshotHistoryRepository } from '../infrastructure/snapshot-history.repository';

const ATH_SEED_TIMEOUT = Symbol('ath-seed-timeout');

function withAthSeedBudget<T>(
  work: Promise<T>,
  ms: number,
): Promise<T | typeof ATH_SEED_TIMEOUT> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const guard = new Promise<typeof ATH_SEED_TIMEOUT>((resolve) => {
    timer = setTimeout(() => resolve(ATH_SEED_TIMEOUT), ms);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  });
  return Promise.race([work, guard]).finally(() => {
    if (timer !== null) {
      clearTimeout(timer);
    }
  });
}

export interface ResolveFdvAthInput {
  readonly key: string;
  readonly chain: string;
  readonly address: string;
  readonly kind: string;
  readonly totalSupply: number | null;
  readonly maxSupply: number | null;
  readonly pairAddress: string | null;
  readonly pairSide: 'base' | 'quote' | null;
  readonly pairCreatedAtMs: number | null;
  readonly liveFdvUsd: number | null;
}

/**
 * Historical FDV-ATH lookup + one-shot Gecko `ohlcv/day` seed + live
 * clamp (dexter plan todo 68, P1 todo 72).
 *
 * Always called BEFORE `history.save(...)` so cold-start never masks
 * itself as historical ATH. Bounded negative memo (6h definitive
 * absences) and 60s transient throttle memo (HTTP 429) live here.
 */
@Injectable()
export class SnapshotFdvAthService {
  private readonly logger = new Logger(SnapshotFdvAthService.name);
  private readonly athSeedEnabled: boolean = resolveAthSeedEnabled(
    process.env['SNAPSHOT_ATH_SEED_ENABLED'],
  );
  private readonly athSeedDays: number = resolveAthSeedDays(
    process.env['SNAPSHOT_ATH_SEED_DAYS'],
  );
  private readonly athSeedNegativeMemo = new AthSeedNegativeMemo();
  private readonly athSeedTransientBackoff = new AthSeedTransientBackoff();

  public constructor(
    private readonly history: SnapshotHistoryRepository,
    @Optional()
    @Inject(GeckoTerminalService)
    private readonly geckoterminal: GeckoTerminalService | null = null,
  ) {}

  public async resolveForLiveSnapshot(
    args: ResolveFdvAthInput,
  ): Promise<SnapshotFdvAth | null> {
    const athLookup = await this.history.findFdvAth(args.chain, args.address);
    let fdvAth = athLookup.ath;
    if (!athLookup.seeded) {
      const seededRows = await this.seedFdvAthHistory(args);
      if (seededRows > 0) {
        fdvAth = (await this.history.findFdvAth(args.chain, args.address)).ath;
      }
    }
    return clampFdvAth(fdvAth, args.liveFdvUsd);
  }

  public async seedFdvAthHistory(
    args: Omit<ResolveFdvAthInput, 'liveFdvUsd' | 'pairCreatedAtMs'> & {
      readonly pairCreatedAtMs?: number | null;
    },
  ): Promise<number> {
    if (!this.athSeedEnabled) return 0;
    if (args.kind !== 'token') return 0;
    if (!GECKO_SUPPORTED_CHAINS.includes(args.chain)) return 0;
    const pool = (args.pairAddress ?? '').trim();
    if (pool === '') return 0;
    const side = args.pairSide;
    if (side !== 'base' && side !== 'quote') return 0;
    const supply = args.totalSupply ?? args.maxSupply;
    if (typeof supply !== 'number' || !Number.isFinite(supply) || supply <= 0) {
      return 0;
    }
    const gecko = this.geckoterminal;
    if (gecko === null || gecko === undefined) return 0;
    const getDay = gecko.getPoolOhlcvDay?.bind(gecko);
    if (typeof getDay !== 'function') return 0;
    const nowMs = Date.now();
    if (this.athSeedNegativeMemo.has(args.key, nowMs)) return 0;
    if (this.athSeedTransientBackoff.has(args.key, nowMs)) return 0;
    try {
      const slug = GECKO_NETWORK_SLUGS[args.chain] ?? args.chain;
      const raced = await withAthSeedBudget(
        getDay(slug, pool, side),
        SNAPSHOT_ATH_SEED_TIMEOUT_MS,
      );
      if (raced === ATH_SEED_TIMEOUT) {
        this.logger.debug(
          `fdv-ath seed timeout chain=${args.chain} address=${args.address} ` +
            `(budget ${SNAPSHOT_ATH_SEED_TIMEOUT_MS}ms) — fail-open, retry next request`,
        );
        return 0;
      }
      if (raced === null) {
        this.athSeedNegativeMemo.remember(args.key, nowMs);
        return 0;
      }
      const row = buildFdvAthSeedRow(
        raced,
        {
          key: args.key,
          chain: args.chain,
          address: args.address,
          kind: args.kind,
          totalSupply: args.totalSupply,
          maxSupply: args.maxSupply,
          windowDays: this.athSeedDays,
          poolCreatedAtMs: args.pairCreatedAtMs ?? null,
        },
        nowMs,
      );
      if (row === null) {
        this.athSeedNegativeMemo.remember(args.key, nowMs);
        return 0;
      }
      const saved = await this.history.saveSeeded(row);
      if (saved === null) return 0;
      this.logger.log(
        `fdv-ath seed chain=${args.chain} address=${args.address} ` +
          `pool=${pool} fdvUsd=${row.quote.fdvUsd} at=${row.createdAt}`,
      );
      return 1;
    } catch (err) {
      if (err instanceof RetryableProviderError && err.status === 429) {
        this.athSeedTransientBackoff.remember(args.key, Date.now());
      }
      return 0;
    }
  }
}
