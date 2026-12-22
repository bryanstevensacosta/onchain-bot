import type {
  PreviewSnapshotRecord,
  SavePreviewSnapshotInput,
} from '../preview-snapshot.entity';

/**
 * Repository port for the singleton latest preview snapshot (`id = 'latest'`).
 *
 * Abstract class (NOT interface) so NestJS emits a concrete runtime DI token
 * usable with `@Inject(PreviewSnapshotRepository)` without a separate symbol
 * (matches `DisplayMapRepository` and `LaunchpadOverrideRepository`).
 */
export abstract class PreviewSnapshotRepository {
  public abstract findLatest(): Promise<PreviewSnapshotRecord | null>;
  public abstract saveLatest(
    input: SavePreviewSnapshotInput,
  ): Promise<PreviewSnapshotRecord>;
}
