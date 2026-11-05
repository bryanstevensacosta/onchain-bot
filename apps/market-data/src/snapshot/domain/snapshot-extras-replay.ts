/**
 * Replayable live-extras policy (`rick-compact-card` §10.20.7 T5,
 * 2026-11-04).
 *
 * `launchpad`, `venue` and `pairCreatedAt` used to be LIVE-ONLY: every
 * SWR replay pinned them to `null`, so a card served from a history row
 * lost the launchpad badge, the chain row and the pair age — half of the
 * serves at 31 s spacing (measured: 10 fresh + 10 SWR per token,
 * 2026-11-04). That is exactly the class of oscillation this task calls
 * T5.
 *
 * The fix mirrors `snapshot-bonding-curve-replay.ts` (the precedent that
 * closed the same problem for the curve): the three values ride the
 * existing `snapshot_history.quote` jsonb (NO migration, NO new column)
 * and are served back VERBATIM on a replay, but only while the ROW is
 * fresh enough to be trusted. A row past the bound, a legacy row without
 * the keys, or a corrupt object resolves `null` — the card then shows the
 * honest "not measured this serve" state it showed before.
 *
 * Why replaying them is semantically safe:
 *   - `launchpad` is an ORIGIN (a token does not un-launch); a replayed
 *     value stays true for the life of the token.
 *   - `venue` / `pairCreatedAt` describe the pair the pick named at row
 *     time; the bound keeps a migrated token from being presented as
 *     current for longer than the curve itself would be.
 *
 * The three keep a REAL clock: `SERVE_AUDIT_REPLAYED_EXTRA_FIELDS` stamps
 * them with the row's `replayedAt` (never the serve clock), so a log line
 * still says how old the value is.
 */
import type { LaunchpadInfo } from 'launchpad/domain/launchpad-info';
import type { SnapshotVenue } from './snapshot-venue';

/**
 * Replay freshness bound default: 10 minutes. The background refresh
 * re-persists every ~30-40 s, so a healthy token stays well inside this
 * window; a row past it is treated as "the pair/venue may have moved".
 * Same value and idiom as `SNAPSHOT_BONDING_CURVE_REPLAY_MAX_AGE_MS`.
 */
export const SNAPSHOT_EXTRAS_REPLAY_MAX_AGE_MS_DEFAULT = 600_000;

/**
 * Resolve the replay bound from an env string (pure, spec-pinned):
 * unset/blank/non-numeric/non-finite/`<= 0` — or a positive fraction
 * that floors to `0` — resolves the pinned default. `Math.floor` on
 * every accepted value (ms are whole numbers).
 */
export function resolveExtrasReplayMaxAgeMs(raw: unknown): number {
  let value: number;
  if (typeof raw === 'number') {
    value = raw;
  } else if (typeof raw === 'string') {
    value = Number(raw.trim());
  } else {
    return SNAPSHOT_EXTRAS_REPLAY_MAX_AGE_MS_DEFAULT;
  }
  if (!Number.isFinite(value) || value <= 0) {
    return SNAPSHOT_EXTRAS_REPLAY_MAX_AGE_MS_DEFAULT;
  }
  const floored = Math.floor(value);
  return floored > 0 ? floored : SNAPSHOT_EXTRAS_REPLAY_MAX_AGE_MS_DEFAULT;
}

/** The three replayed extras, all nullable (null = not claimed this serve). */
export interface ReplayableSnapshotExtras {
  readonly launchpad: LaunchpadInfo | null;
  readonly venue: SnapshotVenue | null;
  readonly pairCreatedAt: string | null;
}

/** The persisted shape: every member optional/absent on a legacy row. */
export interface PersistedSnapshotExtras {
  readonly launchpad?: LaunchpadInfo | null;
  readonly venue?: SnapshotVenue | null;
  readonly pairCreatedAt?: string | null;
}

const EMPTY_EXTRAS: ReplayableSnapshotExtras = {
  launchpad: null,
  venue: null,
  pairCreatedAt: null,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/**
 * Structural guard for a persisted `launchpad` — the pinned contract is
 * `{ id, name, url }` (all non-empty strings; `launchpad-info.ts`). Any
 * violation nulls the WHOLE object: a half-valid brand row would render
 * a broken badge/URL.
 */
function launchpadForReplay(value: unknown): LaunchpadInfo | null {
  if (!isRecord(value)) return null;
  const id = nonEmptyString(value['id']);
  const name = nonEmptyString(value['name']);
  const url = nonEmptyString(value['url']);
  if (id === null || name === null || url === null) return null;
  // VERBATIM: the persisted object already passed the live seam — no
  // reshaping, no normalization.
  return value as unknown as LaunchpadInfo;
}

/**
 * Structural guard for a persisted `venue` — `{ dexId, labels[] }` with
 * a non-empty dex id and an array whose entries are ALL strings (the
 * `toVenueOrNull` contract). Empty `labels` is legal.
 */
function venueForReplay(value: unknown): SnapshotVenue | null {
  if (!isRecord(value)) return null;
  const dexId = nonEmptyString(value['dexId']);
  if (dexId === null) return null;
  const labels = value['labels'];
  if (!Array.isArray(labels)) return null;
  if (!labels.every((entry) => typeof entry === 'string')) return null;
  return value as unknown as SnapshotVenue;
}

/**
 * Structural guard for a persisted `pairCreatedAt`: a non-empty string
 * that parses as a date. The renderer formats the age from it, so an
 * unparseable stamp is worse than an honest null.
 */
function pairCreatedAtForReplay(value: unknown): string | null {
  const text = nonEmptyString(value);
  if (text === null) return null;
  return Number.isNaN(Date.parse(text)) ? null : text;
}

/**
 * Serve the PERSISTED extras only when the row is inside the age bound
 * and each value passes its structural guard; otherwise `null` per
 * field (never a fabricated value).
 *
 * Age guard: `ageMs` and `maxAgeMs` must be finite with
 * `0 <= ageMs <= maxAgeMs` — the SAME rule as `curveForReplay`.
 */
export function extrasForReplay(
  extras: PersistedSnapshotExtras | null | undefined,
  ageMs: number | null | undefined,
  maxAgeMs: number,
): ReplayableSnapshotExtras {
  if (
    typeof ageMs !== 'number' ||
    !Number.isFinite(ageMs) ||
    typeof maxAgeMs !== 'number' ||
    !Number.isFinite(maxAgeMs) ||
    ageMs < 0 ||
    ageMs > maxAgeMs
  ) {
    return EMPTY_EXTRAS;
  }
  if (extras === null || extras === undefined || !isRecord(extras)) {
    return EMPTY_EXTRAS;
  }
  return {
    launchpad: launchpadForReplay(extras.launchpad),
    venue: venueForReplay(extras.venue),
    pairCreatedAt: pairCreatedAtForReplay(extras.pairCreatedAt),
  };
}

/**
 * Replay freshness bound resolved ONCE at module load (env read idiom
 * shared with the curve replay): non-finite/`<= 0`/garbage resolves the
 * 10-minute default.
 */
export const SNAPSHOT_EXTRAS_REPLAY_MAX_AGE_MS = resolveExtrasReplayMaxAgeMs(
  process.env['SNAPSHOT_EXTRAS_REPLAY_MAX_AGE_MS'],
);
