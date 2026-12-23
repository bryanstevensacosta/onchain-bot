import { AddressIdVo } from 'address/domain/address-id.vo';
import { emptySnapshotQuote } from '../domain/snapshot-quote.types';
import {
  SnapshotFinalizerService,
  type FinalizeSnapshotInput,
} from './snapshot-finalizer.service';

const ID = AddressIdVo.from(
  'solana',
  'So11111111111111111111111111111111111111112',
  'token',
);

function makeDeps() {
  const order: string[] = [];
  const fanoutPipeline = {
    recordProviderTelemetry: jest.fn(),
  };
  const tailEnrichment = {
    startPumpCurve: jest.fn(() => null),
    resolvePumpCurve: jest.fn(async () => null),
    resolveTailExtras: jest.fn(async () => ({
      launchpad: null,
      venue: null,
      pairCreatedAtMs: null,
      pairAddress: null,
      pairSide: null,
      geckoPoolsAttempted: null,
      devWallets: null,
      devPctSupply: null,
      devErrors: {},
      honeypot: null,
      lpLock: null,
      tailNotes: {},
      tailMs: 12,
    })),
    buildFastPathSkipNotes: jest.fn(() => []),
    resolveMetadataIdentity: jest.fn(async () => ({
      symbol: 'META',
      name: 'Meta Token',
    })),
  };
  const ohlcvDerivation = {
    resolveDerivedChange24h: jest.fn(async () => ({
      change: null,
      seeded: 0,
      source: null,
      market: null,
    })),
  };
  const fdvAth = {
    resolveForLiveSnapshot: jest.fn(async () => {
      order.push('ath');
      return { fdvUsd: 5000, at: '2026-10-01T00:00:00.000Z' };
    }),
  };
  const replayPersistence = {
    tryBuildStaleFloorOrAging: jest.fn(async () => null),
    resolveAssetId: jest.fn(async () => 'asset-1'),
    saveLiveSnapshot: jest.fn(async () => {
      order.push('save');
    }),
  };
  const service = new SnapshotFinalizerService(
    fanoutPipeline as never,
    tailEnrichment as never,
    ohlcvDerivation as never,
    fdvAth as never,
    replayPersistence as never,
  );
  return {
    service,
    order,
    fanoutPipeline,
    tailEnrichment,
    fdvAth,
    replayPersistence,
  };
}

function baseInput(
  overrides: Partial<FinalizeSnapshotInput> = {},
): FinalizeSnapshotInput {
  return {
    knownId: 'solana',
    inputValue: ID.address,
    kind: 'token',
    id: ID,
    supporting: ['dexscreener'],
    outcome: {
      quote: { ...emptySnapshotQuote(), priceUsd: 2, totalSupply: 1000 },
      sources: ['dexscreener'],
      errors: {},
      allFailed: false,
    },
    launchpad: { resolved: false, value: null },
    bondingCurve: null,
    venue: {
      resolved: false,
      value: null,
      pairCreatedAt: null,
      pairAddress: null,
      pairSide: null,
    },
    skipDevHoldings: false,
    skipHoneypot: false,
    breakerSkipped: [],
    breakerAdmitted: ['dexscreener'],
    governor: null,
    outcomeIsAggregate: true,
    rotationNotes: [],
    ...overrides,
  };
}

describe('SnapshotFinalizerService', () => {
  it('resolves historical FDV ATH strictly before persisting live snapshot and applies metadata identity', async () => {
    const deps = makeDeps();
    const result = await deps.service.finalize(baseInput());
    expect(deps.order).toEqual(['ath', 'save']);
    expect(result.tailMs).toBe(12);
    expect(result.snapshot.status).toBe('ready');
    expect(result.snapshot.symbol).toBe('META');
    expect(result.snapshot.identityProvenance).toBe('metadata');
    expect(result.snapshot.assetId).toBe('asset-1');
    expect(result.snapshot.fdvAth?.fdvUsd).toBe(5000);
    expect(deps.fanoutPipeline.recordProviderTelemetry).toHaveBeenCalledTimes(
      1,
    );
  });

  it('returns stale/invalid fallback without saving live snapshot when quoteFailed', async () => {
    const deps = makeDeps();
    const fallbackSnap = {
      status: 'invalid',
      stale: false,
      providerErrors: { aging: 'escalated' },
    };
    deps.replayPersistence.tryBuildStaleFloorOrAging.mockResolvedValueOnce({
      kind: 'invalid',
      snapshot: fallbackSnap,
    } as never);
    const result = await deps.service.finalize(
      baseInput({
        outcome: {
          quote: emptySnapshotQuote(),
          sources: [],
          errors: { dexscreener: 'timeout' },
          allFailed: true,
        },
      }),
    );
    expect(result.snapshot).toBe(fallbackSnap);
    expect(deps.replayPersistence.saveLiveSnapshot).not.toHaveBeenCalled();
  });

  it('delegates startPumpCurve and resolvePumpCurve to tailEnrichment', async () => {
    const deps = makeDeps();
    expect(
      deps.service.startPumpCurve('solana', 'token', ID.address),
    ).toBeNull();
    expect(await deps.service.resolvePumpCurve(null)).toBeNull();
    expect(deps.tailEnrichment.startPumpCurve).toHaveBeenCalledWith(
      'solana',
      'token',
      ID.address,
    );
    expect(deps.tailEnrichment.resolvePumpCurve).toHaveBeenCalledWith(null);
  });
});
