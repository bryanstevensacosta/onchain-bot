/**
 * Serve audit (`dexter-rick-compact-card` §10.20.7 T1 + T4, ONE
 * deliverable): `requestId`, requested-vs-served key, and a per-field
 * `asOf` clock, rendered onto the FOUR existing serve log lines
 * (`swr-now`, `existence-gate`, `served=fast`, `served=fanout`).
 *
 * WHY: §10.20 could not explain every value of a 24h-old card without
 * opening the DB (was `fdvUsd` fetched now or replayed? which row set
 * `fdvAth`? was `launchpad` live or absent?). This helper answers that
 * from the log line alone, with ZERO wire change — the snapshot shape
 * is untouched and no consumer sees a new field.
 *
 * CLOCKS (three, never merged into one):
 *   - `servedAt`: the serve clock. Values fetched during THIS request
 *     carry it (± the request duration), and so does `honeypot` — the
 *     only field that still resolves live on every serve.
 *   - `replayedAt`: `staleAsOf` of the history row a replay served.
 *     Every persisted quote field carries it (plus `bondingCurve`,
 *     `launchpad`, `venue` and `pairCreatedAt`, which ride
 *     `snapshot_history.quote` and are re-served under an age bound).
 *   - `fdvAthAt`: the ATH setting row's own timestamp (or the served
 *     clamp instant). The ATH is the ONE value whose clock is neither
 *     of the above — it may be 9 days old on a fresh serve.
 *
 * HONESTY: a field is listed ONLY when the snapshot actually carries a
 * value (`null`/absent/empty/NaN are omitted — never stamped). An
 * `invalid` card therefore emits `asOf={}`: nothing was measured.
 * Numbers are logged VERBATIM (no rounding, no reformatting) so a log
 * line and a wire capture can be diffed byte-for-byte.
 */
import { randomUUID } from 'node:crypto';
import type { AddressSnapshot } from './snapshot.types';
import { SNAPSHOT_QUOTE_FIELDS } from './snapshot-quote.types';

/**
 * Fields that resolve LIVE on every serve and are NEVER persisted to
 * history, so a replay still stamps them with the serve clock.
 * `honeypot` is the last one standing — `launchpad`/`venue`/
 * `pairCreatedAt` moved to `SERVE_AUDIT_REPLAYED_EXTRA_FIELDS` when T5
 * made them replayable (they are persisted inside
 * `snapshot_history.quote`, guarded by `extrasForReplay`).
 */
export const SERVE_AUDIT_LIVE_FIELDS: ReadonlyArray<string> = ['honeypot'];

/**
 * Persisted-but-not-quote fields: they ride `snapshot_history.quote`
 * (jsonb) yet are deliberately absent from `SNAPSHOT_QUOTE_FIELDS` (the
 * aggregator never merges them). Their replay clock is the row's —
 * same rule as the numbers.
 *
 * `bondingCurve` (2026-10-30) + the T5 trio `launchpad`/`venue`/
 * `pairCreatedAt` (2026-11-04): a replayed serve reports the row's age
 * for them instead of pretending they were measured now.
 */
export const SERVE_AUDIT_REPLAYED_EXTRA_FIELDS: ReadonlyArray<string> = [
  'bondingCurve',
  'launchpad',
  'venue',
  'pairCreatedAt',
];

/** The ATH carries its own clock; never the serve/replay one. */
export const SERVE_AUDIT_ATH_FIELD = 'fdvAthUsd';

const MAX_LOGGED_VALUE_LENGTH = 128;

/**
 * One-line log hygiene: the requested value is caller-supplied (an
 * address after validation, but the seam accepts arbitrary strings from
 * hand-built callers and specs), so whitespace is folded and the value
 * is length-capped. The SERVED key is derived by `AddressIdVo` and is
 * already normalized; it still rides this helper for symmetry.
 */
export function sanitizeAuditValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  // Only primitives reach this seam (addresses + normalized keys); a
  // composite is rendered as empty rather than `[object Object]`.
  const primitive =
    typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  const text = primitive.replace(/\s+/g, '_');
  return text.length > MAX_LOGGED_VALUE_LENGTH
    ? `${text.slice(0, MAX_LOGGED_VALUE_LENGTH)}…`
    : text;
}

/**
 * A served value exists only if it is a finite number, a non-empty
 * string, a non-empty array, or a truthy object. `0` and `0%` ARE
 * values (a real zero survives — never treated as absent), so only
 * `null`/`undefined`/`NaN`/`''`/`[]` are dropped.
 */
function hasValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function readField(snapshot: AddressSnapshot, field: string): unknown {
  return (snapshot as unknown as Record<string, unknown>)[field];
}

export interface ServeAuditInput {
  readonly snapshot: AddressSnapshot;
  /** ISO at the moment the serve line is written (the serve clock). */
  readonly servedAt: string;
  /** `staleAsOf` of the replayed row; `null` on a fresh pipeline serve. */
  readonly replayedAt?: string | null;
}

export type ServeAsOfMap = Readonly<Record<string, string>>;

/**
 * Per-field `asOf` for every value the snapshot carries, keyed by the
 * WIRE field name (the same names a capture shows), sorted at format
 * time. Pure: no clock reads, no I/O — the caller owns `servedAt`.
 */
export function buildServeAsOf(input: ServeAuditInput): ServeAsOfMap {
  const { snapshot, servedAt, replayedAt } = input;
  const replayedClock = replayedAt ?? servedAt;
  const out: Record<string, string> = {};
  for (const field of SNAPSHOT_QUOTE_FIELDS) {
    if (hasValue(readField(snapshot, field))) {
      out[field] = replayedClock;
    }
  }
  for (const field of SERVE_AUDIT_REPLAYED_EXTRA_FIELDS) {
    if (hasValue(readField(snapshot, field))) {
      out[field] = replayedClock;
    }
  }
  for (const field of SERVE_AUDIT_LIVE_FIELDS) {
    if (hasValue(readField(snapshot, field))) {
      out[field] = servedAt;
    }
  }
  const ath = snapshot.fdvAth;
  if (
    ath !== null &&
    ath !== undefined &&
    typeof ath.fdvUsd === 'number' &&
    Number.isFinite(ath.fdvUsd)
  ) {
    // Wire name (`{{fdvAthUsd}}` on the compat edge is
    // `snap.fdvAth.fdvUsd`); the CLOCK is the ATH's own `at`.
    out[SERVE_AUDIT_ATH_FIELD] =
      typeof ath.at === 'string' && !Number.isNaN(Date.parse(ath.at))
        ? ath.at
        : servedAt;
  }
  return out;
}

/**
 * Stable, space-free serialization for a log line: `{a:iso,b:iso}`.
 * Sorted keys keep two runs of the same capture diffable; no spaces
 * keeps the line greppable (`asOf={` is the anchor).
 */
export function formatServeAsOf(map: ServeAsOfMap): string {
  const keys = Object.keys(map).sort();
  if (keys.length === 0) return '{}';
  return `{${keys.map((key) => `${key}:${map[key]}`).join(',')}}`;
}

/**
 * Correlation id for one serve. Time-prefixed so a log slice orders
 * naturally; the random suffix disambiguates same-millisecond serves
 * (singleflight collapses duplicates, but a burst of distinct keys is
 * normal). `suffix` exists for specs — production never passes it.
 */
export function newServeRequestId(
  atMs: number = Date.now(),
  suffix: string = randomUUID().slice(0, 8),
): string {
  return `r${Math.trunc(atMs).toString(36)}-${suffix}`;
}

/** Log helper: nullable ms renders as `n/a` (never crashes the line). */
export const roundMs = (ms: number | null): string =>
  ms === null ? 'n/a' : String(Math.round(ms));

export interface SwrNowAuditLineInput {
  readonly chain: string;
  readonly snapshot: AddressSnapshot;
  readonly swrMs: number;
  readonly refresh: 'started' | 'deduped';
  readonly requestId: string;
  readonly requestedLabel: string;
  readonly servedAt: string;
  readonly totalMs: number;
}

export function formatSwrNowAuditLine(input: SwrNowAuditLineInput): string {
  const asOf = formatServeAsOf(
    buildServeAsOf({
      snapshot: input.snapshot,
      servedAt: input.servedAt,
      replayedAt: input.snapshot.staleAsOf,
    }),
  );
  return (
    `swr-now chain=${input.chain} ageMs=${roundMs(input.snapshot.staleAgeMs)} ` +
    `swrMs=${input.swrMs} refresh=${input.refresh} ` +
    `req=${input.requestId} requested=${input.requestedLabel} ` +
    `served=${sanitizeAuditValue(input.snapshot.key)} ` +
    `asOf=${asOf} ` +
    `totalMs=${input.totalMs}`
  );
}

export interface ExistenceGateAuditLineInput {
  readonly chain: string;
  readonly snapshot: AddressSnapshot;
  readonly existenceMs: number;
  readonly requestId: string;
  readonly requestedLabel: string;
  readonly servedAt: string;
  readonly kindMs: number;
  readonly totalMs: number;
}

export function formatExistenceGateAuditLine(
  input: ExistenceGateAuditLineInput,
): string {
  const asOf = formatServeAsOf(
    buildServeAsOf({
      snapshot: input.snapshot,
      servedAt: input.servedAt,
    }),
  );
  return (
    `existence-gate chain=${input.chain} verdict=missing existenceMs=${input.existenceMs} ` +
    `req=${input.requestId} requested=${input.requestedLabel} ` +
    `served=${sanitizeAuditValue(input.snapshot.key)} ` +
    `asOf=${asOf} ` +
    `kindMs=${input.kindMs} totalMs=${input.totalMs}`
  );
}

export interface FastPathAuditLineInput {
  readonly chain: string;
  readonly snapshot: AddressSnapshot;
  readonly directMs: number;
  readonly discoveryMs: number | null;
  readonly kindMs: number;
  readonly tailMs: number;
  readonly breakerSkipped: number;
  readonly governorShed: number;
  readonly existenceLabel: string;
  readonly existenceMs: number;
  readonly requestId: string;
  readonly requestedLabel: string;
  readonly servedAt: string;
  readonly totalMs: number;
}

export function formatFastPathAuditLine(input: FastPathAuditLineInput): string {
  const asOf = formatServeAsOf(
    buildServeAsOf({
      snapshot: input.snapshot,
      servedAt: input.servedAt,
    }),
  );
  return (
    `direct-fast-path chain=${input.chain} served=fast directMs=${input.directMs} ` +
    `discoveryMs=${roundMs(input.discoveryMs)} ` +
    `kindMs=${input.kindMs} tailMs=${input.tailMs} ` +
    `breakerSkipped=${input.breakerSkipped} ` +
    `governorShed=${input.governorShed} ` +
    `existence=${input.existenceLabel} existenceMs=${input.existenceMs} ` +
    `req=${input.requestId} requested=${input.requestedLabel} ` +
    `served=${sanitizeAuditValue(input.snapshot.key)} ` +
    `asOf=${asOf} ` +
    `totalMs=${input.totalMs}`
  );
}

export interface FanoutAuditLineInput {
  readonly chain: string;
  readonly snapshot: AddressSnapshot;
  readonly directMs: number;
  readonly fanoutMs: number;
  readonly kindMs: number;
  readonly tailMs: number;
  readonly breakerSkipped: number;
  readonly governorShed: number;
  readonly existenceLabel: string;
  readonly existenceMs: number;
  readonly requestId: string;
  readonly requestedLabel: string;
  readonly servedAt: string;
  readonly totalMs: number;
}

export function formatFanoutAuditLine(input: FanoutAuditLineInput): string {
  const asOf = formatServeAsOf(
    buildServeAsOf({
      snapshot: input.snapshot,
      servedAt: input.servedAt,
    }),
  );
  return (
    `direct-fast-path chain=${input.chain} served=fanout directMs=${input.directMs} ` +
    `fanoutMs=${input.fanoutMs} kindMs=${input.kindMs} tailMs=${input.tailMs} ` +
    `breakerSkipped=${input.breakerSkipped} ` +
    `governorShed=${input.governorShed} ` +
    `existence=${input.existenceLabel} existenceMs=${input.existenceMs} ` +
    `req=${input.requestId} requested=${input.requestedLabel} ` +
    `served=${sanitizeAuditValue(input.snapshot.key)} ` +
    `asOf=${asOf} ` +
    `totalMs=${input.totalMs}`
  );
}
