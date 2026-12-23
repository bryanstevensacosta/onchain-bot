import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  DETECTOR_SLOW_LEG_TIMEOUT_MS_DEFAULT,
  LaunchpadDetectorService,
  resolveDetectorSlowLegTimeoutMs,
} from 'launchpad/application/launchpad-detector.service';
import type { LaunchpadInfo } from 'launchpad/domain/launchpad-info';
import { launchpadInfo } from 'launchpad/domain/launchpad-table';
import { DexScreenerService } from 'provider/infrastructure/dexscreener';
import {
  GeckoTerminalService,
  selectPoolQuote,
} from 'provider/infrastructure/geckoterminal';
import {
  GECKO_NETWORK_SLUGS,
  GECKO_SUPPORTED_CHAINS,
} from 'provider/infrastructure/quote-fetchers/provider-quote.fetchers';
import { DevHoldingsPort } from '../../holders/domain/holdings.port';
import { GoplusService } from 'provider/infrastructure/goplus';
import {
  OnchainSolanaReaderService,
  type BondingCurveReading,
} from 'provider/infrastructure/onchain/onchain-solana.reader';
import { DiscoveryCacheService } from './discovery-cache.service';
import {
  dexscreenerPoolSide,
  nonEmptyTrimmed,
  toVenueOrNull,
  type SnapshotVenue,
} from '../domain/snapshot-venue';
import { toBondingCurveInfo } from '../domain/snapshot-card.builder';
import {
  goplusChainId,
  HONEYPOT_TRANSIENT_NOTE,
  HoneypotNegativeMemo,
  resolveHoneypotEnabled,
  resolveHoneypotTimeoutMs,
  resolveSimVerdictEnabled,
  type HoneypotProbe,
  type HoneypotReading,
  type LpLockReading,
} from '../domain/snapshot-honeypot';
import type {
  AddressSnapshot,
  BondingCurveInfo,
} from '../domain/snapshot.types';
import type { SnapshotQuote } from '../domain/snapshot-quote.types';
import type { GeckoPoolsAttempt } from './snapshot-ohlcv-derivation.service';

export const GECKO_HINT_LAUNCHPADS: ReadonlySet<string> = new Set(['pump-fun']);
export const SNAPSHOT_TAIL_CONCURRENCY = 3;
export const SNAPSHOT_TAIL_EXTRA_TIMEOUT_MS = 400;
export const METADATA_IDENTITY_BUDGET_MS = 2000;
export const SNAPSHOT_TAIL_LAUNCHPAD_TIMEOUT_MS_DEFAULT =
  DETECTOR_SLOW_LEG_TIMEOUT_MS_DEFAULT;
export const SNAPSHOT_PUMP_CURVE_TIMEOUT_MS =
  Number(process.env['SNAPSHOT_PUMP_CURVE_TIMEOUT_MS'] ?? 1500) || 1500;

export const TAIL_TIMEOUT = Symbol('tail-timeout');

export async function runTailCapped<T>(
  tasks: ReadonlyArray<() => Promise<T>>,
  concurrency: number,
): Promise<Array<T>> {
  const results = new Array<T>(tasks.length);
  const cap = Math.max(1, Math.min(concurrency, tasks.length));
  for (let start = 0; start < tasks.length; start += cap) {
    const chunk = tasks.slice(start, start + cap);
    const settled = await Promise.allSettled(chunk.map((task) => task()));
    for (let i = 0; i < chunk.length; i += 1) {
      const outcome = settled[i];
      if (outcome.status === 'fulfilled') {
        results[start + i] = outcome.value;
      }
    }
  }
  return results;
}

export function withTailBudget<T>(
  work: Promise<T>,
  ms: number = SNAPSHOT_TAIL_EXTRA_TIMEOUT_MS,
): Promise<T | typeof TAIL_TIMEOUT> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const guard = new Promise<typeof TAIL_TIMEOUT>((resolve) => {
    timer = setTimeout(() => resolve(TAIL_TIMEOUT), ms);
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

interface VenueResolution {
  readonly venue: SnapshotVenue | null;
  readonly pairCreatedAtMs: number | null;
  readonly pairAddress: string | null;
  readonly pairSide: 'base' | 'quote' | null;
  readonly source: 'dexscreener' | 'geckoterminal' | null;
  readonly geckoPoolsAttempted: GeckoPoolsAttempt;
}

interface HoneypotResolution {
  readonly reading: HoneypotReading | null;
  readonly lpLock: LpLockReading | null;
  readonly transient: boolean;
}

interface DevHoldingsResolution {
  readonly devWallets?: AddressSnapshot['devWallets'];
  readonly devPctSupply?: number | null;
  readonly providerErrors?: Record<string, string>;
}

type TailTaskResult =
  | { readonly kind: 'launchpad'; readonly value: LaunchpadInfo | null }
  | { readonly kind: 'venue'; readonly value: VenueResolution | null }
  | { readonly kind: 'honeypot'; readonly value: HoneypotResolution | null }
  | { readonly kind: 'dev'; readonly value: DevHoldingsResolution | null };

export interface ResolveTailExtrasInput {
  readonly chain: string;
  readonly address: string;
  readonly kind: string;
  readonly idKey: string;
  readonly launchpad: {
    readonly resolved: boolean;
    readonly value: LaunchpadInfo | null;
  };
  readonly venue: {
    readonly resolved: boolean;
    readonly value: SnapshotVenue | null;
    readonly pairCreatedAt: number | null;
    readonly pairAddress: string | null;
    readonly pairSide: 'base' | 'quote' | null;
  };
  readonly skipDevHoldings: boolean;
  readonly skipHoneypot: boolean;
  readonly geckoLaunchpadHint: unknown;
}

export interface TailExtrasResult {
  readonly launchpad: LaunchpadInfo | null;
  readonly venue: SnapshotVenue | null;
  readonly pairCreatedAtMs: number | null;
  readonly pairAddress: string | null;
  readonly pairSide: 'base' | 'quote' | null;
  readonly geckoPoolsAttempted: GeckoPoolsAttempt;
  readonly devWallets: AddressSnapshot['devWallets'];
  readonly devPctSupply: number | null;
  readonly devErrors: Record<string, string>;
  readonly honeypot: HoneypotReading | null;
  readonly lpLock: LpLockReading | null;
  readonly tailNotes: Record<string, string>;
  readonly tailMs: number;
}

/**
 * Parallel bounded tail enrichment (launchpad, venue, dev holdings,
 * GoPlus honeypot + LP lock), pump.fun bonding-curve read and
 * last-resort Solana metadata identity. All legs are fail-open.
 */
@Injectable()
export class SnapshotTailEnrichmentService {
  private readonly logger = new Logger(SnapshotTailEnrichmentService.name);
  private readonly launchpadTailMs: number = resolveDetectorSlowLegTimeoutMs(
    process.env['LAUNCHPAD_SLOW_LEG_TIMEOUT_MS'],
  );
  private readonly honeypotEnabled: boolean = resolveHoneypotEnabled(
    process.env['SNAPSHOT_HONEYPOT_ENABLED'],
  );
  private readonly honeypotTailMs: number = resolveHoneypotTimeoutMs(
    process.env['SNAPSHOT_HONEYPOT_TIMEOUT_MS'],
  );
  private readonly simVerdictEnabled: boolean = resolveSimVerdictEnabled(
    process.env['SNAPSHOT_SIM_VERDICT_ENABLED'],
  );
  private readonly honeypotNegativeMemo = new HoneypotNegativeMemo();

  public constructor(
    @Optional()
    @Inject(LaunchpadDetectorService)
    private readonly launchpad: LaunchpadDetectorService | null = null,
    @Optional()
    @Inject(DexScreenerService)
    private readonly dexscreener: DexScreenerService | null = null,
    @Optional()
    @Inject(GeckoTerminalService)
    private readonly geckoterminal: GeckoTerminalService | null = null,
    @Optional()
    @Inject(DiscoveryCacheService)
    private readonly discoveryCache: DiscoveryCacheService | null = null,
    @Optional()
    @Inject(DevHoldingsPort)
    private readonly devHoldings: DevHoldingsPort | null = null,
    @Optional()
    @Inject(GoplusService)
    private readonly goplus: GoplusService | null = null,
    @Optional()
    @Inject(OnchainSolanaReaderService)
    private readonly solanaReader: OnchainSolanaReaderService | null = null,
  ) {}

  public startPumpCurve(
    chain: string,
    kind: string,
    address: string,
  ): Promise<BondingCurveReading | null | typeof TAIL_TIMEOUT> | null {
    if (
      chain !== 'solana' ||
      kind !== 'token' ||
      typeof this.solanaReader?.getPumpCurve !== 'function'
    ) {
      return null;
    }
    return withTailBudget(
      this.solanaReader.getPumpCurve(address).catch(() => null),
      SNAPSHOT_PUMP_CURVE_TIMEOUT_MS,
    );
  }

  public async resolvePumpCurve(
    curveP: Promise<BondingCurveReading | null | typeof TAIL_TIMEOUT> | null,
  ): Promise<BondingCurveInfo | null> {
    if (curveP === null) return null;
    const raw = await curveP;
    return toBondingCurveInfo(raw === TAIL_TIMEOUT ? null : raw);
  }

  public buildFastPathSkipNotes(args: {
    readonly chain: string;
    readonly kind: string;
    readonly skipDevHoldings: boolean;
    readonly skipHoneypot: boolean;
  }): ReadonlyArray<{ readonly key: string; readonly value: string }> {
    const notes: Array<{ key: string; value: string }> = [];
    if (args.skipDevHoldings && args.kind === 'token') {
      notes.push({
        key: 'dev:fast-path',
        value: 'skipped (fast-path budget)',
      });
    }
    if (
      args.skipHoneypot &&
      args.kind === 'token' &&
      this.honeypotEnabled &&
      this.goplus !== null &&
      this.goplus !== undefined &&
      goplusChainId(args.chain) !== null
    ) {
      notes.push({
        key: 'honeypot:fast-path',
        value: 'skipped (fast-path budget)',
      });
    }
    return notes;
  }

  public async resolveMetadataIdentity(
    chain: string,
    kind: string,
    address: string,
    quote: SnapshotQuote,
    providerErrors: Record<string, string>,
  ): Promise<{
    readonly symbol: string | null;
    readonly name: string | null;
  } | null> {
    if (chain !== 'solana' || kind !== 'token') return null;
    if (quote.symbol !== null || quote.name !== null) return null;
    if (this.solanaReader === null || this.solanaReader === undefined) {
      return null;
    }
    try {
      const raced = await withTailBudget(
        this.solanaReader.getTokenBasics(address),
        METADATA_IDENTITY_BUDGET_MS,
      );
      if (raced === TAIL_TIMEOUT) {
        providerErrors['metadata-identity'] =
          `timeout (metadata-identity budget ${METADATA_IDENTITY_BUDGET_MS}ms) — degraded to null, fail-open`;
        return null;
      }
      const meta = raced?.metadata ?? null;
      if (meta === null) return null;
      const symbol = meta.symbol !== '' ? meta.symbol : null;
      const name = meta.name !== '' ? meta.name : null;
      if (symbol === null && name === null) return null;
      return { symbol, name };
    } catch {
      return null;
    }
  }

  public async resolveTailExtras(
    args: ResolveTailExtrasInput,
  ): Promise<TailExtrasResult> {
    const tailStartedAt = performance.now();
    const tailNotes: Record<string, string> = {};
    const runExtra = async <T>(
      name: 'launchpad' | 'venue' | 'dev' | 'honeypot',
      work: Promise<T | null>,
      budgetMs: number = SNAPSHOT_TAIL_EXTRA_TIMEOUT_MS,
    ): Promise<T | null> => {
      try {
        const raced = await withTailBudget(work, budgetMs);
        if (raced === TAIL_TIMEOUT) {
          tailNotes[`tail:${name}`] =
            name === 'launchpad'
              ? `timeout (detector budget ${budgetMs}ms) — degraded to null, fail-open`
              : `timeout (tail budget ${budgetMs}ms) — degraded to null, fail-open`;
          return null;
        }
        return raced;
      } catch {
        return null;
      }
    };

    const tasks: Array<() => Promise<TailTaskResult>> = [];
    if (!args.launchpad.resolved) {
      tasks.push(async () => ({
        kind: 'launchpad',
        value: await runExtra(
          'launchpad',
          this.resolveLaunchpad(args.chain, args.address),
          this.launchpadTailMs,
        ),
      }));
    }
    if (!args.venue.resolved) {
      tasks.push(async () => ({
        kind: 'venue',
        value: await runExtra(
          'venue',
          this.resolveVenue(args.chain, args.address),
        ),
      }));
    }
    const wantDev =
      args.kind === 'token' &&
      this.devHoldings !== null &&
      this.devHoldings !== undefined &&
      !args.skipDevHoldings;
    if (wantDev) {
      tasks.push(async () => {
        try {
          const value = await runExtra(
            'dev',
            this.devHoldings?.resolve(args.chain, args.address) ??
              Promise.resolve(null),
          );
          return { kind: 'dev', value };
        } catch {
          return { kind: 'dev', value: null };
        }
      });
    }
    const goplusChain = goplusChainId(args.chain);
    const wantHoneypot =
      args.kind === 'token' &&
      !args.skipHoneypot &&
      this.honeypotEnabled &&
      this.goplus !== null &&
      this.goplus !== undefined &&
      goplusChain !== null;
    if (wantHoneypot && goplusChain !== null) {
      tasks.push(async () => ({
        kind: 'honeypot',
        value: await runExtra(
          'honeypot',
          this.resolveHoneypot(goplusChain, args.idKey, args.address),
          this.honeypotTailMs,
        ),
      }));
    }

    const results = await runTailCapped(tasks, SNAPSHOT_TAIL_CONCURRENCY);
    let launchpad = args.launchpad.resolved ? args.launchpad.value : null;
    let venue = args.venue.resolved ? args.venue.value : null;
    let pairCreatedAtMs: number | null = args.venue.pairCreatedAt;
    let pairAddress: string | null = args.venue.pairAddress;
    let pairSide: 'base' | 'quote' | null = args.venue.pairSide;
    let venueSource: 'dexscreener' | 'geckoterminal' | null = null;
    let geckoPoolsAttempted: GeckoPoolsAttempt = null;
    let devWallets: AddressSnapshot['devWallets'] = null;
    let devPctSupply: number | null = null;
    const devErrors: Record<string, string> = {};
    let honeypot: HoneypotReading | null = null;
    let lpLock: LpLockReading | null = null;
    let honeypotTransient = false;

    for (const item of results) {
      if (item === undefined) continue;
      switch (item.kind) {
        case 'launchpad':
          launchpad = item.value;
          break;
        case 'venue':
          venue = item.value?.venue ?? null;
          pairCreatedAtMs = item.value?.pairCreatedAtMs ?? null;
          pairAddress = item.value?.pairAddress ?? null;
          pairSide = item.value?.pairSide ?? null;
          venueSource = item.value?.source ?? null;
          geckoPoolsAttempted = item.value?.geckoPoolsAttempted ?? null;
          break;
        case 'honeypot':
          honeypot = item.value?.reading ?? null;
          lpLock = item.value?.lpLock ?? null;
          honeypotTransient = item.value?.transient === true;
          break;
        case 'dev':
          if (item.value !== null) {
            devWallets = item.value.devWallets ?? null;
            devPctSupply = item.value.devPctSupply ?? null;
            for (const [k, v] of Object.entries(
              item.value.providerErrors ?? {},
            )) {
              devErrors[`dev:${k}`] = v;
            }
          }
          break;
      }
    }

    const hint = args.geckoLaunchpadHint;
    if (
      launchpad === null &&
      args.chain === 'solana' &&
      args.kind === 'token' &&
      typeof hint === 'string' &&
      GECKO_HINT_LAUNCHPADS.has(hint)
    ) {
      launchpad = launchpadInfo(hint, args.chain, args.address);
      this.logger.log(`launchpad:hint source=gecko hint=${hint} applied=true`);
    } else if (typeof hint === 'string' && hint !== '') {
      const reason =
        launchpad !== null
          ? 'detector-positive'
          : args.chain !== 'solana'
            ? 'chain-gated'
            : args.kind !== 'token'
              ? 'kind-gated'
              : 'not-allowlisted';
      this.logger.log(
        `launchpad:hint source=gecko hint=${hint} applied=false reason=${reason}`,
      );
    }

    if (honeypotTransient && tailNotes['tail:honeypot'] === undefined) {
      tailNotes['tail:honeypot'] = HONEYPOT_TRANSIENT_NOTE;
    }
    if (venueSource === 'dexscreener' && pairSide === 'quote') {
      tailNotes['dexscreener:side'] =
        'best DexScreener pair quotes the requested mint — DSC price/FDV/change withheld (no base-side pair)';
    }

    return {
      launchpad,
      venue,
      pairCreatedAtMs,
      pairAddress,
      pairSide,
      geckoPoolsAttempted,
      devWallets,
      devPctSupply,
      devErrors,
      honeypot,
      lpLock,
      tailNotes,
      tailMs: Math.round(performance.now() - tailStartedAt),
    };
  }

  private async resolveLaunchpad(
    chain: string,
    address: string,
  ): Promise<LaunchpadInfo | null> {
    if (this.launchpad === null || this.launchpad === undefined) return null;
    try {
      return await this.launchpad.detectLaunchpad(chain, address);
    } catch {
      return null;
    }
  }

  private async resolveHoneypot(
    chainId: number,
    key: string,
    address: string,
  ): Promise<HoneypotResolution> {
    const goplus = this.goplus;
    if (goplus === null || goplus === undefined) {
      return { reading: null, lpLock: null, transient: false };
    }
    const nowMs = Date.now();
    if (this.honeypotNegativeMemo.has(key, nowMs)) {
      return { reading: null, lpLock: null, transient: false };
    }
    let probe: HoneypotProbe;
    try {
      probe = await goplus.getTokenSecurity(chainId, address);
    } catch {
      return { reading: null, lpLock: null, transient: true };
    }
    if (probe.kind === 'reading') {
      return {
        reading: this.simVerdictEnabled
          ? probe.reading
          : { ...probe.reading, sim: null },
        lpLock: probe.lpLock,
        transient: false,
      };
    }
    if (probe.kind === 'transient') {
      return { reading: null, lpLock: null, transient: true };
    }
    this.honeypotNegativeMemo.remember(key, nowMs);
    return { reading: null, lpLock: null, transient: false };
  }

  private async resolveVenue(
    chain: string,
    address: string,
  ): Promise<VenueResolution> {
    if (this.dexscreener !== null && this.dexscreener !== undefined) {
      try {
        const best =
          this.discoveryCache !== null && this.discoveryCache !== undefined
            ? await this.discoveryCache.resolveDiscovery(chain, address)
            : await this.dexscreener.getBestPairSummaryForChain(chain, address);
        if (best !== null) {
          return {
            venue: toVenueOrNull({ dexId: best.dexId, labels: best.labels }),
            pairCreatedAtMs: best.pairCreatedAt ?? null,
            pairAddress: nonEmptyTrimmed(best.pairAddress),
            pairSide: dexscreenerPoolSide(
              best.baseToken?.address,
              best.quoteToken?.address,
              address,
            ),
            source: 'dexscreener',
            geckoPoolsAttempted: null,
          };
        }
      } catch {
        // Fall through to GeckoTerminal.
      }
    }
    if (
      this.geckoterminal === null ||
      this.geckoterminal === undefined ||
      !GECKO_SUPPORTED_CHAINS.includes(chain)
    ) {
      return {
        venue: null,
        pairCreatedAtMs: null,
        pairAddress: null,
        pairSide: null,
        source: null,
        geckoPoolsAttempted: null,
      };
    }
    try {
      const slug = GECKO_NETWORK_SLUGS[chain] ?? chain;
      const pools = await this.geckoterminal.getTokenPools(slug, address);
      const pick = selectPoolQuote(pools, address);
      if (pick === null || pick.dexId === null) {
        return {
          venue: null,
          pairCreatedAtMs: null,
          pairAddress: null,
          pairSide: null,
          source: null,
          geckoPoolsAttempted: { status: 'ok', pools },
        };
      }
      return {
        venue: toVenueOrNull({ dexId: pick.dexId, labels: [] }),
        pairCreatedAtMs: pick.poolCreatedAtMs ?? null,
        pairAddress: nonEmptyTrimmed(pick.poolAddress),
        pairSide: pick.side ?? null,
        source: 'geckoterminal',
        geckoPoolsAttempted: { status: 'ok', pools },
      };
    } catch {
      return {
        venue: null,
        pairCreatedAtMs: null,
        pairAddress: null,
        pairSide: null,
        source: null,
        geckoPoolsAttempted: { status: 'failed' },
      };
    }
  }
}
