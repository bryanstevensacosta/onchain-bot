import { AddressIdVo } from 'address/domain/address-id.vo';
import { emptySnapshotQuote } from './snapshot-quote.types';
import {
  applyMetadataIdentity,
  assembleProviderErrors,
  buildInvalidSnapshotCard,
  buildLiveSnapshotCard,
  buildReplayedSnapshotCard,
  clampFdvAth,
  mergeVenueAndPairCreatedAt,
  sealSnapshotQuote,
  toBondingCurveInfo,
} from './snapshot-card.builder';

const ID = AddressIdVo.from(
  'solana',
  'So11111111111111111111111111111111111111112',
  'token',
);

describe('snapshot-card.builder (pure domain helpers)', () => {
  describe('toBondingCurveInfo', () => {
    it('maps a raw curve reading and drops internal fields', () => {
      expect(
        toBondingCurveInfo({
          launchpadId: 'pump-fun',
          quoteSymbol: 'SOL',
          quoteMint: 'So111',
          progressPercent: 42.5,
        }),
      ).toEqual({
        onCurve: true,
        launchpadId: 'pump-fun',
        quoteSymbol: 'SOL',
        quoteMint: 'So111',
        progressPercent: 42.5,
      });
    });

    it('returns null for null/undefined', () => {
      expect(toBondingCurveInfo(null)).toBeNull();
      expect(toBondingCurveInfo(undefined)).toBeNull();
    });
  });

  describe('buildInvalidSnapshotCard', () => {
    it('builds an invalid card with null quote, null curve and empty sources by default', () => {
      const card = buildInvalidSnapshotCard({
        id: ID,
        supporting: ['dexscreener'],
        providerErrors: { existence: 'dead' },
      });
      expect(card.status).toBe('invalid');
      expect(card.stale).toBe(false);
      expect(card.degraded).toBe(false);
      expect(card.assetId).toBeNull();
      expect(card.bondingCurve).toBeNull();
      expect(card.fdvAth).toBeNull();
      expect(card.sources).toEqual([]);
      expect(card.providerErrors).toEqual({ existence: 'dead' });
      expect(card.priceUsd).toBeNull();
    });
  });

  describe('buildReplayedSnapshotCard', () => {
    const staleAsOf = '2026-11-01T10:00:00.000Z';

    it('replays curve and extras inside the freshness bound and lets live extras win', () => {
      const card = buildReplayedSnapshotCard({
        id: ID,
        supporting: ['dexscreener'],
        rowQuote: {
          ...emptySnapshotQuote(),
          priceUsd: 1.25,
          symbol: 'WIF',
          bondingCurve: {
            onCurve: true,
            launchpadId: 'pump-fun',
            quoteSymbol: 'SOL',
            quoteMint: 'So111',
            progressPercent: 55,
          },
          launchpad: {
            id: 'pump-fun',
            name: 'pump.fun',
            url: 'https://pump.fun/coin/x',
          },
          venue: { dexId: 'pumpfun', labels: [] },
          pairCreatedAt: '2026-11-01T09:00:00.000Z',
        },
        rowSources: ['dexscreener'],
        staleAsOf,
        staleAgeMs: 60_000,
        degraded: false,
        assetId: 'asset-1',
        honeypot: null,
        fdvAth: { fdvUsd: 5000, at: staleAsOf },
        providerErrors: { 'swr-now': 'served' },
        liveExtras: {
          launchpad: null,
          venue: { dexId: 'raydium', labels: ['CLMM'] },
          pairCreatedAt: null,
        },
      });
      expect(card.stale).toBe(true);
      expect(card.staleAsOf).toBe(staleAsOf);
      expect(card.bondingCurve?.progressPercent).toBe(55);
      expect(card.launchpad?.id).toBe('pump-fun');
      expect(card.venue?.dexId).toBe('raydium');
      expect(card.pairCreatedAt).toBe('2026-11-01T09:00:00.000Z');
      expect(card.assetId).toBe('asset-1');
    });

    it('withholds curve and extras past their replay freshness bounds', () => {
      const card = buildReplayedSnapshotCard({
        id: ID,
        supporting: ['dexscreener'],
        rowQuote: {
          ...emptySnapshotQuote(),
          priceUsd: 1.25,
          bondingCurve: {
            onCurve: true,
            launchpadId: 'pump-fun',
            quoteSymbol: 'SOL',
            quoteMint: 'So111',
            progressPercent: 55,
          },
          launchpad: {
            id: 'pump-fun',
            name: 'pump.fun',
            url: 'https://pump.fun/coin/x',
          },
          venue: { dexId: 'pumpfun', labels: [] },
          pairCreatedAt: '2026-11-01T09:00:00.000Z',
        },
        rowSources: ['dexscreener'],
        staleAsOf,
        staleAgeMs: 3_600_000,
        degraded: true,
        assetId: null,
        honeypot: null,
        fdvAth: null,
        providerErrors: {},
        bondingCurveReplayMaxAgeMs: 600_000,
        extrasReplayMaxAgeMs: 600_000,
      });
      expect(card.bondingCurve).toBeNull();
      expect(card.launchpad).toBeNull();
      expect(card.venue).toBeNull();
      expect(card.pairCreatedAt).toBeNull();
    });
  });

  describe('mergeVenueAndPairCreatedAt', () => {
    it('fills null venue and pairCreatedAt from derivation market and rewrites tail timeout note', () => {
      const res = mergeVenueAndPairCreatedAt({
        venue: null,
        pairCreatedAtMs: null,
        market: {
          dexId: 'meteora',
          liquidityUsd: null,
          volume24hUsd: null,
          priceChange24h: null,
          volume1hUsd: null,
          priceChange1h: null,
          txns1hBuys: null,
          txns1hSells: null,
          poolCreatedAtMs: 1_700_000_000_000,
        },
        tailNotes: {
          'tail:venue':
            'timeout (tail budget 400ms) — degraded to null, fail-open',
        },
      });
      expect(res.venue).toEqual({ dexId: 'meteora', labels: [] });
      expect(res.mergedPairCreatedAtMs).toBe(1_700_000_000_000);
      expect(res.tailNotes['tail:venue']).toContain(
        'venue filled from derivation pool',
      );
    });

    it('keeps live tail venue and pairCreatedAt over derivation market', () => {
      const tailNotes = { 'tail:venue': 'other' };
      const res = mergeVenueAndPairCreatedAt({
        venue: { dexId: 'raydium', labels: ['CLMM'] },
        pairCreatedAtMs: 1_600_000_000_000,
        market: {
          dexId: 'meteora',
          liquidityUsd: null,
          volume24hUsd: null,
          priceChange24h: null,
          volume1hUsd: null,
          priceChange1h: null,
          txns1hBuys: null,
          txns1hSells: null,
          poolCreatedAtMs: 1_700_000_000_000,
        },
        tailNotes,
      });
      expect(res.venue).toEqual({ dexId: 'raydium', labels: ['CLMM'] });
      expect(res.mergedPairCreatedAtMs).toBe(1_600_000_000_000);
      expect(res.tailNotes).toBe(tailNotes);
    });
  });

  describe('sealSnapshotQuote', () => {
    it('merges LP lock null-only, seals bondingCurve, computes FDV and deduplicates geckoterminal source', () => {
      const sealed = sealSnapshotQuote({
        chain: 'solana',
        address: ID.address,
        outcomeQuote: {
          ...emptySnapshotQuote(),
          priceUsd: 2,
          totalSupply: 1000,
          fdvUsd: 9999,
          lockedLiquidityPercent: 80,
        },
        outcomeSources: ['geckoterminal'],
        derivedChange24h: 12.5,
        derivedSource: 'geckoterminal-ohlcv',
        market: {
          dexId: 'raydium',
          liquidityUsd: 5000,
          volume24hUsd: null,
          priceChange24h: null,
          volume1hUsd: null,
          priceChange1h: null,
          txns1hBuys: null,
          txns1hSells: null,
          poolCreatedAtMs: null,
        },
        lpLock: { lockedPercent: 20, burnedPercent: 10 },
        bondingCurve: {
          onCurve: true,
          launchpadId: 'pump-fun',
          quoteSymbol: 'SOL',
          quoteMint: 'So111',
          progressPercent: 15,
        },
      });
      expect(sealed.quote.priceChange24h).toBe(12.5);
      expect(sealed.quote.liquidityUsd).toBe(5000);
      expect(sealed.quote.lockedLiquidityPercent).toBe(80);
      expect(sealed.quote.burnedPercent).toBe(10);
      expect(sealed.quote.fdvUsd).toBe(2000);
      expect(sealed.quote.bondingCurve?.progressPercent).toBe(15);
      expect(sealed.sources).toEqual(['geckoterminal', 'geckoterminal-ohlcv']);
      expect(sealed.debugLogs.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('clampFdvAth', () => {
    it('clamps only when existing ATH is strictly below finite live FDV', () => {
      const ath = { fdvUsd: 1000, at: '2026-10-01T00:00:00.000Z' };
      expect(clampFdvAth(ath, 1500, '2026-12-22T00:00:00.000Z')).toEqual({
        fdvUsd: 1500,
        at: '2026-12-22T00:00:00.000Z',
      });
      expect(clampFdvAth(ath, 900, '2026-12-22T00:00:00.000Z')).toBe(ath);
      expect(clampFdvAth(null, 1500, '2026-12-22T00:00:00.000Z')).toBeNull();
    });
  });

  describe('applyMetadataIdentity', () => {
    it('preserves fast-path provenance and fills symbol/name from metadata when provided', () => {
      const q = emptySnapshotQuote();
      expect(applyMetadataIdentity(q, 'onchain', null).identityProvenance).toBe(
        'onchain',
      );
      expect(
        applyMetadataIdentity({ ...q, symbol: 'ABC' }, null, null)
          .identityProvenance,
      ).toBe('market');
      const withMeta = applyMetadataIdentity(q, null, {
        symbol: 'META',
        name: 'Meta Token',
      });
      expect(withMeta.symbol).toBe('META');
      expect(withMeta.name).toBe('Meta Token');
      expect(withMeta.identityProvenance).toBe('metadata');
    });
  });

  describe('assembleProviderErrors', () => {
    it('merges all error channels deterministically', () => {
      const errors = assembleProviderErrors({
        outcomeErrors: { birdeye: 'timeout' },
        breakerSkipped: ['mobula'],
        governor: { key: 'governor:shed-tier-2', value: 'skipped' },
        tailNotes: { 'tail:venue': 'timeout' },
        rotationNotes: [{ key: 'public-rotation:rpc', value: 'backoff' }],
        fastPathSkipNotes: [{ key: 'dev:fast-path', value: 'skipped' }],
        devErrors: { 'dev:birdeye': 'err' },
      });
      expect(Object.keys(errors)).toEqual([
        'birdeye',
        'mobula',
        'governor:shed-tier-2',
        'tail:venue',
        'public-rotation:rpc',
        'dev:fast-path',
        'dev:birdeye',
      ]);
    });
  });

  describe('buildLiveSnapshotCard', () => {
    it('pins bondingCurve over quote spread and computes degraded flag', () => {
      const card = buildLiveSnapshotCard({
        id: ID,
        status: 'ready',
        assetId: 'asset-2',
        launchpad: null,
        venue: null,
        pairCreatedAt: null,
        honeypot: null,
        fdvAth: null,
        supporting: ['dexscreener'],
        sources: ['dexscreener'],
        providerErrors: { 'tail:venue': 'timeout' },
        resolvedQuote: {
          ...emptySnapshotQuote(),
          priceUsd: 1,
          bondingCurve: null,
        },
        bondingCurve: {
          onCurve: true,
          launchpadId: 'pump-fun',
          quoteSymbol: 'SOL',
          quoteMint: 'So111',
          progressPercent: 90,
        },
        devWallets: [],
        devPctSupply: 2,
      });
      expect(card.bondingCurve?.progressPercent).toBe(90);
      expect(card.degraded).toBe(true);
      expect(card.devPctSupply).toBe(2);
    });
  });
});
