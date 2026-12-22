import type { ResolvedToken } from '@/scan/domain/ports/scan-pipeline.port';

export const PREVIEW_SNAPSHOT_LATEST_ID = 'latest';

export interface PreviewSnapshotRecord {
  readonly id: string;
  readonly address: string;
  readonly chain: string;
  readonly symbol: string;
  readonly timeframe: string | null;
  readonly token: ResolvedToken;
  readonly updatedAt: Date;
}

export interface SavePreviewSnapshotInput {
  readonly address: string;
  readonly timeframe?: string | null;
  readonly token: ResolvedToken;
  readonly updatedAt?: Date;
}

/**
 * Defensive JSON round-trip clone so callers mutating their input object
 * (or consumers mutating the returned snapshot) cannot corrupt stored state.
 */
export function cloneResolvedToken(token: ResolvedToken): ResolvedToken {
  return JSON.parse(JSON.stringify(token)) as ResolvedToken;
}
