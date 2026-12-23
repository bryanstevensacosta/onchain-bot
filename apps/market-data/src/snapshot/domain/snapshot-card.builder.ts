/**
 * Pure snapshot card builders & quote sealing helpers (domain layer —
 * zero NestJS imports, zero I/O, zero concrete provider imports).
 */
import type { AddressIdVo } from 'address/domain/address-id.vo';
import type { LaunchpadInfo } from 'launchpad/domain/launchpad-info';
import type { AddressSnapshot, BondingCurveInfo } from './snapshot.types';
import { emptySnapshotQuote, type SnapshotQuote } from './snapshot-quote.types';
import { toVenueOrNull, type SnapshotVenue } from './snapshot-venue';
import {
  applyVenueMarketFields,
  type VenueMarketReading,
} from './snapshot-venue-market';
import {
  applyComputedFdv,
  computedFdvEpsilonBound,
} from './snapshot-computed-fdv';
import { isTailDegraded } from './snapshot-ttl-policy';
import type { SnapshotFdvAth } from './snapshot-fdv-ath';
import type { HoneypotReading, LpLockReading } from './snapshot-honeypot';
import {
  curveForReplay,
  SNAPSHOT_BONDING_CURVE_REPLAY_MAX_AGE_MS,
} from './snapshot-bonding-curve-replay';
import {
  extrasForReplay,
  SNAPSHOT_EXTRAS_REPLAY_MAX_AGE_MS,
} from './snapshot-extras-replay';

/**
 * Minimal structural view of a pump.fun curve reading so `domain/`
 * never imports `provider/infrastructure/onchain`.
 */
export interface RawBondingCurveState {
  readonly launchpadId: string;
  readonly quoteSymbol: string | null;
  readonly quoteMint: string | null;
  readonly progressPercent: number | null;
}

/**
 * Map a raw curve read onto the five-field wire object (`rick-compact-
 * card` §10.16). Absent/null/sentinel inputs resolve `null` (fail-open).
 * `poolAddress` stays reader-internal — never emitted on the wire.
 */
export function toBondingCurveInfo(
  raw: RawBondingCurveState | null | undefined,
): BondingCurveInfo | null {
  if (raw === null || raw === undefined) return null;
  return {
    onCurve: true,
    launchpadId: raw.launchpadId,
    quoteSymbol: raw.quoteSymbol,
    quoteMint: raw.quoteMint,
    progressPercent: raw.progressPercent,
  };
}

export interface InvalidSnapshotCardInput {
  readonly id: AddressIdVo;
  readonly supporting: ReadonlyArray<string>;
  readonly providerErrors: Record<string, string>;
  readonly sources?: ReadonlyArray<string>;
}

/**
 * Shared builder for every `invalid` serve (existence gate or aging
 * escalation): all quote fields null, `assetId: null`, no `fdvAth`,
 * `degraded: false`, `bondingCurve: null` unconditionally.
 */
export function buildInvalidSnapshotCard(
  args: InvalidSnapshotCardInput,
): AddressSnapshot {
  return {
    chain: args.id.chain,
    address: args.id.address,
    kind: args.id.kind,
    key: args.id.key,
    status: 'invalid',
    stale: false,
    staleAsOf: null,
    staleAgeMs: null,
    degraded: false,
    assetId: null,
    launchpad: null,
    bondingCurve: null,
    venue: null,
    pairCreatedAt: null,
    honeypot: null,
    fdvAth: null,
    providers: args.supporting,
    sources: args.sources ?? [],
    providerErrors: args.providerErrors,
    ...emptySnapshotQuote(),
  };
}

export interface ReplayedSnapshotCardInput {
  readonly id: AddressIdVo;
  readonly supporting: ReadonlyArray<string>;
  readonly rowQuote: SnapshotQuote;
  readonly rowSources: ReadonlyArray<string>;
  readonly staleAsOf: string;
  readonly staleAgeMs: number;
  readonly degraded: boolean;
  readonly assetId: string | null;
  readonly honeypot: HoneypotReading | null;
  readonly fdvAth: SnapshotFdvAth | null;
  readonly providerErrors: Record<string, string>;
  readonly liveExtras?: {
    readonly launchpad: LaunchpadInfo | null;
    readonly venue: SnapshotVenue | null;
    readonly pairCreatedAt: string | null;
  };
  readonly bondingCurveReplayMaxAgeMs?: number;
  readonly extrasReplayMaxAgeMs?: number;
}

/**
 * Unified replay builder for both SWR-now and the serve-stale floor.
 * Preserves spread-order pinning: `bondingCurve` and replayable extras
 * are assigned AFTER `...rowQuote` so age bounds and structural guards
 * always win over persisted keys.
 */
export function buildReplayedSnapshotCard(
  args: ReplayedSnapshotCardInput,
): AddressSnapshot {
  const replayedExtras = extrasForReplay(
    args.rowQuote,
    args.staleAgeMs,
    args.extrasReplayMaxAgeMs ?? SNAPSHOT_EXTRAS_REPLAY_MAX_AGE_MS,
  );
  const resolvedExtras = {
    launchpad: args.liveExtras?.launchpad ?? replayedExtras.launchpad,
    venue: args.liveExtras?.venue ?? replayedExtras.venue,
    pairCreatedAt:
      args.liveExtras?.pairCreatedAt ?? replayedExtras.pairCreatedAt,
  };
  return {
    chain: args.id.chain,
    address: args.id.address,
    kind: args.id.kind,
    key: args.id.key,
    status: 'ready',
    stale: true,
    staleAsOf: args.staleAsOf,
    staleAgeMs: args.staleAgeMs,
    degraded: args.degraded,
    assetId: args.assetId,
    honeypot: args.honeypot,
    fdvAth: args.fdvAth,
    providers: args.supporting,
    sources: [...args.rowSources],
    providerErrors: args.providerErrors,
    ...emptySnapshotQuote(),
    ...args.rowQuote,
    bondingCurve: curveForReplay(
      args.rowQuote.bondingCurve,
      args.staleAgeMs,
      args.bondingCurveReplayMaxAgeMs ??
        SNAPSHOT_BONDING_CURVE_REPLAY_MAX_AGE_MS,
    ),
    ...resolvedExtras,
    devWallets: args.rowQuote.devWallets ?? null,
    devPctSupply: args.rowQuote.devPctSupply ?? null,
  };
}

export interface MergeVenueAndPairInput {
  readonly venue: SnapshotVenue | null;
  readonly pairCreatedAtMs: number | null;
  readonly market: VenueMarketReading | null;
  readonly tailNotes: Record<string, string>;
}

export interface MergedVenueAndPairResult {
  readonly venue: SnapshotVenue | null;
  readonly mergedPairCreatedAtMs: number | null;
  readonly tailNotes: Record<string, string>;
}

/**
 * Venue + pairCreatedAt fallback from the OHLC derivation pick (zero
 * extra calls). Tail venue always wins; a derivation rescue rewrites
 * an existing `tail:venue` timeout note to stay honest.
 */
export function mergeVenueAndPairCreatedAt(
  args: MergeVenueAndPairInput,
): MergedVenueAndPairResult {
  const mergedPairCreatedAtMs =
    args.pairCreatedAtMs ?? args.market?.poolCreatedAtMs ?? null;
  let venue = args.venue;
  let tailNotes = args.tailNotes;
  if (venue === null && args.market?.dexId) {
    venue = toVenueOrNull({
      dexId: args.market.dexId,
      labels: [],
    });
    const venueNote = args.tailNotes['tail:venue'];
    if (venueNote !== undefined && venueNote.includes('degraded to null')) {
      tailNotes = {
        ...args.tailNotes,
        'tail:venue': venueNote.replace(
          'degraded to null',
          'venue filled from derivation pool',
        ),
      };
    }
  }
  return { venue, mergedPairCreatedAtMs, tailNotes };
}

export interface SealSnapshotQuoteInput {
  readonly chain: string;
  readonly address: string;
  readonly outcomeQuote: SnapshotQuote;
  readonly outcomeSources: ReadonlyArray<string>;
  readonly derivedChange24h: number | null;
  readonly derivedSource: string | null;
  readonly market: VenueMarketReading | null;
  readonly lpLock: LpLockReading | null;
  readonly bondingCurve: BondingCurveInfo | null;
}

export interface SealedSnapshotQuoteResult {
  readonly quote: SnapshotQuote;
  readonly sources: ReadonlyArray<string>;
  readonly debugLogs: ReadonlyArray<string>;
}

/**
 * Single-seam quote sealer:
 * 1) applies derived 24h change,
 * 2) applies venue market fields null-only (fork B),
 * 3) merges LP lock/burn null-only (GoPlus D3),
 * 4) seals `bondingCurve` into the persisted quote jsonb,
 * 5) enforces computed FDV / marketCap recoherence (`applyComputedFdv`),
 * 6) deduplicates provenance `sources`.
 * Pure: emits `debugLogs` instead of calling a Logger.
 */
export function sealSnapshotQuote(
  args: SealSnapshotQuoteInput,
): SealedSnapshotQuoteResult {
  const baseQuote: SnapshotQuote =
    args.derivedChange24h === null
      ? args.outcomeQuote
      : { ...args.outcomeQuote, priceChange24h: args.derivedChange24h };
  const venueFill = applyVenueMarketFields(baseQuote, args.market);
  const merged = venueFill.quote;
  const mergedWithLock: SnapshotQuote = {
    ...merged,
    lockedLiquidityPercent:
      merged.lockedLiquidityPercent ?? args.lpLock?.lockedPercent ?? null,
    burnedPercent: merged.burnedPercent ?? args.lpLock?.burnedPercent ?? null,
    bondingCurve: args.bondingCurve,
  };
  const sealed = applyComputedFdv(mergedWithLock);
  const debugLogs: string[] = [];
  if (
    sealed.reportedFdvUsd !== null &&
    (sealed.fdvUsd === null ||
      Math.abs(sealed.reportedFdvUsd - sealed.fdvUsd) >
        computedFdvEpsilonBound(sealed.fdvUsd ?? sealed.reportedFdvUsd))
  ) {
    debugLogs.push(
      `computed-fdv discarded provider-reported fdv ` +
        `chain=${args.chain} address=${args.address} ` +
        `reported=${sealed.reportedFdvUsd} served=${sealed.fdvUsd} ` +
        `provenance=${sealed.fdvProvenance}`,
    );
  }
  if (
    sealed.marketCapRecomputed &&
    sealed.reportedMarketCapUsd !== null &&
    sealed.reportedMarketCapUsd !== sealed.marketCapUsd
  ) {
    debugLogs.push(
      `computed-fdv recohered marketCap ` +
        `chain=${args.chain} address=${args.address} ` +
        `reported=${sealed.reportedMarketCapUsd} computed=${sealed.marketCapUsd}`,
    );
  }
  const quote: SnapshotQuote = {
    ...mergedWithLock,
    fdvUsd: sealed.fdvUsd,
    marketCapUsd: sealed.marketCapUsd,
    fdvProvenance: sealed.fdvProvenance,
  };
  const next = [...args.outcomeSources];
  if (args.derivedChange24h !== null && args.derivedSource !== null) {
    next.push(args.derivedSource);
  }
  if (venueFill.applied && !next.includes('geckoterminal')) {
    next.push('geckoterminal');
  }
  const sources =
    next.length === args.outcomeSources.length ? args.outcomeSources : next;
  return { quote, sources, debugLogs };
}

/**
 * Clamp existing historical ATH >= live FDV (max-only, never
 * invents an ATH on cold start when `fdvAth === null`).
 */
export function clampFdvAth(
  fdvAth: SnapshotFdvAth | null,
  liveFdvUsd: number | null,
  nowIso: string = new Date().toISOString(),
): SnapshotFdvAth | null {
  if (
    fdvAth !== null &&
    typeof liveFdvUsd === 'number' &&
    Number.isFinite(liveFdvUsd) &&
    liveFdvUsd > fdvAth.fdvUsd
  ) {
    return { fdvUsd: liveFdvUsd, at: nowIso };
  }
  return fdvAth;
}

/**
 * Apply last-resort metadata identity and resolve `identityProvenance`.
 * Fast-path pinned provenance is preserved verbatim.
 */
export function applyMetadataIdentity(
  quote: SnapshotQuote,
  outcomeProvenance: SnapshotQuote['identityProvenance'],
  metadataIdentity: {
    readonly symbol: string | null;
    readonly name: string | null;
  } | null,
): SnapshotQuote {
  if (metadataIdentity === null) {
    return {
      ...quote,
      identityProvenance:
        outcomeProvenance ??
        (quote.symbol !== null || quote.name !== null ? 'market' : null),
    };
  }
  return {
    ...quote,
    symbol: metadataIdentity.symbol ?? quote.symbol,
    name: metadataIdentity.name ?? quote.name,
    identityProvenance: 'metadata',
  };
}

export interface AssembleProviderErrorsInput {
  readonly outcomeErrors: Readonly<Record<string, string>>;
  readonly breakerSkipped: ReadonlyArray<string>;
  readonly governor: { readonly key: string; readonly value: string } | null;
  readonly tailNotes: Readonly<Record<string, string>>;
  readonly rotationNotes: ReadonlyArray<{
    readonly key: string;
    readonly value: string;
  }>;
  readonly fastPathSkipNotes: ReadonlyArray<{
    readonly key: string;
    readonly value: string;
  }>;
  readonly devErrors: Readonly<Record<string, string>>;
}

/**
 * Deterministic `providerErrors` assembly preserving exact overwrite
 * precedence across outcome, breaker, governor, tail, rotation,
 * fast-path skips and dev holdings errors.
 */
export function assembleProviderErrors(
  args: AssembleProviderErrorsInput,
): Record<string, string> {
  const providerErrors: Record<string, string> = { ...args.outcomeErrors };
  for (const name of args.breakerSkipped) {
    providerErrors[name] =
      'breaker skip (open 30s cool-off or half-open probe busy) — fail-open (resets on deploy)';
  }
  if (args.governor !== null) {
    providerErrors[args.governor.key] = args.governor.value;
  }
  for (const [k, v] of Object.entries(args.tailNotes)) {
    providerErrors[k] = v;
  }
  for (const note of args.rotationNotes) {
    providerErrors[note.key] = note.value;
  }
  for (const note of args.fastPathSkipNotes) {
    providerErrors[note.key] = note.value;
  }
  for (const [k, v] of Object.entries(args.devErrors)) {
    providerErrors[k] = v;
  }
  return providerErrors;
}

export interface LiveSnapshotCardInput {
  readonly id: AddressIdVo;
  readonly status: 'ready' | 'pending';
  readonly assetId: string | null;
  readonly launchpad: LaunchpadInfo | null;
  readonly venue: SnapshotVenue | null;
  readonly pairCreatedAt: string | null;
  readonly honeypot: HoneypotReading | null;
  readonly fdvAth: SnapshotFdvAth | null;
  readonly supporting: ReadonlyArray<string>;
  readonly sources: ReadonlyArray<string>;
  readonly providerErrors: Record<string, string>;
  readonly resolvedQuote: SnapshotQuote;
  readonly bondingCurve: BondingCurveInfo | null;
  readonly devWallets: AddressSnapshot['devWallets'];
  readonly devPctSupply: number | null;
}

/**
 * Final live `AddressSnapshot` builder with spread-order pinning so
 * `bondingCurve` cannot be clobbered by quote spreads.
 */
export function buildLiveSnapshotCard(
  args: LiveSnapshotCardInput,
): AddressSnapshot {
  return {
    chain: args.id.chain,
    address: args.id.address,
    kind: args.id.kind,
    key: args.id.key,
    status: args.status,
    stale: false,
    staleAsOf: null,
    staleAgeMs: null,
    degraded: isTailDegraded(args.providerErrors),
    assetId: args.assetId,
    launchpad: args.launchpad,
    venue: args.venue,
    pairCreatedAt: args.pairCreatedAt,
    honeypot: args.honeypot,
    fdvAth: args.fdvAth,
    providers: args.supporting,
    sources: args.sources,
    providerErrors: args.providerErrors,
    ...emptySnapshotQuote(),
    ...args.resolvedQuote,
    bondingCurve: args.bondingCurve,
    devWallets: args.devWallets,
    devPctSupply: args.devPctSupply,
  };
}
