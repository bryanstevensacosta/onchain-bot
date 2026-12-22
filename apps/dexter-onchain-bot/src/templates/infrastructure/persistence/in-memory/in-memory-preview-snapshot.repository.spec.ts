import type { ResolvedToken } from '@/scan/domain/ports/scan-pipeline.port';
import { PREVIEW_SNAPSHOT_LATEST_ID } from '@/templates/domain/preview-snapshot.entity';
import { InMemoryPreviewSnapshotRepository } from './in-memory-preview-snapshot.repository';

const SAMPLE_TOKEN: ResolvedToken = {
  address: 'So11111111111111111111111111111111111111112',
  chain: 'solana',
  symbol: 'CHALE',
  name: 'Chale',
  marketCapUsd: 23300,
  fdvUsd: 23300,
  priceUsd: 0.0000233,
  priceChange24h: 80,
  liquidityUsd: 7900,
  lockedLiquidityPercent: null,
  burnedPercent: null,
  volume24hUsd: 88100,
  holders: 120,
  top10HolderPercent: 18,
  top20HolderPercent: 25,
  totalSupply: 1_000_000_000,
  circulatingSupply: 1_000_000_000,
  maxSupply: 1_000_000_000,
  devWallets: [],
  devPctSupply: 0,
  poolAddress: 'Pool1111',
  source: 'market-data-http',
};

describe('InMemoryPreviewSnapshotRepository', () => {
  it('returns null when no snapshot has been stored yet', async () => {
    const repo = new InMemoryPreviewSnapshotRepository();
    await expect(repo.findLatest()).resolves.toBeNull();
  });

  it('persists singleton id=latest with metadata, cloned token, and Date timestamp', async () => {
    const repo = new InMemoryPreviewSnapshotRepository();
    const mutable = { ...SAMPLE_TOKEN, name: 'BeforeMutation' };
    const saved = await repo.saveLatest({
      address: SAMPLE_TOKEN.address,
      timeframe: '5m',
      token: mutable,
    });

    mutable.name = 'AfterMutation';
    expect(saved.id).toBe(PREVIEW_SNAPSHOT_LATEST_ID);
    expect(saved.address).toBe(SAMPLE_TOKEN.address);
    expect(saved.chain).toBe('solana');
    expect(saved.symbol).toBe('CHALE');
    expect(saved.timeframe).toBe('5m');
    expect(saved.updatedAt).toBeInstanceOf(Date);
    expect(saved.token.name).toBe('BeforeMutation');

    const loaded = await repo.findLatest();
    expect(loaded).not.toBeNull();
    expect(loaded?.id).toBe('latest');
    expect(loaded?.token.name).toBe('BeforeMutation');
  });

  it('overwrites the singleton row and defaults omitted timeframe to null', async () => {
    const repo = new InMemoryPreviewSnapshotRepository();
    await repo.saveLatest({
      address: SAMPLE_TOKEN.address,
      timeframe: '1h',
      token: SAMPLE_TOKEN,
    });
    const second = await repo.saveLatest({
      address: '0x0000000000000000000000000000000000000001',
      token: {
        ...SAMPLE_TOKEN,
        address: '0x0000000000000000000000000000000000000001',
        chain: 'ethereum',
        symbol: 'ETH',
      },
    });
    expect(second.id).toBe('latest');
    expect(second.chain).toBe('ethereum');
    expect(second.symbol).toBe('ETH');
    expect(second.timeframe).toBeNull();

    const loaded = await repo.findLatest();
    expect(loaded?.symbol).toBe('ETH');
    expect(loaded?.timeframe).toBeNull();
  });
});
