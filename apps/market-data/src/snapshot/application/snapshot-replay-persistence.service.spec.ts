import { AddressIdVo } from 'address/domain/address-id.vo';
import { emptySnapshotQuote } from '../domain/snapshot-quote.types';
import { SnapshotHistoryRepository } from '../infrastructure/snapshot-history.repository';
import { PendingAgingService } from './pending-aging.service';
import { SnapshotReplayPersistenceService } from './snapshot-replay-persistence.service';

const ID = AddressIdVo.from(
  'solana',
  'So11111111111111111111111111111111111111112',
  'token',
);

describe('SnapshotReplayPersistenceService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('serves SWR replay within [min, staleMaxAge) and skips identity-less token rows', async () => {
    const history = new SnapshotHistoryRepository();
    const assets = {
      resolve: jest.fn(async () => ({ id: 'asset-1' })),
      upsert: jest.fn(),
    };
    const service = new SnapshotReplayPersistenceService(
      history,
      assets as never,
      null,
      null,
    );
    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now);

    await history.save({
      key: ID.key,
      chain: ID.chain,
      address: ID.address,
      kind: 'token',
      status: 'ready',
      quote: { ...emptySnapshotQuote(), priceUsd: 1.5 },
      sources: ['dexscreener'],
      providerErrors: {},
    });

    jest.spyOn(Date, 'now').mockReturnValue(now + 60_000);
    expect(
      await service.tryBuildSwrReplay({
        knownId: 'solana',
        inputValue: ID.address,
        kind: 'token',
        id: ID,
        supporting: ['dexscreener'],
      }),
    ).toBeNull();

    await history.save({
      key: ID.key,
      chain: ID.chain,
      address: ID.address,
      kind: 'token',
      status: 'ready',
      quote: { ...emptySnapshotQuote(), priceUsd: 1.5, symbol: 'WIF' },
      sources: ['dexscreener'],
      providerErrors: {},
    });
    jest.spyOn(Date, 'now').mockReturnValue(now + 120_000);
    const swr = await service.tryBuildSwrReplay({
      knownId: 'solana',
      inputValue: ID.address,
      kind: 'token',
      id: ID,
      supporting: ['dexscreener'],
    });
    expect(swr?.stale).toBe(true);
    expect(swr?.assetId).toBe('asset-1');
    expect(swr?.symbol).toBe('WIF');
  });

  it('escalates consecutive pendings to invalid and persists invalid history', async () => {
    const history = new SnapshotHistoryRepository();
    const aging = new PendingAgingService();
    const saveSpy = jest.spyOn(history, 'save');
    const service = new SnapshotReplayPersistenceService(
      history,
      null,
      aging,
      null,
    );
    const input = {
      knownId: 'solana',
      inputValue: ID.address,
      kind: 'token',
      id: ID,
      supporting: ['dexscreener'],
      providerErrors: { dexscreener: 'timeout' },
      launchpad: null,
      venue: null,
      pairCreatedAt: null,
      honeypot: null,
      fdvAth: null,
    };

    expect(await service.tryBuildStaleFloorOrAging(input)).toBeNull();
    expect(await service.tryBuildStaleFloorOrAging(input)).toBeNull();
    const escalated = await service.tryBuildStaleFloorOrAging(input);
    expect(escalated?.kind).toBe('invalid');
    expect(escalated?.snapshot.status).toBe('invalid');
    expect(saveSpy).toHaveBeenCalledTimes(1);
  });

  it('falls back to asset upsert when resolve throws and records nullMetrics on pending save', async () => {
    const history = new SnapshotHistoryRepository();
    const assets = {
      resolve: jest.fn(async () => {
        throw new Error('not found');
      }),
      upsert: jest.fn(async () => ({ id: 'asset-new' })),
    };
    const metrics = { record: jest.fn() };
    const service = new SnapshotReplayPersistenceService(
      history,
      assets as never,
      null,
      metrics as never,
    );
    expect(
      await service.resolveAssetId('solana', ID.address, {
        symbol: 'WIF',
        name: 'dogwifhat',
      }),
    ).toBe('asset-new');
    service.recordCachedPendingMetric();
    expect(metrics.record).toHaveBeenCalledWith('cached');
  });
});
