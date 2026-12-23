/**
 * Snapshot venue domain type (dexter venue-line, plan todo 14).
 *
 * The DEX venue of the best-liquidity pair: `{ dexId, labels }` or
 * `null` when dexscreener has no pair for the token. Coexists with
 * `snapshot.launchpad` without touching it — `dexId` (e.g.
 * `meteoradbc`) and `launchpad.id` (e.g. `meteora-dbc`) live in
 * separate tables and are never mixed (asserted in
 * `address-snapshot-venue.spec.ts`). Resolved live per call, never
 * persisted to history — same lifecycle as `launchpad`.
 */
export interface SnapshotVenue {
  readonly dexId: string;
  readonly labels: ReadonlyArray<string>;
}

export function toVenueOrNull(raw: unknown): SnapshotVenue | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const candidate = raw as Record<string, unknown>;
  const { dexId, labels } = candidate;
  if (typeof dexId !== 'string' || dexId.trim() === '') return null;
  if (!Array.isArray(labels)) return null;
  const clean = labels.filter(
    (entry): entry is string => typeof entry === 'string',
  );
  return { dexId: dexId.trim(), labels: clean };
}

/**
 * Raw epoch ms -> ISO for `AddressSnapshot.pairCreatedAt` (dexter
 * plan todo 63). Single conversion seam: non-number, non-finite,
 * `<= 0` or out-of-range Date magnitudes resolve `null`.
 */
export function toIsoPairCreatedAt(ms: unknown): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return null;
  const at = new Date(ms);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/**
 * Trimmed-or-null string guard for ATH-seed plumbing (dexter plan
 * todo 68): blank/absent values resolve `null`, never empty keys.
 */
export function nonEmptyTrimmed(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * Which side of a DexScreener best pair OUR address sits on (dexter
 * plan todo 68): compares base/quote token addresses case-insensitively
 * and resolves `null` when neither matches.
 */
export function dexscreenerPoolSide(
  baseTokenAddress: unknown,
  quoteTokenAddress: unknown,
  address: string,
): 'base' | 'quote' | null {
  const wanted = (address ?? '').trim().toLowerCase();
  if (wanted === '') return null;
  const base = nonEmptyTrimmed(baseTokenAddress)?.toLowerCase();
  if (base === wanted) return 'base';
  const quote = nonEmptyTrimmed(quoteTokenAddress)?.toLowerCase();
  if (quote === wanted) return 'quote';
  return null;
}
