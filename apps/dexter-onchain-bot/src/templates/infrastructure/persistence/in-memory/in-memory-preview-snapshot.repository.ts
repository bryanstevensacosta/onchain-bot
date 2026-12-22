import { Injectable } from '@nestjs/common';
import {
  cloneResolvedToken,
  PREVIEW_SNAPSHOT_LATEST_ID,
  type PreviewSnapshotRecord,
  type SavePreviewSnapshotInput,
} from '@/templates/domain/preview-snapshot.entity';
import { PreviewSnapshotRepository } from '@/templates/domain/ports/preview-snapshot.repository';

@Injectable()
export class InMemoryPreviewSnapshotRepository extends PreviewSnapshotRepository {
  private latest: PreviewSnapshotRecord | null = null;

  public async findLatest(): Promise<PreviewSnapshotRecord | null> {
    if (!this.latest) return null;
    return {
      ...this.latest,
      token: cloneResolvedToken(this.latest.token),
      updatedAt: new Date(this.latest.updatedAt.getTime()),
    };
  }

  public async saveLatest(
    input: SavePreviewSnapshotInput,
  ): Promise<PreviewSnapshotRecord> {
    const token = cloneResolvedToken(input.token);
    const updatedAt = input.updatedAt ? new Date(input.updatedAt) : new Date();
    const record: PreviewSnapshotRecord = {
      id: PREVIEW_SNAPSHOT_LATEST_ID,
      address: input.address,
      chain: token.chain,
      symbol: token.symbol,
      timeframe: input.timeframe ?? null,
      token,
      updatedAt,
    };
    this.latest = record;
    return {
      ...record,
      token: cloneResolvedToken(record.token),
      updatedAt: new Date(record.updatedAt.getTime()),
    };
  }
}
