import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { AddressIdVo } from 'address/domain/address-id.vo';
import type { LaunchpadInfo } from 'launchpad/domain/launchpad-info';
import { AssetResolverService } from 'asset-registry/application/asset-resolver.service';
import {
  emptySnapshotQuote,
  resolveStaleMaxAgeMs,
  type SnapshotQuote,
} from '../domain/snapshot-quote.types';
import type { AddressSnapshot } from '../domain/snapshot.types';
import type { SnapshotVenue } from '../domain/snapshot-venue';
import type { SnapshotFdvAth } from '../domain/snapshot-fdv-ath';
import type { HoneypotReading } from '../domain/snapshot-honeypot';
import {
  agingEscalationNote,
  hasSnapshotIdentity,
  isIdentitylessTokenShell,
  SNAPSHOT_SWR_MIN_AGE_MS,
  swrNowNote,
} from '../domain/snapshot-latency';
import {
  isStaleTrioValid,
  isTailDegraded,
} from '../domain/snapshot-ttl-policy';
import {
  buildInvalidSnapshotCard,
  buildReplayedSnapshotCard,
} from '../domain/snapshot-card.builder';
import { SNAPSHOT_BONDING_CURVE_REPLAY_MAX_AGE_MS } from '../domain/snapshot-bonding-curve-replay';
import { SNAPSHOT_EXTRAS_REPLAY_MAX_AGE_MS } from '../domain/snapshot-extras-replay';
import {
  SnapshotHistoryRepository,
  type SnapshotHistoryRow,
} from '../infrastructure/snapshot-history.repository';
import { PendingAgingService } from './pending-aging.service';
import {
  deriveSnapshotNullReason,
  SnapshotNullMetricsService,
} from './snapshot-null-metrics.service';

export interface SwrReplayInput {
  readonly knownId: string;
  readonly inputValue: string;
  readonly kind: string;
  readonly id: AddressIdVo;
  readonly supporting: ReadonlyArray<string>;
}

export interface StaleFloorOrAgingInput {
  readonly knownId: string;
  readonly inputValue: string;
  readonly kind: string;
  readonly id: AddressIdVo;
  readonly supporting: ReadonlyArray<string>;
  readonly providerErrors: Record<string, string>;
  readonly launchpad: LaunchpadInfo | null;
  readonly venue: SnapshotVenue | null;
  readonly pairCreatedAt: string | null;
  readonly honeypot: HoneypotReading | null;
  readonly fdvAth: SnapshotFdvAth | null;
}

export type StaleFloorOrAgingResult =
  | { readonly kind: 'stale'; readonly snapshot: AddressSnapshot }
  | { readonly kind: 'invalid'; readonly snapshot: AddressSnapshot }
  | null;

export interface SaveLiveSnapshotInput {
  readonly snapshot: AddressSnapshot;
  readonly resolvedQuote: SnapshotQuote;
  readonly devWallets: AddressSnapshot['devWallets'];
  readonly devPctSupply: number | null;
  readonly sources: ReadonlyArray<string>;
  readonly providerErrors: Record<string, string>;
}

/**
 * History persistence, SWR-now / stale-floor replay, pending-aging
 * escalation, asset-registry resolution, and null-reason metrics.
 *
 * Intentionally does NOT inject `CacheService` (cache policy lives
 * exclusively in `AddressSnapshotService`) and does NOT inject
 * `SnapshotFdvAthService` (SWR-now reads `history.findFdvAth` directly).
 */
@Injectable()
export class SnapshotReplayPersistenceService {
  private readonly logger = new Logger(SnapshotReplayPersistenceService.name);
  private readonly staleMaxAgeMs: number = resolveStaleMaxAgeMs(
    process.env['SNAPSHOT_STALE_MAX_AGE_HOURS'],
  );

  public constructor(
    private readonly history: SnapshotHistoryRepository,
    // Decision #1 (strict parity with pre-refactor AddressSnapshotService):
    // `@Optional()` WITHOUT `@Inject(...)` is preserved intentionally so
    // NestJS DI keeps resolving `null` under strictNullChecks +
    // emitDecoratorMetadata (hand-built specs may still pass a stub).
    // Fixing this latent DI gap belongs in a dedicated PR with
    // asset_registry acceptance coverage.
    @Optional()
    private readonly assets: AssetResolverService | null = null,
    @Optional()
    @Inject(PendingAgingService)
    private readonly aging: PendingAgingService | null = null,
    // Decision #1 (strict parity — see `assets` note above).
    @Optional()
    private readonly nullMetrics: SnapshotNullMetricsService | null = null,
  ) {}

  public clearAging(key: string, kind: string): void {
    this.aging?.clear(key, kind);
  }

  public recordCachedPendingMetric(): void {
    this.nullMetrics?.record('cached');
  }

  public async resolveAssetId(
    chain: string,
    address: string,
    quote: { symbol: string | null; name: string | null },
  ): Promise<string | null> {
    if (this.assets === null || this.assets === undefined) {
      return null;
    }
    try {
      const found = await this.assets.resolve({ chain, contract: address });
      return found.id;
    } catch {
      try {
        const created = await this.assets.upsert({
          chain,
          contract: address,
          symbol: quote.symbol,
          name: quote.name,
        });
        return created.id;
      } catch {
        return null;
      }
    }
  }

  public async saveInvalidHistory(snapshot: AddressSnapshot): Promise<void> {
    await this.history.save({
      key: snapshot.key,
      chain: snapshot.chain,
      address: snapshot.address,
      kind: snapshot.kind,
      status: snapshot.status,
      quote: emptySnapshotQuote(),
      sources: snapshot.sources,
      providerErrors: snapshot.providerErrors,
    });
  }

  public async tryBuildSwrReplay(
    args: SwrReplayInput,
  ): Promise<AddressSnapshot | null> {
    let row: SnapshotHistoryRow | null = null;
    try {
      row = await this.history.findLatestReady(
        args.id.key,
        args.kind,
        this.staleMaxAgeMs,
      );
    } catch {
      return null;
    }
    if (row === null) return null;
    if (args.kind === 'token' && !hasSnapshotIdentity(row.quote)) {
      return null;
    }
    const ageMs = Date.now() - Date.parse(row.createdAt);
    if (!Number.isFinite(ageMs) || ageMs < SNAPSHOT_SWR_MIN_AGE_MS) {
      return null;
    }
    if (!isStaleTrioValid(true, row.createdAt, ageMs)) return null;
    let fdvAth: SnapshotFdvAth | null = null;
    try {
      fdvAth = (await this.history.findFdvAth(args.knownId, args.inputValue))
        .ath;
    } catch {
      fdvAth = null;
    }
    this.aging?.clear(args.id.key, args.kind);
    return buildReplayedSnapshotCard({
      id: args.id,
      supporting: args.supporting,
      rowQuote: row.quote,
      rowSources: row.sources,
      staleAsOf: row.createdAt,
      staleAgeMs: ageMs,
      degraded: false,
      assetId: await this.resolveAssetId(
        args.knownId,
        args.inputValue,
        row.quote,
      ),
      honeypot: null,
      fdvAth,
      providerErrors: { 'swr-now': swrNowNote(ageMs) },
      bondingCurveReplayMaxAgeMs: SNAPSHOT_BONDING_CURVE_REPLAY_MAX_AGE_MS,
      extrasReplayMaxAgeMs: SNAPSHOT_EXTRAS_REPLAY_MAX_AGE_MS,
    });
  }

  public async tryBuildStaleFloorOrAging(
    args: StaleFloorOrAgingInput,
  ): Promise<StaleFloorOrAgingResult> {
    const staleRow = await this.history.findLatestReady(
      args.id.key,
      args.kind,
      this.staleMaxAgeMs,
    );
    if (
      staleRow !== null &&
      !isIdentitylessTokenShell({
        kind: args.kind,
        status: 'ready',
        ...staleRow.quote,
      })
    ) {
      const staleAsOf = staleRow.createdAt;
      const staleAgeMs = Date.now() - Date.parse(staleRow.createdAt);
      if (isStaleTrioValid(true, staleAsOf, staleAgeMs)) {
        const stale = buildReplayedSnapshotCard({
          id: args.id,
          supporting: args.supporting,
          rowQuote: staleRow.quote,
          rowSources: staleRow.sources,
          staleAsOf,
          staleAgeMs,
          degraded: isTailDegraded(args.providerErrors),
          assetId: await this.resolveAssetId(
            args.knownId,
            args.inputValue,
            staleRow.quote,
          ),
          honeypot: args.honeypot,
          fdvAth: args.fdvAth,
          providerErrors: args.providerErrors,
          liveExtras: {
            launchpad: args.launchpad,
            venue: args.venue,
            pairCreatedAt: args.pairCreatedAt,
          },
          bondingCurveReplayMaxAgeMs: SNAPSHOT_BONDING_CURVE_REPLAY_MAX_AGE_MS,
          extrasReplayMaxAgeMs: SNAPSHOT_EXTRAS_REPLAY_MAX_AGE_MS,
        });
        this.aging?.clear(args.id.key, args.kind);
        return { kind: 'stale', snapshot: stale };
      }
    }
    if (this.aging !== null && this.aging !== undefined) {
      const verdict = this.aging.record(args.id.key, args.kind);
      if (verdict.escalated) {
        this.logger.log(
          `pending-aging chain=${args.knownId} address=${args.inputValue} kind=${args.kind} ` +
            `count=${verdict.count} escalated=true — serving invalid`,
        );
        const invalid = buildInvalidSnapshotCard({
          id: args.id,
          supporting: args.supporting,
          providerErrors: {
            ...args.providerErrors,
            aging: agingEscalationNote(
              verdict.count,
              this.aging.escalationWindowMs,
            ),
          },
        });
        await this.saveInvalidHistory(invalid);
        return { kind: 'invalid', snapshot: invalid };
      }
    }
    return null;
  }

  public async saveLiveSnapshot(args: SaveLiveSnapshotInput): Promise<void> {
    if (args.snapshot.status === 'ready') {
      this.aging?.clear(args.snapshot.key, args.snapshot.kind);
    }
    await this.history.save({
      key: args.snapshot.key,
      chain: args.snapshot.chain,
      address: args.snapshot.address,
      kind: args.snapshot.kind,
      status: args.snapshot.status,
      quote: {
        ...args.resolvedQuote,
        devWallets: args.devWallets,
        devPctSupply: args.devPctSupply,
        launchpad: args.snapshot.launchpad,
        venue: args.snapshot.venue,
        pairCreatedAt: args.snapshot.pairCreatedAt,
      },
      sources: args.sources,
      providerErrors: args.providerErrors,
    });
    if (args.snapshot.status === 'pending') {
      this.nullMetrics?.record(
        deriveSnapshotNullReason({
          servedFromCache: false,
          providerErrors: args.providerErrors,
        }),
      );
    }
  }
}
