import { Injectable } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import {
  cloneResolvedToken,
  PREVIEW_SNAPSHOT_LATEST_ID,
  type PreviewSnapshotRecord,
  type SavePreviewSnapshotInput,
} from '@/templates/domain/preview-snapshot.entity';
import { PreviewSnapshotRepository } from '@/templates/domain/ports/preview-snapshot.repository';
import { PreviewSnapshotOrmEntity } from '../preview-snapshot.orm-entity';

const toDomain = (row: PreviewSnapshotOrmEntity): PreviewSnapshotRecord => ({
  id: row.id,
  address: row.address,
  chain: row.chain,
  symbol: row.symbol,
  timeframe: row.timeframe ?? null,
  token: cloneResolvedToken(row.token),
  updatedAt:
    row.updatedAt instanceof Date ? row.updatedAt : new Date(row.updatedAt),
});

@Injectable()
export class TypeOrmPreviewSnapshotRepository extends PreviewSnapshotRepository {
  public constructor(private readonly dataSource: DataSource) {
    super();
  }

  private rows(): Repository<PreviewSnapshotOrmEntity> {
    return this.dataSource.getRepository(PreviewSnapshotOrmEntity);
  }

  public async findLatest(): Promise<PreviewSnapshotRecord | null> {
    const row = await this.rows().findOne({
      where: { id: PREVIEW_SNAPSHOT_LATEST_ID },
    });
    return row ? toDomain(row) : null;
  }

  public async saveLatest(
    input: SavePreviewSnapshotInput,
  ): Promise<PreviewSnapshotRecord> {
    const token = cloneResolvedToken(input.token);
    const entity = new PreviewSnapshotOrmEntity();
    entity.id = PREVIEW_SNAPSHOT_LATEST_ID;
    entity.address = input.address;
    entity.chain = token.chain;
    entity.symbol = token.symbol;
    entity.timeframe = input.timeframe ?? null;
    entity.token = token;
    entity.updatedAt = input.updatedAt ? new Date(input.updatedAt) : new Date();
    const saved = await this.rows().save(entity);
    return toDomain(saved);
  }
}
