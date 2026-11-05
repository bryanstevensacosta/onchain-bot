import {
  SNAPSHOT_EXTRAS_REPLAY_MAX_AGE_MS_DEFAULT,
  extrasForReplay,
  resolveExtrasReplayMaxAgeMs,
} from './snapshot-extras-replay';

/**
 * `snapshot-extras-replay` (`rick-compact-card` §10.20.7 T5).
 *
 * The three extras used to be live-only, so an SWR replay nulled them
 * and the card lost the badge/chain row/pair age on half the serves
 * (measured 2026-11-04: 10 fresh + 10 SWR per token). The policy under
 * test is the same one that already governs the curve: serve the
 * persisted value VERBATIM, but only inside the row-age bound and only
 * when the object passes its structural guard.
 */
const MAX = SNAPSHOT_EXTRAS_REPLAY_MAX_AGE_MS_DEFAULT;

const LAUNCHPAD = {
  id: 'pump-fun',
  name: 'Pump.fun',
  url: 'https://pump.fun/coin/4knPNtzr1KgN9G4AtJTyCUAXZkndqZGcMXX5Fu8cpump',
};
const VENUE = { dexId: 'meteora', labels: ['amm'] };
const PAIR_CREATED_AT = '2026-10-31T11:59:39.000Z';

describe('resolveExtrasReplayMaxAgeMs', () => {
  it('pins the 10-minute default for garbage/absent/blank input', () => {
    for (const raw of [undefined, null, '', '   ', 'abc', {}, [], 0, -1, NaN]) {
      expect(resolveExtrasReplayMaxAgeMs(raw)).toBe(
        SNAPSHOT_EXTRAS_REPLAY_MAX_AGE_MS_DEFAULT,
      );
    }
  });

  it('floors a positive fraction and keeps a valid value verbatim', () => {
    expect(resolveExtrasReplayMaxAgeMs('90000')).toBe(90_000);
    expect(resolveExtrasReplayMaxAgeMs(90_000.9)).toBe(90_000);
    expect(resolveExtrasReplayMaxAgeMs(0.5)).toBe(
      SNAPSHOT_EXTRAS_REPLAY_MAX_AGE_MS_DEFAULT,
    );
  });
});

describe('extrasForReplay', () => {
  it('serves all three persisted values verbatim inside the bound', () => {
    const replayed = extrasForReplay(
      {
        launchpad: LAUNCHPAD,
        venue: VENUE,
        pairCreatedAt: PAIR_CREATED_AT,
      },
      60_000,
      MAX,
    );
    expect(replayed.launchpad).toEqual(LAUNCHPAD);
    expect(replayed.venue).toEqual(VENUE);
    expect(replayed.pairCreatedAt).toBe(PAIR_CREATED_AT);
  });

  it('is a purely age-driven decision: 0 and exactly MAX are inside', () => {
    const extras = { launchpad: LAUNCHPAD };
    expect(extrasForReplay(extras, 0, MAX).launchpad).toEqual(LAUNCHPAD);
    expect(extrasForReplay(extras, MAX, MAX).launchpad).toEqual(LAUNCHPAD);
    expect(extrasForReplay(extras, MAX + 1, MAX).launchpad).toBeNull();
  });

  it('nulls everything on a missing/invalid age (never a guess)', () => {
    const extras = {
      launchpad: LAUNCHPAD,
      venue: VENUE,
      pairCreatedAt: PAIR_CREATED_AT,
    };
    for (const age of [-1, NaN, Infinity, undefined, null]) {
      const replayed = extrasForReplay(extras, age, MAX);
      expect(replayed.launchpad).toBeNull();
      expect(replayed.venue).toBeNull();
      expect(replayed.pairCreatedAt).toBeNull();
    }
    expect(extrasForReplay(extras, 1_000, NaN).launchpad).toBeNull();
  });

  it('serves nulls for a legacy row with no extras', () => {
    const replayed = extrasForReplay({}, 60_000, MAX);
    expect(replayed).toEqual({
      launchpad: null,
      venue: null,
      pairCreatedAt: null,
    });
    expect(extrasForReplay(null, 60_000, MAX)).toEqual({
      launchpad: null,
      venue: null,
      pairCreatedAt: null,
    });
  });

  it('fails the launchpad closed on any contract violation', () => {
    const bad = [
      null,
      'pump-fun',
      [],
      {},
      { id: 'pump-fun' },
      { id: 'pump-fun', name: 'Pump.fun' },
      { id: '', name: 'Pump.fun', url: 'https://x' },
      { id: 'pump-fun', name: '   ', url: 'https://x' },
      { id: 'pump-fun', name: 'Pump.fun', url: '' },
    ];
    for (const launchpad of bad) {
      expect(extrasForReplay({ launchpad }, 60_000, MAX).launchpad).toBeNull();
    }
  });

  it('fails the venue closed on any contract violation (empty labels is legal)', () => {
    const bad = [
      null,
      'meteora',
      [],
      {},
      { dexId: '' },
      { dexId: 'meteora', labels: 'amm' },
      { dexId: 'meteora', labels: [7] },
      { dexId: 'meteora', labels: [null] },
    ];
    for (const venue of bad) {
      expect(extrasForReplay({ venue }, 60_000, MAX).venue).toBeNull();
    }
    expect(
      extrasForReplay({ venue: { dexId: 'pumpfun', labels: [] } }, 1, MAX)
        .venue,
    ).toEqual({ dexId: 'pumpfun', labels: [] });
  });

  it('fails pairCreatedAt closed unless it is a parseable non-empty date', () => {
    const bad = [null, '', '   ', 'not-a-date', 42, {}, []];
    for (const pairCreatedAt of bad) {
      expect(
        extrasForReplay({ pairCreatedAt }, 60_000, MAX).pairCreatedAt,
      ).toBeNull();
    }
    expect(
      extrasForReplay({ pairCreatedAt: PAIR_CREATED_AT }, 1, MAX).pairCreatedAt,
    ).toBe(PAIR_CREATED_AT);
  });
});
