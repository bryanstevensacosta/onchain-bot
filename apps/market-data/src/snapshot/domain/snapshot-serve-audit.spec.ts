/**
 * Serve-audit spec (`dexter-rick-compact-card` §10.20.7 T1 + T4).
 *
 * Drives the real DOGEOWEEN capture shape from §10.20.10, so the
 * `asOf` map is pinned against the same card the plan explains, not a
 * synthetic toy: `fdvAth` 2026-10-31T12:03:26.001Z on a FRESH serve,
 * live-only extras on the serve clock, and a replay moving every
 * persisted field onto the row's clock.
 */
import { SNAPSHOT_QUOTE_FIELDS } from './snapshot-quote.types';
import type { AddressSnapshot } from './snapshot.types';
import {
  buildServeAsOf,
  formatExistenceGateAuditLine,
  formatFanoutAuditLine,
  formatFastPathAuditLine,
  formatServeAsOf,
  formatSwrNowAuditLine,
  newServeRequestId,
  roundMs,
  sanitizeAuditValue,
  SERVE_AUDIT_ATH_FIELD,
  SERVE_AUDIT_LIVE_FIELDS,
} from './snapshot-serve-audit';

const SERVED_AT = '2026-11-02T12:39:00.000Z';
const REPLAYED_AT = '2026-10-31T11:59:39.001Z';

function snapshotOf(
  overrides: Partial<Record<string, unknown>> = {},
): AddressSnapshot {
  const quote: Record<string, unknown> = {};
  for (const field of SNAPSHOT_QUOTE_FIELDS) quote[field] = null;
  return {
    chain: 'solana',
    address: '4knpntzzr1kgn9g4atjtycuaxzkndqzgcmxx5fu8cpump',
    kind: 'token',
    key: 'solana:4knpntzzr1kgn9g4atjtycuaxzkndqzgcmxx5fu8cpump',
    status: 'ready',
    stale: false,
    staleAsOf: null,
    staleAgeMs: null,
    degraded: true,
    assetId: null,
    launchpad: null,
    bondingCurve: null,
    venue: null,
    pairCreatedAt: null,
    fdvAth: null,
    honeypot: null,
    holderConcentration: null,
    sources: ['dexscreener'],
    providerErrors: {},
    ...quote,
    ...overrides,
  } as unknown as AddressSnapshot;
}

describe('buildServeAsOf', () => {
  it('stamps a fresh serve with the serve clock, except the ATH (its own clock)', () => {
    const snapshot = snapshotOf({
      priceUsd: 3.116459e-6,
      fdvUsd: 3116.459,
      volume24hUsd: 365.1,
      liquidityUsd: 2469.62,
      bondingCurve: {
        onCurve: true,
        launchpadId: 'pump-fun',
        quoteSymbol: 'SOL',
        quoteMint: 'So11111111111111111111111111111111111111112',
        progressPercent: 0.5111,
      },
      launchpad: { id: 'pump-fun', name: 'pump.fun', url: 'https://pump.fun' },
      venue: { dexId: 'pumpfun', labels: [] },
      pairCreatedAt: '2026-10-31T11:59:39.000Z',
      fdvAth: { fdvUsd: 16606.0705, at: '2026-10-31T12:03:26.001Z' },
      honeypot: null,
    });

    expect(
      buildServeAsOf({ snapshot, servedAt: SERVED_AT, replayedAt: null }),
    ).toEqual({
      priceUsd: SERVED_AT,
      fdvUsd: SERVED_AT,
      volume24hUsd: SERVED_AT,
      liquidityUsd: SERVED_AT,
      bondingCurve: SERVED_AT,
      launchpad: SERVED_AT,
      venue: SERVED_AT,
      pairCreatedAt: SERVED_AT,
      [SERVE_AUDIT_ATH_FIELD]: '2026-10-31T12:03:26.001Z',
    });
  });

  it('moves every persisted field — the replayable extras included — to the replay clock', () => {
    const snapshot = snapshotOf({
      stale: true,
      staleAsOf: REPLAYED_AT,
      staleAgeMs: 2_384_075,
      priceUsd: 3.116459e-6,
      fdvUsd: 3116.459,
      holders: 42,
      bondingCurve: { onCurve: true, launchpadId: 'pump-fun' },
      launchpad: { id: 'pump-fun' },
      venue: { dexId: 'meteora', labels: [] },
      pairCreatedAt: '2026-10-31T11:59:39.000Z',
      fdvAth: { fdvUsd: 16606.0705, at: '2026-10-31T12:03:26.001Z' },
    });

    const asOf = buildServeAsOf({
      snapshot,
      servedAt: SERVED_AT,
      replayedAt: REPLAYED_AT,
    });

    expect(asOf.priceUsd).toBe(REPLAYED_AT);
    expect(asOf.fdvUsd).toBe(REPLAYED_AT);
    expect(asOf.holders).toBe(REPLAYED_AT);
    // Bonding curve rides `snapshot_history.quote`, so a replay serves
    // it back and its clock is the ROW's, not the serve's.
    expect(asOf.bondingCurve).toBe(REPLAYED_AT);
    // T5: the three extras are persisted + replayed under an age
    // bound, so their clock is the SAME replay clock — a log line can
    // no longer claim they were measured now.
    expect(asOf.launchpad).toBe(REPLAYED_AT);
    expect(asOf.venue).toBe(REPLAYED_AT);
    expect(asOf.pairCreatedAt).toBe(REPLAYED_AT);
    // ATH keeps its own clock on both paths.
    expect(asOf.fdvAthUsd).toBe('2026-10-31T12:03:26.001Z');
  });

  it('a FRESH serve still stamps the extras with the serve clock', () => {
    const asOf = buildServeAsOf({
      snapshot: snapshotOf({
        launchpad: { id: 'pump-fun' },
        venue: { dexId: 'pumpfun', labels: [] },
        pairCreatedAt: '2026-11-02T12:00:00.000Z',
      }),
      servedAt: SERVED_AT,
    });

    expect(asOf.launchpad).toBe(SERVED_AT);
    expect(asOf.venue).toBe(SERVED_AT);
    expect(asOf.pairCreatedAt).toBe(SERVED_AT);
  });

  it('omits absent values and keeps real zeros / empty-string-free strings', () => {
    const asOf = buildServeAsOf({
      snapshot: snapshotOf({
        priceChange24h: -12.22,
        volume1hUsd: 0,
        txns1hBuys: 0,
        symbol: 'DOGEOWEEN',
        name: '',
      }),
      servedAt: SERVED_AT,
    });
    expect(Object.keys(asOf).sort()).toEqual([
      'priceChange24h',
      'symbol',
      'txns1hBuys',
      'volume1hUsd',
    ]);
  });

  it('drops non-finite numbers and empty arrays (never a stamped non-value)', () => {
    const asOf = buildServeAsOf({
      snapshot: snapshotOf({
        priceUsd: Number.NaN,
        fdvUsd: Number.POSITIVE_INFINITY,
        devWallets: [],
        holders: 0,
      }),
      servedAt: SERVED_AT,
    });
    expect(Object.keys(asOf)).toEqual(['holders']);
  });

  it('emits nothing for an all-null invalid card', () => {
    const invalid = snapshotOf({ status: 'invalid' });
    expect(buildServeAsOf({ snapshot: invalid, servedAt: SERVED_AT })).toEqual(
      {},
    );
    expect(formatServeAsOf({})).toBe('{}');
  });

  it('never invents a history clock for an ATH without a stamp', () => {
    const asOf = buildServeAsOf({
      snapshot: snapshotOf({ fdvAth: { fdvUsd: 1234, at: 'nope' } }),
      servedAt: SERVED_AT,
    });
    expect(asOf.fdvAthUsd).toBe(SERVED_AT);
  });

  it('stamps every live-only field with the serve clock (launchpad/venue/pair/honeypot)', () => {
    const asOf = buildServeAsOf({
      snapshot: snapshotOf({
        stale: true,
        staleAsOf: REPLAYED_AT,
        launchpad: { id: 'pump-fun' },
        venue: { dexId: 'pumpfun', labels: [] },
        pairCreatedAt: '2026-10-31T11:59:39.000Z',
        honeypot: { buy: 1, sell: 2, sim: null },
      }),
      servedAt: SERVED_AT,
      replayedAt: REPLAYED_AT,
    });
    for (const field of SERVE_AUDIT_LIVE_FIELDS) {
      expect(asOf[field]).toBe(SERVED_AT);
    }
  });
});

describe('formatServeAsOf', () => {
  it('serializes sorted, space-free and greppable', () => {
    expect(formatServeAsOf({ volume24hUsd: 't2', fdvUsd: 't1' })).toBe(
      '{fdvUsd:t1,volume24hUsd:t2}',
    );
  });

  it('keeps ISO milliseconds (the ATH seed signature lives there)', () => {
    expect(formatServeAsOf({ fdvAthUsd: '2026-10-31T12:03:26.001Z' })).toBe(
      '{fdvAthUsd:2026-10-31T12:03:26.001Z}',
    );
  });
});

describe('newServeRequestId', () => {
  it('is time-prefixed base36 so a log slice orders naturally', () => {
    const id = newServeRequestId(1_791_000_000_000, 'deadbeef');
    expect(id).toBe(`r${(1_791_000_000_000).toString(36)}-deadbeef`);
    expect(id).toMatch(/^r[0-9a-z]+-[0-9a-f]{8}$/);
  });

  it('suffixes a same-millisecond pair distinctly', () => {
    const a = newServeRequestId(1_791_000_000_000, 'aaaaaaaa');
    const b = newServeRequestId(1_791_000_000_000, 'bbbbbbbb');
    expect(a).not.toBe(b);
  });

  it('truncates a fractional clock (no dots in the id)', () => {
    expect(newServeRequestId(1000.7, 'x')).toBe('rrs-x');
  });
});

describe('sanitizeAuditValue', () => {
  it('folds whitespace so a crafted input cannot split a log line', () => {
    expect(sanitizeAuditValue('a\nb c')).toBe('a_b_c');
  });

  it('caps length and marks the cut', () => {
    const out = sanitizeAuditValue('x'.repeat(200));
    expect(out).toHaveLength(129);
    expect(out.endsWith('…')).toBe(true);
  });

  it('renders null/undefined as empty, never the literal "null"', () => {
    expect(sanitizeAuditValue(null)).toBe('');
    expect(sanitizeAuditValue(undefined)).toBe('');
  });
});

describe('serve-audit line formatters', () => {
  it('roundMs renders null as n/a and rounds numbers', () => {
    expect(roundMs(null)).toBe('n/a');
    expect(roundMs(12.6)).toBe('13');
  });

  it('formats swr-now line with replay clock', () => {
    const snap = snapshotOf({
      stale: true,
      staleAsOf: REPLAYED_AT,
      staleAgeMs: 45_200.4,
      priceUsd: 2.5,
    });
    const line = formatSwrNowAuditLine({
      chain: 'solana',
      snapshot: snap,
      swrMs: 3,
      refresh: 'started',
      requestId: 'r1-abc',
      requestedLabel: 'ReqMint',
      servedAt: SERVED_AT,
      totalMs: 7,
    });
    expect(line).toBe(
      `swr-now chain=solana ageMs=45200 swrMs=3 refresh=started req=r1-abc requested=ReqMint served=${snap.key} asOf={priceUsd:${REPLAYED_AT}} totalMs=7`,
    );
  });

  it('formats existence-gate line with empty asOf for invalid card', () => {
    const snap = snapshotOf({ status: 'invalid' });
    const line = formatExistenceGateAuditLine({
      chain: 'ethereum',
      snapshot: snap,
      existenceMs: 55,
      requestId: 'r2-def',
      requestedLabel: '0xdead',
      servedAt: SERVED_AT,
      kindMs: 1,
      totalMs: 58,
    });
    expect(line).toBe(
      `existence-gate chain=ethereum verdict=missing existenceMs=55 req=r2-def requested=0xdead served=${snap.key} asOf={} kindMs=1 totalMs=58`,
    );
  });

  it('formats served=fast line verbatim', () => {
    const snap = snapshotOf({ priceUsd: 1.5 });
    const line = formatFastPathAuditLine({
      chain: 'solana',
      snapshot: snap,
      directMs: 120,
      discoveryMs: null,
      kindMs: 2,
      tailMs: 40,
      breakerSkipped: 1,
      governorShed: 0,
      existenceLabel: 'exists',
      existenceMs: 15,
      requestId: 'r3-ghi',
      requestedLabel: 'MintA',
      servedAt: SERVED_AT,
      totalMs: 180,
    });
    expect(line).toBe(
      `direct-fast-path chain=solana served=fast directMs=120 discoveryMs=n/a kindMs=2 tailMs=40 breakerSkipped=1 governorShed=0 existence=exists existenceMs=15 req=r3-ghi requested=MintA served=${snap.key} asOf={priceUsd:${SERVED_AT}} totalMs=180`,
    );
  });

  it('formats served=fanout line verbatim', () => {
    const snap = snapshotOf({ priceUsd: 1.5 });
    const line = formatFanoutAuditLine({
      chain: 'solana',
      snapshot: snap,
      directMs: 10,
      fanoutMs: 250,
      kindMs: 2,
      tailMs: 60,
      breakerSkipped: 0,
      governorShed: 2,
      existenceLabel: 'skipped',
      existenceMs: 0,
      requestId: 'r4-jkl',
      requestedLabel: 'MintB',
      servedAt: SERVED_AT,
      totalMs: 325,
    });
    expect(line).toBe(
      `direct-fast-path chain=solana served=fanout directMs=10 fanoutMs=250 kindMs=2 tailMs=60 breakerSkipped=0 governorShed=2 existence=skipped existenceMs=0 req=r4-jkl requested=MintB served=${snap.key} asOf={priceUsd:${SERVED_AT}} totalMs=325`,
    );
  });
});
