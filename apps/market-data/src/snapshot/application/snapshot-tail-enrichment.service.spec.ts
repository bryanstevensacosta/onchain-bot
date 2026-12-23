import { emptySnapshotQuote } from '../domain/snapshot-quote.types';
import { HONEYPOT_TRANSIENT_NOTE } from '../domain/snapshot-honeypot';
import { SnapshotTailEnrichmentService } from './snapshot-tail-enrichment.service';

describe('SnapshotTailEnrichmentService', () => {
  it('resolves typed tail legs, emits dexscreener:side on quote-side pairs, and applies Gecko hint only when detector is null', async () => {
    const launchpad = { detectLaunchpad: jest.fn(async () => null) };
    const dexscreener = {
      getBestPairSummaryForChain: jest.fn(async () => ({
        dexId: 'raydium',
        labels: ['CLMM'],
        pairCreatedAt: 1_700_000_000_000,
        pairAddress: 'pool1',
        baseToken: { address: 'other' },
        quoteToken: { address: 'MintA' },
      })),
    };
    const devHoldings = {
      resolve: jest.fn(async () => ({
        devWallets: [],
        devPctSupply: 3.5,
        providerErrors: { birdeye: 'partial' },
      })),
    };
    const service = new SnapshotTailEnrichmentService(
      launchpad as never,
      dexscreener as never,
      null,
      null,
      devHoldings as never,
      null,
      null,
    );

    const res = await service.resolveTailExtras({
      chain: 'solana',
      address: 'MintA',
      kind: 'token',
      idKey: 'solana:minta',
      launchpad: { resolved: false, value: null },
      venue: {
        resolved: false,
        value: null,
        pairCreatedAt: null,
        pairAddress: null,
        pairSide: null,
      },
      skipDevHoldings: false,
      skipHoneypot: false,
      geckoLaunchpadHint: 'pump-fun',
    });

    expect(res.launchpad?.id).toBe('pump-fun');
    expect(res.venue).toEqual({ dexId: 'raydium', labels: ['CLMM'] });
    expect(res.pairSide).toBe('quote');
    expect(res.tailNotes['dexscreener:side']).toContain('withheld');
    expect(res.devPctSupply).toBe(3.5);
    expect(res.devErrors).toEqual({ 'dev:birdeye': 'partial' });
  });

  it('memoizes definitive GoPlus absences and marks transient failures', async () => {
    const goplus = {
      getTokenSecurity: jest
        .fn()
        .mockResolvedValueOnce({ kind: 'definitive-absence' })
        .mockResolvedValueOnce({ kind: 'transient' }),
    };
    const service = new SnapshotTailEnrichmentService(
      null,
      null,
      null,
      null,
      null,
      goplus as never,
      null,
    );
    const base = {
      chain: 'ethereum',
      kind: 'token',
      launchpad: { resolved: true, value: null },
      venue: {
        resolved: true,
        value: null,
        pairCreatedAt: null,
        pairAddress: null,
        pairSide: null,
      },
      skipDevHoldings: true,
      skipHoneypot: false,
      geckoLaunchpadHint: null,
    };

    await service.resolveTailExtras({
      ...base,
      address: '0x1',
      idKey: 'eth:0x1',
    });
    await service.resolveTailExtras({
      ...base,
      address: '0x1',
      idKey: 'eth:0x1',
    });
    expect(goplus.getTokenSecurity).toHaveBeenCalledTimes(1);

    const transient = await service.resolveTailExtras({
      ...base,
      address: '0x2',
      idKey: 'eth:0x2',
    });
    expect(transient.tailNotes['tail:honeypot']).toBe(HONEYPOT_TRANSIENT_NOTE);
  });

  it('builds fast-path skip notes only for eligible chains/legs', () => {
    const goplus = { getTokenSecurity: jest.fn() };
    const service = new SnapshotTailEnrichmentService(
      null,
      null,
      null,
      null,
      null,
      goplus as never,
      null,
    );
    expect(
      service.buildFastPathSkipNotes({
        chain: 'ethereum',
        kind: 'token',
        skipDevHoldings: true,
        skipHoneypot: true,
      }),
    ).toEqual([
      { key: 'dev:fast-path', value: 'skipped (fast-path budget)' },
      { key: 'honeypot:fast-path', value: 'skipped (fast-path budget)' },
    ]);
    expect(
      service.buildFastPathSkipNotes({
        chain: 'solana',
        kind: 'token',
        skipDevHoldings: true,
        skipHoneypot: true,
      }),
    ).toEqual([{ key: 'dev:fast-path', value: 'skipped (fast-path budget)' }]);
  });

  it('resolves Solana metadata identity only when quote is unnamed', async () => {
    const reader = {
      getTokenBasics: jest.fn(async () => ({
        metadata: { symbol: 'META', name: 'Meta Token' },
      })),
    };
    const service = new SnapshotTailEnrichmentService(
      null,
      null,
      null,
      null,
      null,
      null,
      reader as never,
    );

    const named = await service.resolveMetadataIdentity(
      'solana',
      'token',
      'MintA',
      { ...emptySnapshotQuote(), symbol: 'EXISTING' },
      {},
    );
    expect(named).toBeNull();
    expect(reader.getTokenBasics).not.toHaveBeenCalled();

    const meta = await service.resolveMetadataIdentity(
      'solana',
      'token',
      'MintA',
      emptySnapshotQuote(),
      {},
    );
    expect(meta).toEqual({ symbol: 'META', name: 'Meta Token' });
  });
});
