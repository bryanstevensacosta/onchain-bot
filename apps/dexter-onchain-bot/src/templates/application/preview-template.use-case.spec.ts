import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TemplateRendererService } from '@/placeholders/application/template-renderer.service';
import type { ResolvedToken } from '@/scan/domain/ports/scan-pipeline.port';
import type { ResolveOutcome } from '@/scan/application/pipeline/token-scan.pipeline';
import { DisplayMap } from '@/templates/domain/display-map.entity';
import { DisplayResolverService } from '@/templates/application/display-resolver.service';
import { MessageTemplate } from '@/templates/domain/message-template.entity';
import { InMemoryDisplayMapRepository } from '@/templates/infrastructure/persistence/in-memory/in-memory-display-map.repository';
import { InMemoryMessageTemplateRepository } from '@/templates/infrastructure/persistence/in-memory/in-memory-message-template.repository';
import {
  PreviewTemplateUseCase,
  type PreviewScanPipeline,
  type PreviewTemplateResult,
} from './preview-template.use-case';

const SOL_ADDRESS = 'So11111111111111111111111111111111111111112';

const TOKEN: ResolvedToken = {
  address: SOL_ADDRESS,
  chain: 'solana',
  symbol: 'SOL',
  name: 'Solana',
  marketCapUsd: 80_000_000_000,
  fdvUsd: 95_000_000_000,
  priceUsd: 164.32,
  priceChange24h: 2.5,
  liquidityUsd: 12_000_000,
  lockedLiquidityPercent: 80,
  burnedPercent: 5,
  volume24hUsd: 2_500_000_000,
  holders: 1_200_000,
  top10HolderPercent: 12.5,
  top20HolderPercent: 18.75,
  totalSupply: 600_000_000,
  circulatingSupply: 480_000_000,
  maxSupply: null,
  devWallets: [
    {
      wallet: 'DevWallet1111111111111111111111111111111111',
      holdAmount: null,
      percentOfSupply: 1.25,
      pnlUsd: null,
      tag: null,
    },
  ],
  devPctSupply: 1.25,
  poolAddress: 'Pool111111111111111111111111111111111111111',
  source: 'market-data-http',
};

const BODY = [
  '{{chainDisplay}} ${{symbol}} | {{name}} — {{chain}}',
  '`{{address}}`',
  '',
  '💰 {{priceUsd}} ({{priceChange24h}}) • MC {{marketCapUsd}} • Liq {{liquidityUsd}}',
  '👥 Holders {{holders}} • {{devLine}}',
  '',
  '🔗 {{scanLinks}}',
  '{{tradeHint}}',
].join('\n');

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

const responseOf = async (run: () => Promise<unknown>): Promise<unknown> => {
  try {
    await run();
  } catch (error) {
    return (error as { getResponse: () => unknown }).getResponse();
  }
  throw new Error('expected the call to throw');
};

const resolvedPipeline = (): PreviewScanPipeline & {
  resolveDetailed: jest.Mock;
} => ({
  resolveDetailed: jest.fn(
    async (address: string): Promise<ResolveOutcome> => ({
      status: 'resolved',
      token: { ...TOKEN, address },
    }),
  ),
});

const setup = async (
  pipeline?: PreviewScanPipeline,
): Promise<{
  useCase: PreviewTemplateUseCase;
  templates: InMemoryMessageTemplateRepository;
  pipeline: PreviewScanPipeline;
}> => {
  const templates = new InMemoryMessageTemplateRepository();
  const mapRepo = new InMemoryDisplayMapRepository();
  await mapRepo.save(
    DisplayMap.create({
      placeholderKey: 'chain',
      matchValue: 'solana',
      display: '🟣',
    }),
  );
  const displays = new DisplayResolverService(mapRepo);
  await displays.refresh();
  const renderer = new TemplateRendererService(displays);
  const pipe = pipeline ?? resolvedPipeline();
  return {
    useCase: new PreviewTemplateUseCase(pipe, templates, renderer, displays),
    templates,
    pipeline: pipe,
  };
};

const isResult = (output: unknown): output is PreviewTemplateResult =>
  typeof output === 'object' && output !== null && 'parseMode' in output;

describe('PreviewTemplateUseCase (todo 7 dry-run preview)', () => {
  it('previews by templateId with the Solana fixture (MarkdownV2, $SYM)', async () => {
    const { useCase, templates } = await setup();
    const saved = await templates.save(
      MessageTemplate.create({
        command: 'ca',
        name: 'full-dexter-v1',
        bodyMarkdown: BODY,
      }),
    );
    const output = await useCase.execute({
      templateId: saved.id,
      address: SOL_ADDRESS,
    });
    expect(isResult(output)).toBe(true);
    if (!isResult(output)) {
      throw new Error('expected a rendered result');
    }
    expect(output.parseMode).toBe('MarkdownV2');
    expect(output.text).toContain('🟣');
    expect(output.text).toContain('$SOL');
    expect(output.text).toContain(SOL_ADDRESS);
    expect(output.truncated).toBe(false);
    expect(output.unknown).toEqual([]);
    expect(output.placeholdersUsed).toEqual(
      expect.arrayContaining(['symbol', 'chainDisplay', 'devLine']),
    );
  });

  it('previews by draft without persisting anything', async () => {
    const { useCase, templates } = await setup();
    const output = await useCase.execute({
      draft: { command: 'ca', bodyMarkdown: BODY },
      address: SOL_ADDRESS,
    });
    expect(isResult(output)).toBe(true);
    if (!isResult(output)) {
      throw new Error('expected a rendered result');
    }
    expect(output.text).toContain('$SOL');
    expect(await templates.findAll()).toHaveLength(0);
  });

  it('preview never flips isActive and never mutates the stored template', async () => {
    const { useCase, templates } = await setup();
    const saved = await templates.save(
      MessageTemplate.create({
        command: 'ca',
        name: 'full-dexter-v1',
        bodyMarkdown: BODY,
      }),
    );
    const before = await templates.findById(saved.id);
    await useCase.execute({ templateId: saved.id, address: SOL_ADDRESS });
    const after = await templates.findById(saved.id);
    expect(after?.isActive).toBe(false);
    expect(after?.version).toBe(before?.version);
    expect(after?.bodyMarkdown).toBe(BODY);
    expect(await templates.findAll()).toHaveLength(1);
  });

  it('templateId + draft together → 400 XOR; neither → 400', async () => {
    const { useCase, templates } = await setup();
    const saved = await templates.save(
      MessageTemplate.create({
        command: 'ca',
        name: 'full-dexter-v1',
        bodyMarkdown: BODY,
      }),
    );
    expect(
      await statusOf(() =>
        useCase.execute({
          templateId: saved.id,
          draft: { command: 'ca', bodyMarkdown: BODY },
          address: SOL_ADDRESS,
        }),
      ),
    ).toBe(400);
    expect(
      await statusOf(() => useCase.execute({ address: SOL_ADDRESS })),
    ).toBe(400);
  });

  it('unknown templateId → 404', async () => {
    const { useCase } = await setup();
    expect(
      await statusOf(() =>
        useCase.execute({ templateId: 'missing-id', address: SOL_ADDRESS }),
      ),
    ).toBe(404);
  });

  it('draft with {{xxx}} → 400 + valid list', async () => {
    const { useCase } = await setup();
    expect(
      await statusOf(() =>
        useCase.execute({
          draft: { command: 'ca', bodyMarkdown: 'Precio: {{xxx}}' },
          address: SOL_ADDRESS,
        }),
      ),
    ).toBe(400);
    const body = (await responseOf(() =>
      useCase.execute({
        draft: { command: 'ca', bodyMarkdown: 'Precio: {{xxx}}' },
        address: SOL_ADDRESS,
      }),
    )) as { error: string; valid: string[] };
    expect(body.error).toContain('{{xxx}}');
    expect(body.valid).toContain('symbol');
    expect(body.valid).toContain('chainDisplay');
    expect(body.valid).not.toContain('xxx');
  });

  it("timeframe '9m' on c → 400; '1h' renders; timeframe on ca → 400", async () => {
    const { useCase } = await setup();
    const chartBody = '📈 Chart ({{timeframe}}): {{dexscreenerUrl}}';
    expect(
      await statusOf(() =>
        useCase.execute({
          draft: { command: 'c', bodyMarkdown: chartBody },
          address: SOL_ADDRESS,
          timeframe: '9m',
        }),
      ),
    ).toBe(400);
    const bad = (await responseOf(() =>
      useCase.execute({
        draft: { command: 'c', bodyMarkdown: chartBody },
        address: SOL_ADDRESS,
        timeframe: '9m',
      }),
    )) as { error: string; valid: string[] };
    expect(bad.valid).toContain('1h');
    const ok = await useCase.execute({
      draft: { command: 'c', bodyMarkdown: chartBody },
      address: SOL_ADDRESS,
      timeframe: '1h',
    });
    expect(isResult(ok)).toBe(true);
    if (isResult(ok)) {
      expect(ok.text).toContain('1h');
      expect(ok.placeholdersUsed).toContain('timeframe');
    }
    expect(
      await statusOf(() =>
        useCase.execute({
          draft: { command: 'ca', bodyMarkdown: BODY },
          address: SOL_ADDRESS,
          timeframe: '1h',
        }),
      ),
    ).toBe(400);
  });

  it('garbage address propagates the invalid shape (no throw)', async () => {
    const { useCase } = await setup({
      resolveDetailed: jest.fn(
        async (address: string): Promise<ResolveOutcome> => ({
          status: 'invalid',
          address,
          reason:
            'unrecognized address format (expected 0x + 40 hex for EVM or base58 32-44 chars for Solana)',
        }),
      ),
    });
    const output = await useCase.execute({
      draft: { command: 'ca', bodyMarkdown: BODY },
      address: 'not-an-address',
    });
    expect(output).toEqual({
      error: expect.stringContaining('Invalid address'),
      address: 'not-an-address',
    });
  });

  it('zero-candidate ambiguous propagates the ambiguous shape with candidates', async () => {
    const { useCase } = await setup({
      resolveDetailed: jest.fn(
        async (address: string): Promise<ResolveOutcome> => ({
          status: 'ambiguous',
          address,
          candidates: ['ethereum', 'base'],
        }),
      ),
    });
    const output = await useCase.execute({
      draft: { command: 'ca', bodyMarkdown: BODY },
      address: '0x1234567890123456789012345678901234567890',
    });
    expect(output).toEqual({
      error: expect.stringContaining('Ambiguous'),
      address: '0x1234567890123456789012345678901234567890',
      candidates: ['ethereum', 'base'],
    });
  });

  it('failing lookup propagates the not-found shape', async () => {
    const { useCase } = await setup({
      resolveDetailed: jest.fn(
        async (address: string): Promise<ResolveOutcome> => ({
          status: 'not-found',
          address,
        }),
      ),
    });
    const output = await useCase.execute({
      draft: { command: 'ca', bodyMarkdown: BODY },
      address: SOL_ADDRESS,
    });
    expect(output).toEqual({ error: 'Token not found', address: SOL_ADDRESS });
  });

  it('pending lookup propagates the pinned pending shape (1:1 with GET /dexter/token)', async () => {
    const { useCase } = await setup({
      resolveDetailed: jest.fn(
        async (address: string): Promise<ResolveOutcome> => ({
          status: 'pending',
          address,
        }),
      ),
    });
    const output = await useCase.execute({
      draft: { command: 'ca', bodyMarkdown: BODY },
      address: SOL_ADDRESS,
    });
    expect(output).toEqual({
      error: 'Token pending — retry shortly',
      address: SOL_ADDRESS,
      pending: true,
    });
  });

  it('stale resolution carries the bit on the preview token (honesty rides the bit)', async () => {
    const staleToken: ResolvedToken = {
      ...TOKEN,
      stale: true,
      staleAsOf: '2026-10-06T12:00:00.000Z',
      staleAgeMs: 3_600_000,
    };
    const { useCase } = await setup({
      resolveDetailed: jest.fn(
        async (address: string): Promise<ResolveOutcome> => ({
          status: 'resolved',
          token: { ...staleToken, address },
        }),
      ),
    });
    const output = await useCase.execute({
      draft: { command: 'ca', bodyMarkdown: BODY },
      address: SOL_ADDRESS,
    });
    expect(isResult(output)).toBe(true);
    if (!isResult(output)) {
      throw new Error('expected a rendered result');
    }
    expect(output.token.stale).toBe(true);
    expect(output.token.staleAsOf).toBe('2026-10-06T12:00:00.000Z');
    expect(output.token.staleAgeMs).toBe(3_600_000);
  });

  it('token snapshot renders identical text to the address path (pipeline skipped)', async () => {
    const { useCase, pipeline } = await setup();
    const spy = (pipeline as { resolveDetailed: jest.Mock }).resolveDetailed;
    const viaAddress = await useCase.execute({
      draft: { command: 'ca', bodyMarkdown: BODY },
      address: SOL_ADDRESS,
    });
    expect(isResult(viaAddress)).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockClear();
    const viaToken = await useCase.execute({
      draft: { command: 'ca', bodyMarkdown: BODY },
      token: TOKEN,
    });
    expect(isResult(viaToken)).toBe(true);
    if (!isResult(viaAddress) || !isResult(viaToken)) {
      throw new Error('expected rendered results');
    }
    expect(viaToken.text).toBe(viaAddress.text);
    expect(viaToken.placeholdersUsed).toEqual(viaAddress.placeholdersUsed);
    expect(viaToken.token).toEqual(TOKEN);
    expect(spy).not.toHaveBeenCalled();
  });

  it('address + token together → 400 strict XOR; neither → 400', async () => {
    const { useCase, pipeline } = await setup();
    const spy = (pipeline as { resolveDetailed: jest.Mock }).resolveDetailed;
    expect(
      await statusOf(() =>
        useCase.execute({
          draft: { command: 'ca', bodyMarkdown: BODY },
          address: SOL_ADDRESS,
          token: TOKEN,
        }),
      ),
    ).toBe(400);
    expect(spy).not.toHaveBeenCalled();
    const neither = (await responseOf(() =>
      useCase.execute({ draft: { command: 'ca', bodyMarkdown: BODY } }),
    )) as { error: string };
    expect(neither.error).toContain('address must be a non-empty string');
  });

  it('non-object token → 400; token missing symbol → 400', async () => {
    const { useCase } = await setup();
    expect(
      await statusOf(() =>
        useCase.execute({
          draft: { command: 'ca', bodyMarkdown: BODY },
          token: 'not-a-token' as unknown as ResolvedToken,
        }),
      ),
    ).toBe(400);
    const { symbol: _dropped, ...partial } = TOKEN;
    expect(
      await statusOf(() =>
        useCase.execute({
          draft: { command: 'ca', bodyMarkdown: BODY },
          token: partial as ResolvedToken,
        }),
      ),
    ).toBe(400);
  });

  it('success carries token; unresolved shapes carry no token field', async () => {
    const { useCase } = await setup();
    const ok = await useCase.execute({
      draft: { command: 'ca', bodyMarkdown: BODY },
      address: SOL_ADDRESS,
    });
    expect(isResult(ok)).toBe(true);
    if (!isResult(ok)) {
      throw new Error('expected a rendered result');
    }
    expect(ok.token).toEqual(
      expect.objectContaining({ address: SOL_ADDRESS, symbol: 'SOL' }),
    );
    const failing = await setup({
      resolveDetailed: jest.fn(
        async (address: string): Promise<ResolveOutcome> => ({
          status: 'not-found',
          address,
        }),
      ),
    });
    const output = await failing.useCase.execute({
      draft: { command: 'ca', bodyMarkdown: BODY },
      address: SOL_ADDRESS,
    });
    expect(output).toEqual({ error: 'Token not found', address: SOL_ADDRESS });
    expect('token' in (output as unknown as Record<string, unknown>)).toBe(
      false,
    );
  });

  it('preview files never reference the bot sender (zero-send construction guard)', () => {
    for (const relative of [
      'preview-template.use-case.ts',
      '../api/http/template-preview.controller.ts',
      '../../placeholders/api/http/placeholders.controller.ts',
    ]) {
      const source = readFileSync(join(__dirname, relative), 'utf8');
      expect(source).not.toMatch(/TelegramBotClient/);
      expect(source).not.toMatch(/sendMessage/);
    }
  });

  it('persists latest snapshot on resolved address BEFORE returning, skips token path and unresolved outcomes, and degrades best-effort on DB errors', async () => {
    const events: string[] = [];
    const saveLatest = jest.fn(async () => {
      events.push('saveLatest');
      return {
        id: 'latest',
        address: SOL_ADDRESS,
        chain: 'solana',
        symbol: 'SOL',
        timeframe: '5m',
        token: TOKEN,
        updatedAt: new Date(),
      };
    });
    const templates = new InMemoryMessageTemplateRepository();
    const mapRepo = new InMemoryDisplayMapRepository();
    const displays = new DisplayResolverService(mapRepo);
    await displays.refresh();
    const renderer = new TemplateRendererService(displays);
    const snapshotRepo = {
      findLatest: jest.fn(async () => null),
      saveLatest,
    };

    const useCase = new PreviewTemplateUseCase(
      resolvedPipeline(),
      templates,
      renderer,
      displays,
      snapshotRepo,
    );

    const ok = await useCase.execute({
      draft: { command: 'c', bodyMarkdown: '{{symbol}} {{timeframe}}' },
      address: SOL_ADDRESS,
      timeframe: '5m',
    });
    events.push('returned');
    expect(isResult(ok)).toBe(true);
    expect(events).toEqual(['saveLatest', 'returned']);
    expect(saveLatest).toHaveBeenCalledTimes(1);
    expect(saveLatest).toHaveBeenCalledWith({
      address: SOL_ADDRESS,
      timeframe: '5m',
      token: expect.objectContaining({ address: SOL_ADDRESS, symbol: 'SOL' }),
    });

    // Frozen-token keystroke path must NOT overwrite persisted snapshot.
    await useCase.execute({
      draft: { command: 'ca', bodyMarkdown: '{{symbol}}' },
      token: TOKEN,
    });
    expect(saveLatest).toHaveBeenCalledTimes(1);

    // Unresolved outcomes must NOT overwrite persisted snapshot.
    for (const status of [
      'not-found',
      'ambiguous',
      'invalid',
      'pending',
    ] as const) {
      const outcome: ResolveOutcome =
        status === 'ambiguous'
          ? { status, address: SOL_ADDRESS, candidates: ['solana:x'] }
          : status === 'invalid'
            ? { status, address: SOL_ADDRESS, reason: 'bad' }
            : { status, address: SOL_ADDRESS };
      const failingPipe: PreviewScanPipeline = {
        resolveDetailed: jest.fn(async () => outcome),
      };
      const uc = new PreviewTemplateUseCase(
        failingPipe,
        templates,
        renderer,
        displays,
        snapshotRepo,
      );
      await uc.execute({
        draft: { command: 'ca', bodyMarkdown: '{{symbol}}' },
        address: SOL_ADDRESS,
      });
    }
    expect(saveLatest).toHaveBeenCalledTimes(1);

    // Transient DB failure must NOT break dry-run preview response.
    const rejectingRepo = {
      findLatest: jest.fn(async () => null),
      saveLatest: jest.fn(async () => {
        throw new Error('relation dexter_preview_snapshots does not exist');
      }),
    };
    const resilientUc = new PreviewTemplateUseCase(
      resolvedPipeline(),
      templates,
      renderer,
      displays,
      rejectingRepo,
    );
    const resilientResult = await resilientUc.execute({
      draft: { command: 'ca', bodyMarkdown: '{{symbol}}' },
      address: SOL_ADDRESS,
    });
    expect(isResult(resilientResult)).toBe(true);
    expect(rejectingRepo.saveLatest).toHaveBeenCalledTimes(1);
  });
});
