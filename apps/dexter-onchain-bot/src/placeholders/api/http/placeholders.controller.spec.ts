import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TEMPLATE_COMMANDS } from '@/placeholders/domain/placeholder-registry';
import {
  DISPLAY_RESOLVER,
  TemplateRendererService,
} from '@/placeholders/application/template-renderer.service';
import type { ResolvedToken } from '@/scan/domain/ports/scan-pipeline.port';
import { DisplayMap } from '@/templates/domain/display-map.entity';
import { DisplayResolverService } from '@/templates/application/display-resolver.service';
import { PreviewSnapshotRepository } from '@/templates/domain/ports/preview-snapshot.repository';
import { InMemoryDisplayMapRepository } from '@/templates/infrastructure/persistence/in-memory/in-memory-display-map.repository';
import { InMemoryPreviewSnapshotRepository } from '@/templates/infrastructure/persistence/in-memory/in-memory-preview-snapshot.repository';
import {
  PLACEHOLDER_DISPLAY_MAP_KEYS,
  PlaceholdersController,
} from './placeholders.controller';

const statusOf = async (run: () => Promise<unknown>): Promise<number> => {
  try {
    await run();
  } catch (error) {
    const status = (error as { getStatus?: () => number }).getStatus;
    if (typeof status === 'function') {
      return (error as { getStatus: () => number }).getStatus();
    }
    throw error;
  }
  throw new Error('expected the call to throw');
};

describe('PlaceholdersController (todo 7 placeholder catalog)', () => {
  it('GET ca lists ≥22 keys incl. the derived {{chainDisplay}}', () => {
    const controller = new PlaceholdersController();
    const view = controller.list('ca');
    expect(view.command).toBe('ca');
    expect(view.placeholders.length).toBeGreaterThanOrEqual(22);
    const keys = view.placeholders.map((entry) => entry.key);
    expect(keys).toContain('symbol');
    expect(keys).toContain('chainDisplay');
    expect(keys).not.toContain('chainEmoji');
    expect(keys).not.toContain('timeframe');
    for (const key of [
      'launchpadText',
      'launchpadTextLink',
      'launchpadIcon',
      'launchpadIconLink',
    ]) {
      expect(keys).toContain(key);
      const entry = view.placeholders.find((row) => row.key === key);
      expect(entry?.type).toBe('derived');
      expect(entry?.example).not.toBe('');
    }
    for (const entry of view.placeholders) {
      expect(entry.key).toEqual(expect.any(String));
      expect(entry.type).toEqual(expect.any(String));
      expect(typeof entry.nullable).toBe('boolean');
      expect(entry.example).toEqual(expect.any(String));
    }
  });

  it('GET c includes timeframe; GET bare matches ca minus timeframe', () => {
    const controller = new PlaceholdersController();
    const c = controller.list('c');
    expect(c.placeholders.map((entry) => entry.key)).toContain('timeframe');
    const cc = controller.list('cc');
    expect(cc.placeholders.map((entry) => entry.key)).toContain('timeframe');
    const bare = controller.list('bare');
    expect(bare.placeholders.length).toBeGreaterThanOrEqual(22);
    expect(bare.placeholders.map((entry) => entry.key)).not.toContain(
      'timeframe',
    );
  });

  it('GET unknown command → 404', async () => {
    const controller = new PlaceholdersController();
    await expect(
      (async () => controller.list('start'))(),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(await statusOf(async () => controller.list('start'))).toBe(404);
  });

  it('every key of every command has an explicit PLACEHOLDER_META row (C9)', () => {
    // The controller falls back to `{type:'string', nullable:true,
    // example:''}` when a key is missing from PLACEHOLDER_META — a
    // silent gap. Every real row carries a non-empty example, so a
    // fallback is detectable at the response boundary. This iterates
    // ALL commands, so a key added to the registry without metadata
    // fails here instead of shipping an empty catalog entry.
    const controller = new PlaceholdersController();
    for (const command of TEMPLATE_COMMANDS) {
      for (const entry of controller.list(command).placeholders) {
        expect(entry.example).not.toBe('');
        expect(entry.type).not.toBe('');
      }
    }
  });

  it('exposes holderTopRow META (derived, nullable, blank-line example)', () => {
    const controller = new PlaceholdersController();
    const entry = controller
      .list('ca')
      .placeholders.find((row) => row.key === 'holderTopRow');
    expect(entry).toBeDefined();
    expect(entry?.type).toBe('derived');
    expect(entry?.nullable).toBe(true);
    expect(entry?.example).toBe(
      '\\n\\n👥 TH: `4.3`⋅`3.3`⋅`2.8`⋅`2.3`⋅`1.8` [`20%`]',
    );
    expect(entry?.example.startsWith('\\n\\n')).toBe(true);
    expect(entry?.description).toEqual(expect.any(String));
  });

  it('returns placeholders alphabetically by key for ca + c (timeframe only c/cc)', () => {
    const controller = new PlaceholdersController();
    for (const command of ['ca', 'x'] as const) {
      const keys = controller.list(command).placeholders.map((e) => e.key);
      expect(keys).toEqual(
        [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      );
      expect(keys).not.toContain('timeframe');
    }
    const cKeys = controller.list('c').placeholders.map((e) => e.key);
    expect(cKeys).toEqual(
      [...cKeys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    expect(cKeys).toContain('timeframe');
  });

  describe('GET :command/preview', () => {
    const BASE_TOKEN: ResolvedToken = {
      address: '2o1wthqgEbeLr3Lxv4LtBYHtFTbMK4TmSr9U5RsPpump',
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
      launchpad: {
        id: 'pump-fun',
        name: 'pump.fun',
        url: 'https://pump.fun/coin/2o1wthqgEbeLr3Lxv4LtBYHtFTbMK4TmSr9U5RsPpump',
      },
      holderConcentration: {
        topPercents: [4.1, 3.2, 2.5],
        top10Percent: 18,
      },
    };

    it('throws 404 on unknown command', async () => {
      const controller = new PlaceholdersController();
      expect(await statusOf(() => controller.preview('start'))).toBe(404);
    });

    it('returns snapshot: null and previewValue: null with accurate displayMapKeys when empty', async () => {
      const snapshots = new InMemoryPreviewSnapshotRepository();
      const renderer = new TemplateRendererService();
      const controller = new PlaceholdersController(renderer, snapshots);

      const view = await controller.preview('bare');
      expect(view.command).toBe('bare');
      expect(view.snapshot).toBeNull();
      expect(view.placeholders.every((p) => p.previewValue === null)).toBe(
        true,
      );
      const headerIcon = view.placeholders.find((p) => p.key === 'headerIcon');
      expect(headerIcon?.displayMapKeys).toEqual([
        'launchpad',
        'launchpadName',
        'chain',
      ]);
      const chainDisplay = view.placeholders.find(
        (p) => p.key === 'chainDisplay',
      );
      expect(chainDisplay?.displayMapKeys).toEqual(['chain']);
      const symbol = view.placeholders.find((p) => p.key === 'symbol');
      expect(symbol?.displayMapKeys).toEqual([]);
      expect(Object.keys(PLACEHOLDER_DISPLAY_MAP_KEYS)).toHaveLength(12);
    });

    it('renders intact values (incl. leading @ on venueSuffix and \\n\\n on holderTopRow), silent "", and updates immediately after DisplayMap refresh', async () => {
      const mapRepo = new InMemoryDisplayMapRepository();
      const chainRow = DisplayMap.create({
        placeholderKey: 'chain',
        matchValue: 'solana',
        display: '🟣',
      });
      const lpIconRow = DisplayMap.create({
        placeholderKey: 'launchpad',
        matchValue: 'pump-fun',
        display: '💊',
      });
      const lpNameRow = DisplayMap.create({
        placeholderKey: 'launchpadName',
        matchValue: 'pump-fun',
        display: 'Pump',
      });
      await mapRepo.save(chainRow);
      await mapRepo.save(lpIconRow);
      await mapRepo.save(lpNameRow);
      const displays = new DisplayResolverService(mapRepo);
      await displays.refresh();

      const snapshots = new InMemoryPreviewSnapshotRepository();
      await snapshots.saveLatest({
        address: BASE_TOKEN.address,
        timeframe: '5m',
        token: BASE_TOKEN,
      });

      const renderer = new TemplateRendererService(displays);
      const controller = new PlaceholdersController(renderer, snapshots);

      const first = await controller.preview('bare');
      expect(first.snapshot).toEqual(
        expect.objectContaining({
          address: BASE_TOKEN.address,
          chain: 'solana',
          symbol: 'CHALE',
          name: 'Chale',
          launchpadId: 'pump-fun',
          timeframe: '5m',
        }),
      );
      const byKey = (key: string) =>
        first.placeholders.find((p) => p.key === key)?.previewValue;
      expect(byKey('symbol')).toBe('CHALE');
      expect(byKey('chainDisplay')).toBe('🟣');
      expect(byKey('headerIcon')).toBe(
        '[💊](https://pump.fun/coin/2o1wthqgEbeLr3Lxv4LtBYHtFTbMK4TmSr9U5RsPpump)',
      );
      // Must NOT lose leading ' @ ' via cleanupDanglingSeparators
      expect(byKey('venueSuffix')).toBe(' @ Pump');
      // Must preserve leading '\n\n' in raw previewValue
      expect(byKey('holderTopRow')?.startsWith('\n\n')).toBe(true);
      // Fresh token → legitimate silence is '' (NOT null)
      expect(byKey('staleBadge')).toBe('');

      // Editing a DisplayMap + refresh() must update output immediately without re-saving snapshot.
      lpIconRow.updateDisplay('🧪');
      await mapRepo.save(lpIconRow);
      await displays.refresh();

      const second = await controller.preview('bare');
      expect(
        second.placeholders.find((p) => p.key === 'headerIcon')?.previewValue,
      ).toBe(
        '[🧪](https://pump.fun/coin/2o1wthqgEbeLr3Lxv4LtBYHtFTbMK4TmSr9U5RsPpump)',
      );
    });

    it('degrades gracefully on legacy/minimal JSONB snapshots missing optional fields', async () => {
      const snapshots = new InMemoryPreviewSnapshotRepository();
      await snapshots.saveLatest({
        address: 'SoMinimal',
        token: {
          address: 'SoMinimal',
          chain: 'solana',
          symbol: 'MIN',
        } as ResolvedToken,
      });
      const renderer = new TemplateRendererService();
      const controller = new PlaceholdersController(renderer, snapshots);

      const view = await controller.preview('ca');
      expect(view.snapshot?.symbol).toBe('MIN');
      expect(view.snapshot?.launchpadId).toBeNull();
      expect(view.snapshot?.name).toBeNull();
      expect(
        view.placeholders.find((p) => p.key === 'symbol')?.previewValue,
      ).toBe('MIN');
      expect(
        view.placeholders.find((p) => p.key === 'launchpadIcon')?.previewValue,
      ).toBe('');
    });

    it('receives TemplateRendererService and PreviewSnapshotRepository through NestJS DI (no Object metadata trap)', async () => {
      const snapshots = new InMemoryPreviewSnapshotRepository();
      await snapshots.saveLatest({
        address: BASE_TOKEN.address,
        token: BASE_TOKEN,
      });
      const mapRepo = new InMemoryDisplayMapRepository();
      const displays = new DisplayResolverService(mapRepo);

      const moduleRef = await Test.createTestingModule({
        controllers: [PlaceholdersController],
        providers: [
          TemplateRendererService,
          { provide: DISPLAY_RESOLVER, useValue: displays },
          { provide: PreviewSnapshotRepository, useValue: snapshots },
        ],
      }).compile();

      const controller = moduleRef.get(PlaceholdersController);
      const view = await controller.preview('bare');
      expect(view.snapshot?.symbol).toBe('CHALE');
      expect(
        view.placeholders.find((p) => p.key === 'symbol')?.previewValue,
      ).toBe('CHALE');
    });
  });
});
