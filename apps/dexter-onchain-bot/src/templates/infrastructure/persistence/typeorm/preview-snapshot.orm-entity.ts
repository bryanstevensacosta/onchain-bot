import { Column, Entity, PrimaryColumn } from 'typeorm';
import type { ResolvedToken } from '@/scan/domain/ports/scan-pipeline.port';

/**
 * Singleton persistence row (`id = 'latest'`) holding the last successfully
 * resolved preview token for `GET /api/dexter/placeholders/:command/preview`.
 *
 * Column naming follows sibling `display-map.orm-entity.ts` and
 * `message-template.orm-entity.ts` (camelCase properties).
 */
@Entity('dexter_preview_snapshots')
export class PreviewSnapshotOrmEntity {
  @PrimaryColumn({ type: 'varchar', length: 32 })
  public id!: string;

  @Column({ type: 'varchar', length: 128 })
  public address!: string;

  @Column({ type: 'varchar', length: 32 })
  public chain!: string;

  @Column({ type: 'varchar', length: 64 })
  public symbol!: string;

  @Column({ type: 'varchar', length: 16, nullable: true })
  public timeframe!: string | null;

  @Column({ type: 'jsonb' })
  public token!: ResolvedToken;

  @Column({ type: 'timestamptz', default: () => 'CURRENT_TIMESTAMP' })
  public updatedAt!: Date;
}
