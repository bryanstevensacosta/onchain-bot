import { RetryableProviderError } from 'provider/domain/retryable-provider.error';
import { SnapshotHistoryRepository } from '../infrastructure/snapshot-history.repository';
import { SnapshotFdvAthService } from './snapshot-fdv-ath.service';

const BASE_INPUT = {
  key: 'solana:mint1',
  chain: 'solana',
  address: 'mint1',
  kind: 'token',
  totalSupply: 1_000_000,
  maxSupply: null,
  pairAddress: 'pool1',
  pairSide: 'base' as const,
  pairCreatedAtMs: null,
  liveFdvUsd: 500,
};

describe('SnapshotFdvAthService', () => {
  const originalEnabled = process.env['SNAPSHOT_ATH_SEED_ENABLED'];

  afterEach(() => {
    if (originalEnabled === undefined) {
      delete process.env['SNAPSHOT_ATH_SEED_ENABLED'];
    } else {
      process.env['SNAPSHOT_ATH_SEED_ENABLED'] = originalEnabled;
    }
    jest.restoreAllMocks();
  });

  it('skips seeding when marker is already seeded and clamps live FDV max-only', async () => {
    const history = {
      findFdvAth: jest.fn(async () => ({
        ath: { fdvUsd: 1000, at: '2026-10-01T00:00:00.000Z' },
        seeded: true,
      })),
      saveSeeded: jest.fn(),
    } as unknown as SnapshotHistoryRepository;
    const gecko = { getPoolOhlcvDay: jest.fn() };
    const service = new SnapshotFdvAthService(history, gecko as never);

    expect(await service.resolveForLiveSnapshot(BASE_INPUT)).toEqual({
      fdvUsd: 1000,
      at: '2026-10-01T00:00:00.000Z',
    });
    expect(gecko.getPoolOhlcvDay).not.toHaveBeenCalled();

    const clamped = await service.resolveForLiveSnapshot({
      ...BASE_INPUT,
      liveFdvUsd: 2500,
    });
    expect(clamped?.fdvUsd).toBe(2500);
  });

  it('seeds one-shot Gecko day candles and re-reads historical ATH', async () => {
    const nowSec = Math.floor(Date.now() / 1000) - 86_400;
    const history = {
      findFdvAth: jest
        .fn()
        .mockResolvedValueOnce({ ath: null, seeded: false })
        .mockResolvedValueOnce({
          ath: {
            fdvUsd: 12_000_000,
            at: new Date(nowSec * 1000).toISOString(),
          },
          seeded: true,
        }),
      saveSeeded: jest.fn(async (row: unknown) => row),
    } as unknown as SnapshotHistoryRepository;
    const gecko = {
      getPoolOhlcvDay: jest.fn(async () => [[nowSec, 1, 12, 1, 5, 10]]),
    };
    const service = new SnapshotFdvAthService(history, gecko as never);
    const ath = await service.resolveForLiveSnapshot({
      ...BASE_INPUT,
      pairCreatedAtMs: (nowSec + 10) * 1000,
    });
    expect(gecko.getPoolOhlcvDay).toHaveBeenCalledTimes(1);
    expect(history.saveSeeded).toHaveBeenCalledTimes(1);
    expect(ath?.fdvUsd).toBe(12_000_000);
  });

  it('memoizes definitive null answers (6h) and does not re-call Gecko', async () => {
    const history = {
      findFdvAth: jest.fn(async () => ({ ath: null, seeded: false })),
      saveSeeded: jest.fn(),
    } as unknown as SnapshotHistoryRepository;
    const gecko = { getPoolOhlcvDay: jest.fn(async () => null) };
    const service = new SnapshotFdvAthService(history, gecko as never);

    await service.resolveForLiveSnapshot(BASE_INPUT);
    await service.resolveForLiveSnapshot(BASE_INPUT);
    expect(gecko.getPoolOhlcvDay).toHaveBeenCalledTimes(1);
  });

  it('applies 60s transient backoff on HTTP 429', async () => {
    const history = {
      findFdvAth: jest.fn(async () => ({ ath: null, seeded: false })),
      saveSeeded: jest.fn(),
    } as unknown as SnapshotHistoryRepository;
    const gecko = {
      getPoolOhlcvDay: jest.fn(async () => {
        throw new RetryableProviderError(
          'geckoterminal',
          'rate-limited',
          0,
          429,
        );
      }),
    };
    const service = new SnapshotFdvAthService(history, gecko as never);

    await service.resolveForLiveSnapshot(BASE_INPUT);
    await service.resolveForLiveSnapshot(BASE_INPUT);
    expect(gecko.getPoolOhlcvDay).toHaveBeenCalledTimes(1);
  });

  it('respects SNAPSHOT_ATH_SEED_ENABLED=false kill-switch', async () => {
    process.env['SNAPSHOT_ATH_SEED_ENABLED'] = 'false';
    const history = {
      findFdvAth: jest.fn(async () => ({ ath: null, seeded: false })),
      saveSeeded: jest.fn(),
    } as unknown as SnapshotHistoryRepository;
    const gecko = { getPoolOhlcvDay: jest.fn() };
    const service = new SnapshotFdvAthService(history, gecko as never);

    expect(await service.resolveForLiveSnapshot(BASE_INPUT)).toBeNull();
    expect(gecko.getPoolOhlcvDay).not.toHaveBeenCalled();
  });
});
