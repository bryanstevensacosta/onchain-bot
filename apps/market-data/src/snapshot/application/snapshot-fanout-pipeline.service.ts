import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ProviderRegistryService } from 'provider/application/provider-registry.service';
import { RateLimiterPort } from 'rate-limiter/domain/rate-limiter.port';
import { resolveProviderOutboundBudget } from 'rate-limiter/domain/provider-outbound-limits';
import {
  SnapshotAggregatorService,
  type AggregationOutcome,
} from 'aggregators/application/snapshot-aggregator.service';
import { AggregationPolicyPort } from 'aggregators/domain/aggregation-policy.port';
import { applyOutboundRateLimit } from 'provider/infrastructure/quote-fetchers/rate-limited-fetchers';
import { applySingleRetryFetchers } from 'provider/infrastructure/quote-fetchers/fetcher-retry';
import {
  selectPreferredQuote,
  TOLERANCE_DEFAULT_BPS,
} from 'provider/infrastructure/onchain/evm-tolerance';
import { CircuitBreakerService } from 'shared/infrastructure/rate-limiter/application/circuit-breaker.service';
import { snapshotBreakerKey } from 'shared/infrastructure/rate-limiter/domain/snapshot-breaker-key';
import {
  SNAPSHOT_PROVIDER_TIMEOUT_MS,
  SNAPSHOT_QUOTE_FIELDS,
  SNAPSHOT_QUOTE_PROVIDERS,
  type QuoteFetcher,
  type SnapshotQuote,
} from '../domain/snapshot-quote.types';
import { resolveFanoutDeadlineMs } from '../domain/snapshot-latency';
import {
  QuotaGovernorService,
  quotaGovernorTierOf,
  type QuotaGovernorTier,
} from './quota-governor.service';

export { snapshotBreakerKey };

export interface PreparedFetcherChain {
  readonly retried: ReadonlyArray<QuoteFetcher>;
  readonly breakerSkipped: ReadonlyArray<string>;
  readonly breakerAdmitted: ReadonlyArray<string>;
  readonly halfOpenKey: string | null;
  readonly governor: {
    readonly key: string;
    readonly value: string;
  } | null;
  readonly shedCount: number;
}

export interface ProviderTelemetryInput {
  readonly sources: ReadonlyArray<string>;
  readonly outcomeErrors: Readonly<Record<string, string>>;
  readonly breakerAdmitted: ReadonlyArray<string>;
  readonly outcomeIsAggregate: boolean;
}

/**
 * Quote-provider fan-out pipeline: policy ordering, quota governor
 * evaluation (single read point), outbound token-bucket gating,
 * circuit-breaker skip + single half-open probe, single retry,
 * deadline-bounded fan-out, unified breaker/registry telemetry, and
 * background fast-path tolerance check.
 */
@Injectable()
export class SnapshotFanoutPipelineService {
  private readonly logger = new Logger(SnapshotFanoutPipelineService.name);
  private readonly fanoutDeadlineMs: number = resolveFanoutDeadlineMs(
    process.env['SNAPSHOT_FANOUT_DEADLINE_MS'],
  );
  private halfOpenProbeInFlight: string | null = null;

  public constructor(
    private readonly providers: ProviderRegistryService,
    private readonly aggregator: SnapshotAggregatorService,
    @Optional()
    @Inject(SNAPSHOT_QUOTE_PROVIDERS)
    private readonly fetchers: ReadonlyArray<QuoteFetcher> | null = null,
    @Optional()
    @Inject(RateLimiterPort)
    private readonly outbound: RateLimiterPort | null = null,
    @Optional()
    @Inject(AggregationPolicyPort)
    private readonly policy: AggregationPolicyPort | null = null,
    @Optional()
    @Inject(CircuitBreakerService)
    private readonly breaker: CircuitBreakerService | null = null,
    @Optional()
    @Inject(QuotaGovernorService)
    private readonly governor: QuotaGovernorService | null = null,
  ) {}

  public listSupportingProviders(chainId: string): ReadonlyArray<string> {
    return this.providers
      .listProviders()
      .filter((provider) => provider.supportsChains.includes(chainId))
      .map((provider) => provider.name);
  }

  public breakerStates(): Record<string, string> {
    const states: Record<string, string> = {};
    for (const provider of this.providers.listProviders()) {
      states[provider.name] =
        this.breaker?.getState(snapshotBreakerKey(provider.name)) ?? 'closed';
    }
    return states;
  }

  public prepareFetcherChain(
    kind: string,
    knownId: string,
    inputValue: string,
  ): PreparedFetcherChain {
    const active = (this.fetchers ?? []).filter((fetcher) =>
      fetcher.supportsChains.includes(knownId),
    );
    const ordered =
      this.policy === null
        ? active
        : this.policy.orderFetchers(active, {
            kind,
            chain: knownId,
            address: inputValue,
            fields: [...SNAPSHOT_QUOTE_FIELDS],
            quota: {},
            credits: {},
          });
    const governed = this.applyGovernorTierSkip(ordered);
    const gated = applyOutboundRateLimit(
      governed.admitted,
      this.outbound,
      (name: string) =>
        resolveProviderOutboundBudget(this.providers.listProviders(), name),
    );
    const breakerGate = this.applyBreakerGate(gated);
    const retried = applySingleRetryFetchers(breakerGate.admitted);
    return {
      retried,
      breakerSkipped: breakerGate.skipped,
      breakerAdmitted: breakerGate.admitted.map((fetcher) => fetcher.name),
      halfOpenKey: breakerGate.halfOpenKey,
      governor: governed.note,
      shedCount: governed.skipped.length,
    };
  }

  public startFanout(
    knownId: string,
    inputValue: string,
    retried: ReadonlyArray<QuoteFetcher>,
    halfOpenKey: string | null,
  ): Promise<AggregationOutcome> {
    return this.aggregator
      .aggregate(knownId, inputValue, retried, SNAPSHOT_PROVIDER_TIMEOUT_MS, {
        deadlineMs: this.fanoutDeadlineMs,
      })
      .finally(() => {
        if (
          halfOpenKey !== null &&
          this.halfOpenProbeInFlight === halfOpenKey
        ) {
          this.halfOpenProbeInFlight = null;
        }
      });
  }

  public recordProviderTelemetry(args: ProviderTelemetryInput): void {
    const knownFetcherNames = new Set(
      this.providers.listProviders().map((provider) => provider.name),
    );
    for (const source of args.sources) {
      this.providers.recordSuccess(source, 0);
      if (knownFetcherNames.has(source)) {
        this.recordBreakerSuccess(source);
      }
    }
    for (const name of Object.keys(args.outcomeErrors)) {
      if (!args.sources.includes(name)) {
        this.providers.recordFailure(name, args.outcomeErrors[name]);
      }
    }
    if (args.outcomeIsAggregate) {
      for (const name of args.breakerAdmitted) {
        if (!knownFetcherNames.has(name)) continue;
        if (args.sources.includes(name) || name in args.outcomeErrors) continue;
        this.recordBreakerSuccess(name);
      }
    }
  }

  public observeGovernor(
    providerErrors: Readonly<Record<string, string>>,
  ): void {
    try {
      this.governor?.observe(providerErrors);
    } catch {
      // Metric-only — never throws into the serve path.
    }
  }

  public compareToleranceInBackground(
    fanoutP: Promise<AggregationOutcome>,
    chain: string,
    address: string,
    directQuote: Partial<SnapshotQuote>,
  ): void {
    void (async () => {
      try {
        const started = performance.now();
        const outcome = await fanoutP;
        const elapsedMs = Math.round(performance.now() - started);
        const check = selectPreferredQuote(directQuote, outcome.quote);
        if (check.diverged) {
          this.logger.warn(
            `direct-fast-path tolerance diverged ` +
              `${check.divergeBps?.toFixed(1)}bps beyond ${TOLERANCE_DEFAULT_BPS}bps ` +
              `(chain=${chain} address=${address} direct=${directQuote.priceUsd} ` +
              `aggregator=${outcome.quote.priceUsd} bgFanoutMs=${elapsedMs})`,
          );
        } else {
          this.logger.log(
            `direct-fast-path tolerance ok (chain=${chain} direct=${directQuote.priceUsd} ` +
              `aggregator=${outcome.quote.priceUsd} bgFanoutMs=${elapsedMs})`,
          );
        }
      } catch (err) {
        this.logger.debug(
          `direct-fast-path background fan-out failed: ${(err as Error).message}`,
        );
      }
    })();
  }

  private recordBreakerSuccess(providerName: string): void {
    const key = snapshotBreakerKey(providerName);
    const before = this.breaker?.getState(key);
    this.breaker?.recordSuccess(key);
    if (before !== undefined && before !== null && before !== 'closed') {
      this.logger.log(`breaker closed: ${providerName}`);
    }
  }

  private applyBreakerGate(fetchers: ReadonlyArray<QuoteFetcher>): {
    readonly admitted: ReadonlyArray<QuoteFetcher>;
    readonly skipped: ReadonlyArray<string>;
    readonly halfOpenKey: string | null;
  } {
    if (this.breaker === null || this.breaker === undefined) {
      return { admitted: fetchers, skipped: [], halfOpenKey: null };
    }
    const admitted: Array<QuoteFetcher> = [];
    const skipped: Array<string> = [];
    let halfOpenKey: string | null = null;
    const probeBusy = this.halfOpenProbeInFlight !== null;
    for (const fetcher of fetchers) {
      const key = snapshotBreakerKey(fetcher.name);
      if (!this.breaker.canExecute(key)) {
        skipped.push(fetcher.name);
        continue;
      }
      if (this.breaker.getState(key) === 'half-open') {
        if (probeBusy || halfOpenKey !== null) {
          skipped.push(fetcher.name);
          continue;
        }
        halfOpenKey = key;
        this.halfOpenProbeInFlight = key;
        this.logger.log(
          `breaker half-open probe admitted (single cheapest): ${fetcher.name}`,
        );
      }
      admitted.push(fetcher);
    }
    return { admitted, skipped, halfOpenKey };
  }

  private applyGovernorTierSkip(ordered: ReadonlyArray<QuoteFetcher>): {
    readonly admitted: ReadonlyArray<QuoteFetcher>;
    readonly skipped: ReadonlyArray<string>;
    readonly note: {
      readonly key: string;
      readonly value: string;
    } | null;
  } {
    if (this.governor === null || this.governor === undefined) {
      return { admitted: ordered, skipped: [], note: null };
    }
    const openBreakers = Object.values(this.breakerStates()).filter(
      (state) => state !== 'closed',
    ).length;
    const { level, skipTiers } = this.governor.evaluate(openBreakers);
    if (level === 0 || skipTiers.length === 0) {
      return { admitted: ordered, skipped: [], note: null };
    }
    const shed = new Set<QuotaGovernorTier>(skipTiers);
    const admitted = ordered.filter(
      (fetcher) => !shed.has(quotaGovernorTierOf(fetcher.name)),
    );
    const skipped = ordered
      .filter((fetcher) => shed.has(quotaGovernorTierOf(fetcher.name)))
      .map((fetcher) => fetcher.name);
    const tierNames = [...shed].sort().join('+');
    this.logger.warn(
      `governor shed Tier-${tierNames} (${skipped.join(',') || 'none'}) at pressure L${level} — fail-open (Tier-0 live)`,
    );
    return {
      admitted,
      skipped,
      note: {
        key: `governor:shed-tier-${tierNames}`,
        value:
          `skipped ${skipped.join(',') || 'none'} at pressure L${level} ` +
          `(${openBreakers} breakers open) — Tier-0 live, fail-open`,
      },
    };
  }
}
