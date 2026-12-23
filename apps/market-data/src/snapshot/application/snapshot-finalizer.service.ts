import { Injectable, Logger } from '@nestjs/common';
import type { AddressIdVo } from 'address/domain/address-id.vo';
import type { AggregationOutcome } from 'aggregators/application/snapshot-aggregator.service';
import type { LaunchpadInfo } from 'launchpad/domain/launchpad-info';
import type { BondingCurveReading } from 'provider/infrastructure/onchain/onchain-solana.reader';
import type {
  AddressSnapshot,
  BondingCurveInfo,
} from '../domain/snapshot.types';
import {
  toIsoPairCreatedAt,
  type SnapshotVenue,
} from '../domain/snapshot-venue';
import {
  applyMetadataIdentity,
  assembleProviderErrors,
  buildLiveSnapshotCard,
  mergeVenueAndPairCreatedAt,
  sealSnapshotQuote,
} from '../domain/snapshot-card.builder';
import {
  SnapshotFanoutPipelineService,
  type PreparedFetcherChain,
} from './snapshot-fanout-pipeline.service';
import type { DirectFastPathResult } from './direct-fast-path.service';
import {
  SnapshotTailEnrichmentService,
  type TAIL_TIMEOUT,
} from './snapshot-tail-enrichment.service';
import { SnapshotOhlcvDerivationService } from './snapshot-ohlcv-derivation.service';
import { SnapshotFdvAthService } from './snapshot-fdv-ath.service';
import { SnapshotReplayPersistenceService } from './snapshot-replay-persistence.service';

export interface FinalizeSnapshotInput {
  readonly knownId: string;
  readonly inputValue: string;
  readonly kind: string;
  readonly id: AddressIdVo;
  readonly supporting: ReadonlyArray<string>;
  readonly outcome: AggregationOutcome;
  readonly launchpad: {
    readonly resolved: boolean;
    readonly value: LaunchpadInfo | null;
  };
  readonly bondingCurve: BondingCurveInfo | null;
  readonly venue: {
    readonly resolved: boolean;
    readonly value: SnapshotVenue | null;
    readonly pairCreatedAt: number | null;
    readonly pairAddress: string | null;
    readonly pairSide: 'base' | 'quote' | null;
  };
  readonly skipDevHoldings: boolean;
  readonly skipHoneypot: boolean;
  readonly breakerSkipped: ReadonlyArray<string>;
  readonly breakerAdmitted: ReadonlyArray<string>;
  readonly governor: {
    readonly key: string;
    readonly value: string;
  } | null;
  readonly outcomeIsAggregate: boolean;
  readonly rotationNotes: ReadonlyArray<{
    readonly key: string;
    readonly value: string;
  }>;
}

export interface FinalizeContext {
  readonly knownId: string;
  readonly inputValue: string;
  readonly kind: string;
  readonly id: AddressIdVo;
  readonly supporting: ReadonlyArray<string>;
}

export function buildFastPathFinalizeInput(
  ctx: FinalizeContext,
  prepared: PreparedFetcherChain,
  fast: DirectFastPathResult,
  rotationNotes: FinalizeSnapshotInput['rotationNotes'],
): FinalizeSnapshotInput {
  return {
    knownId: ctx.knownId,
    inputValue: ctx.inputValue,
    kind: ctx.kind,
    id: ctx.id,
    supporting: ctx.supporting,
    outcome: fast.outcome,
    launchpad: { resolved: true, value: fast.launchpad },
    bondingCurve: fast.bondingCurve,
    venue: {
      resolved: true,
      value: fast.venue,
      pairCreatedAt: fast.pairCreatedAt,
      pairAddress: fast.pairAddress,
      pairSide: fast.pairSide,
    },
    skipDevHoldings: true,
    skipHoneypot: true,
    breakerSkipped: prepared.breakerSkipped,
    breakerAdmitted: [],
    governor: prepared.governor,
    outcomeIsAggregate: false,
    rotationNotes,
  };
}

export function buildFanoutFinalizeInput(
  ctx: FinalizeContext,
  prepared: PreparedFetcherChain,
  outcome: AggregationOutcome,
  bondingCurve: BondingCurveInfo | null,
  rotationNotes: FinalizeSnapshotInput['rotationNotes'],
): FinalizeSnapshotInput {
  return {
    knownId: ctx.knownId,
    inputValue: ctx.inputValue,
    kind: ctx.kind,
    id: ctx.id,
    supporting: ctx.supporting,
    outcome,
    launchpad: { resolved: false, value: null },
    bondingCurve,
    venue: {
      resolved: false,
      value: null,
      pairCreatedAt: null,
      pairAddress: null,
      pairSide: null,
    },
    skipDevHoldings: false,
    skipHoneypot: false,
    breakerSkipped: prepared.breakerSkipped,
    breakerAdmitted: prepared.breakerAdmitted,
    governor: prepared.governor,
    outcomeIsAggregate: true,
    rotationNotes,
  };
}

/**
 * Post-outcome pipeline finalizer: tail enrichment -> OHLC derivation
 * -> venue/pairCreatedAt merge -> pure quote sealing -> historical FDV
 * ATH (strictly BEFORE history save) -> provider telemetry -> error
 * assembly -> stale-floor / pending-aging fallback -> metadata identity
 * fallback -> live card build -> history persistence.
 *
 * Intentionally does NOT inject `CacheService` (cache policy lives
 * exclusively in `AddressSnapshotService`).
 */
@Injectable()
export class SnapshotFinalizerService {
  private readonly logger = new Logger(SnapshotFinalizerService.name);

  public constructor(
    private readonly fanoutPipeline: SnapshotFanoutPipelineService,
    private readonly tailEnrichment: SnapshotTailEnrichmentService,
    private readonly ohlcvDerivation: SnapshotOhlcvDerivationService,
    private readonly fdvAth: SnapshotFdvAthService,
    private readonly replayPersistence: SnapshotReplayPersistenceService,
  ) {}

  public startPumpCurve(
    chain: string,
    kind: string,
    address: string,
  ): Promise<BondingCurveReading | null | typeof TAIL_TIMEOUT> | null {
    return this.tailEnrichment.startPumpCurve(chain, kind, address);
  }

  public resolvePumpCurve(
    curveP: Promise<BondingCurveReading | null | typeof TAIL_TIMEOUT> | null,
  ): Promise<BondingCurveInfo | null> {
    return this.tailEnrichment.resolvePumpCurve(curveP);
  }

  public async finalizeFanout(
    ctx: FinalizeContext,
    prepared: PreparedFetcherChain,
    outcome: AggregationOutcome,
    curveP: Promise<BondingCurveReading | null | typeof TAIL_TIMEOUT> | null,
    rotationNotes: FinalizeSnapshotInput['rotationNotes'],
  ): Promise<{ readonly snapshot: AddressSnapshot; readonly tailMs: number }> {
    const bondingCurve = await this.tailEnrichment.resolvePumpCurve(curveP);
    return this.finalize(
      buildFanoutFinalizeInput(
        ctx,
        prepared,
        outcome,
        bondingCurve,
        rotationNotes,
      ),
    );
  }

  public async finalize(
    args: FinalizeSnapshotInput,
  ): Promise<{ readonly snapshot: AddressSnapshot; readonly tailMs: number }> {
    const { knownId, inputValue, kind, id, supporting, outcome } = args;
    const tail = await this.tailEnrichment.resolveTailExtras({
      chain: knownId,
      address: inputValue,
      kind,
      idKey: id.key,
      launchpad: args.launchpad,
      venue: args.venue,
      skipDevHoldings: args.skipDevHoldings,
      skipHoneypot: args.skipHoneypot,
      geckoLaunchpadHint: outcome.quote.geckoLaunchpadHint,
    });
    const derivedResolution =
      await this.ohlcvDerivation.resolveDerivedChange24h(
        knownId,
        inputValue,
        outcome.quote.priceChange24h,
        {
          priceUsd: outcome.quote.priceUsd,
          totalSupply: outcome.quote.totalSupply,
          maxSupply: outcome.quote.maxSupply,
        },
        { key: id.key, kind },
        {
          geckoPoolsAttempted: tail.geckoPoolsAttempted,
          geckoFetcherMissed: outcome.errors['geckoterminal'] !== undefined,
        },
      );
    const mergedVenueAndPair = mergeVenueAndPairCreatedAt({
      venue: tail.venue,
      pairCreatedAtMs: tail.pairCreatedAtMs,
      market: derivedResolution.market,
      tailNotes: tail.tailNotes,
    });
    const pairCreatedAt = toIsoPairCreatedAt(
      mergedVenueAndPair.mergedPairCreatedAtMs,
    );
    const sealedQuote = sealSnapshotQuote({
      chain: knownId,
      address: inputValue,
      outcomeQuote: outcome.quote,
      outcomeSources: outcome.sources,
      derivedChange24h: derivedResolution.change,
      derivedSource: derivedResolution.source,
      market: derivedResolution.market,
      lpLock: tail.lpLock,
      bondingCurve: args.bondingCurve,
    });
    for (const line of sealedQuote.debugLogs) {
      this.logger.debug(line);
    }
    const { quote, sources } = sealedQuote;
    const quoteFailed = outcome.allFailed && derivedResolution.change === null;

    // Anti-masking invariant: resolve historical FDV ATH strictly BEFORE
    // persisting the current snapshot row.
    const fdvAth = await this.fdvAth.resolveForLiveSnapshot({
      key: id.key,
      chain: knownId,
      address: inputValue,
      kind,
      totalSupply: quote.totalSupply,
      maxSupply: quote.maxSupply,
      pairAddress: tail.pairAddress,
      pairSide: tail.pairSide,
      pairCreatedAtMs: mergedVenueAndPair.mergedPairCreatedAtMs,
      liveFdvUsd: quote.fdvUsd,
    });

    this.fanoutPipeline.recordProviderTelemetry({
      sources,
      outcomeErrors: outcome.errors,
      breakerAdmitted: args.breakerAdmitted,
      outcomeIsAggregate: args.outcomeIsAggregate,
    });
    const providerErrors = assembleProviderErrors({
      outcomeErrors: outcome.errors,
      breakerSkipped: args.breakerSkipped,
      governor: args.governor,
      tailNotes: mergedVenueAndPair.tailNotes,
      rotationNotes: args.rotationNotes,
      fastPathSkipNotes: this.tailEnrichment.buildFastPathSkipNotes({
        chain: knownId,
        kind,
        skipDevHoldings: args.skipDevHoldings,
        skipHoneypot: args.skipHoneypot,
      }),
      devErrors: tail.devErrors,
    });

    if (quoteFailed && tail.devWallets === null) {
      const fallback = await this.replayPersistence.tryBuildStaleFloorOrAging({
        knownId,
        inputValue,
        kind,
        id,
        supporting,
        providerErrors,
        launchpad: tail.launchpad,
        venue: mergedVenueAndPair.venue,
        pairCreatedAt,
        honeypot: tail.honeypot,
        fdvAth,
      });
      if (fallback !== null) {
        return { snapshot: fallback.snapshot, tailMs: tail.tailMs };
      }
    }

    const metadataIdentity =
      outcome.quote.identityProvenance !== null &&
      outcome.quote.identityProvenance !== undefined
        ? null
        : await this.tailEnrichment.resolveMetadataIdentity(
            knownId,
            kind,
            inputValue,
            quote,
            providerErrors,
          );
    const resolvedQuote = applyMetadataIdentity(
      quote,
      outcome.quote.identityProvenance,
      metadataIdentity,
    );
    const snapshot = buildLiveSnapshotCard({
      id,
      status: quoteFailed && tail.devWallets === null ? 'pending' : 'ready',
      assetId: await this.replayPersistence.resolveAssetId(
        knownId,
        inputValue,
        resolvedQuote,
      ),
      launchpad: tail.launchpad,
      venue: mergedVenueAndPair.venue,
      pairCreatedAt,
      honeypot: tail.honeypot,
      fdvAth,
      supporting,
      sources,
      providerErrors,
      resolvedQuote,
      bondingCurve: args.bondingCurve,
      devWallets: tail.devWallets,
      devPctSupply: tail.devPctSupply,
    });
    await this.replayPersistence.saveLiveSnapshot({
      snapshot,
      resolvedQuote,
      devWallets: tail.devWallets,
      devPctSupply: tail.devPctSupply,
      sources,
      providerErrors,
    });
    return { snapshot, tailMs: tail.tailMs };
  }
}
