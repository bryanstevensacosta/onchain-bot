import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ChainCatalogPort } from 'chain/application/ports/chain-catalog.port';
import { CacheService } from 'cache/application/cache.service';
import { AddressIdVo } from 'address/domain/address-id.vo';
import { AddressKindDetectorService } from 'address/application/address-kind-detector.service';
import type {
  AddressSnapshot,
  AddressSnapshotInput,
} from '../domain/snapshot.types';
import { SNAPSHOT_CACHE_TTL_SECONDS } from '../domain/snapshot-quote.types';
import { isIdentitylessTokenShell } from '../domain/snapshot-latency';
import {
  formatExistenceGateAuditLine,
  formatFanoutAuditLine,
  formatFastPathAuditLine,
  formatSwrNowAuditLine,
  newServeRequestId,
  sanitizeAuditValue,
} from '../domain/snapshot-serve-audit';
import { buildInvalidSnapshotCard } from '../domain/snapshot-card.builder';
import {
  DIRECT_FAST_PATH_DEADLINE_MS,
  DirectFastPathService,
} from './direct-fast-path.service';
import { SingleflightService } from './singleflight.service';
import {
  AddressExistenceService,
  type ExistenceProbeResult,
} from './address-existence.service';
import { SnapshotFanoutPipelineService } from './snapshot-fanout-pipeline.service';
import { SnapshotReplayPersistenceService } from './snapshot-replay-persistence.service';
import {
  buildFastPathFinalizeInput,
  SnapshotFinalizerService,
  type FinalizeContext,
  type FinalizeSnapshotInput,
} from './snapshot-finalizer.service';

export {
  dexscreenerPoolSide,
  nonEmptyTrimmed,
  toIsoPairCreatedAt,
} from '../domain/snapshot-venue';
export { SNAPSHOT_BONDING_CURVE_REPLAY_MAX_AGE_MS } from '../domain/snapshot-bonding-curve-replay';
export {
  GECKO_HINT_LAUNCHPADS,
  METADATA_IDENTITY_BUDGET_MS,
  runTailCapped,
  SNAPSHOT_PUMP_CURVE_TIMEOUT_MS,
  SNAPSHOT_TAIL_CONCURRENCY,
  SNAPSHOT_TAIL_EXTRA_TIMEOUT_MS,
  SNAPSHOT_TAIL_LAUNCHPAD_TIMEOUT_MS_DEFAULT,
} from './snapshot-tail-enrichment.service';
export { snapshotBreakerKey } from './snapshot-fanout-pipeline.service';

interface ServeContext extends FinalizeContext {
  readonly cacheKey: string;
}

const elapsedMs = (since: number): number =>
  Math.round(performance.now() - since);

/**
 * Thin pipeline orchestrator for `apps/market-data/src/snapshot/` (R1).
 *
 * Exclusively owns `CacheService` read/write policy, singleflight entry
 * deduplication, SWR/existence/fast-path/fan-out serve routing,
 * serve-audit log emission, and background refresh scheduling.
 */
@Injectable()
export class AddressSnapshotService {
  private readonly logger = new Logger(AddressSnapshotService.name);
  private refreshInFlight: Promise<void> | null = null;

  public constructor(
    private readonly catalog: ChainCatalogPort,
    private readonly kinds: AddressKindDetectorService,
    private readonly fanoutPipeline: SnapshotFanoutPipelineService,
    private readonly replayPersistence: SnapshotReplayPersistenceService,
    private readonly finalizer: SnapshotFinalizerService,
    @Optional()
    @Inject(CacheService)
    private readonly cache: CacheService | null = null,
    @Optional()
    @Inject(DirectFastPathService)
    private readonly fastPath: DirectFastPathService | null = null,
    @Optional()
    @Inject(SingleflightService)
    private readonly singleflight: SingleflightService | null = null,
    @Optional()
    @Inject(AddressExistenceService)
    private readonly existence: AddressExistenceService | null = null,
  ) {}

  public breakerStates(): Record<string, string> {
    return this.fanoutPipeline.breakerStates();
  }

  public backgroundRefreshHandle(): Promise<void> | null {
    return this.refreshInFlight;
  }

  public async getSnapshot(
    input: AddressSnapshotInput,
  ): Promise<AddressSnapshot> {
    const entryStartedAt = performance.now();
    const chain = (input.chain ?? '').trim();
    if (chain === '') {
      throw new NotFoundException('Chain qualifier is required');
    }
    const known = await this.catalog.findById(chain);
    if (known === null) {
      throw new NotFoundException(`Unknown chain: ${chain}`);
    }
    const kind = await this.kinds.detect({
      chain: known.id,
      value: input.value,
      kindHint: input.kindHint,
      probe: input.probe ?? null,
    });
    const kindMs = elapsedMs(entryStartedAt);
    const id = AddressIdVo.from(known.id, input.value, kind);
    const supporting = this.fanoutPipeline.listSupportingProviders(known.id);
    // Solana Base58 addresses are case-sensitive: preserve raw trimmed
    // case in the short-TTL cache/singleflight key so a wrong-case
    // `invalid` verdict cannot poison the canonical mixed-case mint.
    const cacheAddress =
      known.family === 'SOLANA' || known.id === 'solana'
        ? input.value.trim()
        : id.address;
    const cacheKey = `snapshot:${id.chain}:${cacheAddress}:${id.kind}`;
    const ctx: ServeContext = {
      knownId: known.id,
      inputValue: input.value,
      cacheKey,
      kind,
      id,
      supporting,
    };
    const run = () => this.getSnapshotInner(ctx, kindMs);
    return this.singleflight ? this.singleflight.run(cacheKey, run) : run();
  }

  private async getSnapshotInner(
    ctx: ServeContext,
    kindMs: number,
  ): Promise<AddressSnapshot> {
    const startedAt = performance.now();
    const { knownId, inputValue, cacheKey, kind } = ctx;
    const auditBase = () => ({
      chain: knownId,
      requestId,
      requestedLabel,
      servedAt: new Date().toISOString(),
      totalMs: elapsedMs(startedAt),
    });
    const requestId = newServeRequestId();
    const requestedLabel = sanitizeAuditValue(inputValue);

    if (this.cache) {
      const cached = await this.cache.get<AddressSnapshot>(cacheKey);
      if (cached !== null) {
        if (cached.status === 'pending') {
          this.replayPersistence.recordCachedPendingMetric();
        }
        return cached;
      }
    }

    const swrStartedAt = performance.now();
    const swr = await this.replayPersistence.tryBuildSwrReplay(ctx);
    if (swr !== null) {
      const swrMs = elapsedMs(swrStartedAt);
      const refresh = this.startBackgroundRefresh(ctx);
      this.logger.log(
        formatSwrNowAuditLine({
          ...auditBase(),
          snapshot: swr,
          swrMs,
          refresh,
        }),
      );
      return swr;
    }

    const existenceStartedAt = performance.now();
    const existence = await this.probeExistence(knownId, inputValue, kind);
    const existenceMs = elapsedMs(existenceStartedAt);
    if (existence !== null && existence.verdict === 'missing') {
      const invalid = await this.serveInvalid(ctx, {
        existence: existence.reason,
      });
      this.logger.log(
        formatExistenceGateAuditLine({
          ...auditBase(),
          snapshot: invalid,
          existenceMs,
          kindMs,
        }),
      );
      return invalid;
    }

    const existenceLabel = existence === null ? 'skipped' : existence.verdict;
    const prepared = this.fanoutPipeline.prepareFetcherChain(
      kind,
      knownId,
      inputValue,
    );
    const fanoutP = this.fanoutPipeline.startFanout(
      knownId,
      inputValue,
      prepared.retried,
      prepared.halfOpenKey,
    );
    const curveP = this.finalizer.startPumpCurve(knownId, kind, inputValue);
    const fastStartedAt = performance.now();
    const fast = this.fastPath
      ? await this.fastPath.tryResolve(
          { chain: knownId, address: inputValue, kind },
          DIRECT_FAST_PATH_DEADLINE_MS,
        )
      : null;
    const directMs = elapsedMs(fastStartedAt);
    const rotationNotes = this.fastPath?.drainRotationNotes?.() ?? [];

    const pathAudit = (snapshot: AddressSnapshot, tailMs: number) => ({
      ...auditBase(),
      snapshot,
      directMs,
      kindMs,
      tailMs,
      breakerSkipped: prepared.breakerSkipped.length,
      governorShed: prepared.shedCount,
      existenceLabel,
      existenceMs,
    });

    if (fast !== null) {
      const built = await this.finalizeAndCache(
        buildFastPathFinalizeInput(ctx, prepared, fast, rotationNotes),
        cacheKey,
      );
      this.fanoutPipeline.observeGovernor(built.snapshot.providerErrors);
      this.logger.log(
        formatFastPathAuditLine({
          ...pathAudit(built.snapshot, built.tailMs),
          discoveryMs: fast.timings.discoveryMs,
        }),
      );
      this.fanoutPipeline.compareToleranceInBackground(
        fanoutP,
        knownId,
        inputValue,
        fast.outcome.quote,
      );
      return built.snapshot;
    }

    const fanoutStartedAt = performance.now();
    const outcome = await fanoutP;
    const fanoutMs = elapsedMs(fanoutStartedAt);
    const built = await this.finalizer.finalizeFanout(
      ctx,
      prepared,
      outcome,
      curveP,
      rotationNotes,
    );
    await this.writeCacheIfEligible(cacheKey, built.snapshot);
    this.fanoutPipeline.observeGovernor(built.snapshot.providerErrors);
    this.logger.log(
      formatFanoutAuditLine({
        ...pathAudit(built.snapshot, built.tailMs),
        fanoutMs,
      }),
    );
    return built.snapshot;
  }

  private async finalizeAndCache(
    args: FinalizeSnapshotInput,
    cacheKey: string,
  ): Promise<{ readonly snapshot: AddressSnapshot; readonly tailMs: number }> {
    const built = await this.finalizer.finalize(args);
    await this.writeCacheIfEligible(cacheKey, built.snapshot);
    return built;
  }

  private async probeExistence(
    knownId: string,
    inputValue: string,
    kind: string,
  ): Promise<ExistenceProbeResult | null> {
    if (!this.existence || (kind !== 'token' && kind !== 'unknown')) {
      return null;
    }
    try {
      return await this.existence.probe(knownId, inputValue, kind);
    } catch {
      return null;
    }
  }

  private async serveInvalid(
    ctx: ServeContext,
    providerErrors: Record<string, string>,
  ): Promise<AddressSnapshot> {
    this.replayPersistence.clearAging(ctx.id.key, ctx.kind);
    const invalid = buildInvalidSnapshotCard({
      id: ctx.id,
      supporting: ctx.supporting,
      providerErrors,
    });
    await this.replayPersistence.saveInvalidHistory(invalid);
    await this.writeCacheIfEligible(ctx.cacheKey, invalid);
    return invalid;
  }

  private async writeCacheIfEligible(
    cacheKey: string,
    snapshot: AddressSnapshot,
  ): Promise<void> {
    if (!this.cache) return;
    if (
      snapshot.status === 'invalid' ||
      (snapshot.status === 'ready' &&
        !snapshot.stale &&
        !isIdentitylessTokenShell(snapshot))
    ) {
      await this.cache.set(cacheKey, snapshot, SNAPSHOT_CACHE_TTL_SECONDS);
    }
  }

  private startBackgroundRefresh(ctx: ServeContext): 'started' | 'deduped' {
    const refreshKey = `refresh:${ctx.cacheKey}`;
    const sf = this.singleflight;
    const track = (work: Promise<void>) => {
      this.refreshInFlight = work.then(() => undefined).catch(() => undefined);
    };
    if (sf) {
      if (sf.has(refreshKey)) {
        track(sf.run(refreshKey, () => Promise.resolve()));
        return 'deduped';
      }
      track(sf.run(refreshKey, () => this.runBackgroundRefresh(ctx)));
      return 'started';
    }
    track(this.runBackgroundRefresh(ctx));
    return 'started';
  }

  private async runBackgroundRefresh(ctx: ServeContext): Promise<void> {
    const { knownId, inputValue, kind } = ctx;
    const existence = await this.probeExistence(knownId, inputValue, kind);
    if (existence !== null && existence.verdict === 'missing') {
      await this.serveInvalid(ctx, { existence: existence.reason });
      return;
    }
    const prepared = this.fanoutPipeline.prepareFetcherChain(
      kind,
      knownId,
      inputValue,
    );
    const curveP = this.finalizer.startPumpCurve(knownId, kind, inputValue);
    const outcome = await this.fanoutPipeline.startFanout(
      knownId,
      inputValue,
      prepared.retried,
      prepared.halfOpenKey,
    );
    if (outcome.allFailed) return;
    const built = await this.finalizer.finalizeFanout(
      ctx,
      prepared,
      outcome,
      curveP,
      this.fastPath?.drainRotationNotes?.() ?? [],
    );
    await this.writeCacheIfEligible(ctx.cacheKey, built.snapshot);
  }
}
