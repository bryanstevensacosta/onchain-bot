import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  Optional,
  Param,
} from '@nestjs/common';
import {
  TEMPLATE_COMMANDS,
  placeholdersFor,
} from '@/placeholders/domain/placeholder-registry';
import type { TemplateCommand } from '@/placeholders/domain/placeholder-registry';
import {
  TemplateRendererService,
  type TemplateValues,
} from '@/placeholders/application/template-renderer.service';
import { PreviewSnapshotRepository } from '@/templates/domain/ports/preview-snapshot.repository';

export interface PlaceholderDescriptor {
  readonly key: string;
  readonly type: string;
  readonly nullable: boolean;
  readonly example: string;
  readonly description?: string;
}

export interface PlaceholderPreviewEntry extends PlaceholderDescriptor {
  readonly previewValue: string | null;
  readonly displayMapKeys: readonly string[];
}

export interface PreviewSnapshotSummary {
  readonly address: string;
  readonly chain: string;
  readonly symbol: string;
  readonly name: string | null;
  readonly launchpadId: string | null;
  readonly timeframe: string | null;
  readonly updatedAt: string;
}

export interface PlaceholdersPreviewView {
  readonly command: TemplateCommand;
  readonly snapshot: PreviewSnapshotSummary | null;
  readonly placeholders: readonly PlaceholderPreviewEntry[];
}

/**
 * Exact dependency map between active `DisplayResolver` dimensions
 * (`chain`, `launchpad`, `launchpadName`) and the 12 template placeholders
 * whose output depends on them.
 */
export const PLACEHOLDER_DISPLAY_MAP_KEYS: Readonly<
  Record<string, readonly string[]>
> = {
  chainDisplay: ['chain'],
  headerIcon: ['launchpad', 'launchpadName', 'chain'],
  launchpadIcon: ['launchpad'],
  launchpadIconLink: ['launchpad', 'launchpadName'],
  launchpadText: ['launchpadName'],
  launchpadTextLink: ['launchpadName'],
  curveRow: ['launchpadName'],
  venue: ['launchpadName'],
  venueTech: ['launchpadName'],
  venueLine: ['launchpadName'],
  venueSuffix: ['launchpadName'],
  venueSuffixShort: ['launchpadName'],
};

/**
 * Static catalog metadata per placeholder key. Pure documentation —
 * the closed vocabulary itself stays in `PLACEHOLDERS_BY_COMMAND`
 * (registry); this table only describes each key for the preview
 * playground. `type` is informational (`money`/`percent` render via
 * the shared formatters with `N/A` on null; `derived` keys are
 * renderer-computed; `url` keys travel raw).
 */
const PLACEHOLDER_META: Record<string, Omit<PlaceholderDescriptor, 'key'>> = {
  symbol: { type: 'string', nullable: false, example: 'SOL' },
  name: { type: 'string', nullable: false, example: 'Solana' },
  chain: { type: 'string', nullable: false, example: 'solana' },
  address: {
    type: 'string',
    nullable: false,
    example: 'So11111111111111111111111111111111111111112',
  },
  priceUsd: { type: 'money', nullable: true, example: '164.32' },
  priceChange24h: { type: 'percent', nullable: true, example: '2.5%' },
  marketCapUsd: { type: 'money', nullable: true, example: '80B' },
  fdvUsd: { type: 'money', nullable: true, example: '95B' },
  liquidityUsd: { type: 'money', nullable: true, example: '12M' },
  lockedLiquidityPercent: {
    type: 'percent',
    nullable: true,
    example: '80%',
  },
  burnedPercent: { type: 'percent', nullable: true, example: '5%' },
  volume24hUsd: { type: 'money', nullable: true, example: '2.5B' },
  holders: { type: 'number', nullable: true, example: '1200000' },
  top10HolderPercent: {
    type: 'percent',
    nullable: true,
    example: '12.5%',
  },
  top20HolderPercent: {
    type: 'percent',
    nullable: true,
    example: '18.8%',
  },
  totalSupply: { type: 'number', nullable: true, example: '600000000' },
  circulatingSupply: {
    type: 'number',
    nullable: true,
    example: '480000000',
  },
  maxSupply: { type: 'number', nullable: true, example: 'N/A' },
  devPctSupply: { type: 'percent', nullable: true, example: '1.3%' },
  devWallets: {
    type: 'array',
    nullable: true,
    example: 'DevW…1111, DevW…2222',
  },
  poolAddress: {
    type: 'string',
    nullable: true,
    example: 'Pool111111111111111111111111111111111111111',
  },
  source: { type: 'string', nullable: false, example: 'market-data-http' },
  chainDisplay: { type: 'derived', nullable: true, example: '🟣' },
  scanLinks: {
    type: 'derived',
    nullable: true,
    example: '[DexScreener](…) | [GeckoTerminal](…)',
  },
  dexscreenerUrl: {
    type: 'url',
    nullable: true,
    example: 'https://dexscreener.com/solana/…',
  },
  geckoterminalUrl: {
    type: 'url',
    nullable: true,
    example: 'https://www.geckoterminal.com/solana/pools/…',
  },
  tradeHint: {
    type: 'derived',
    nullable: false,
    example: '🤖 Use /c <address> <timeframe> for chart',
  },
  devLine: {
    type: 'derived',
    nullable: false,
    example: 'Dev 1.25% (DevW…1111)',
  },
  launchpadText: {
    type: 'derived',
    nullable: true,
    example: 'Pump.fun',
  },
  launchpadTextLink: {
    type: 'derived',
    nullable: true,
    example: '[Pump.fun](https://pump.fun/coin/…)',
  },
  launchpadIcon: { type: 'derived', nullable: true, example: '💊' },
  launchpadIconLink: {
    type: 'derived',
    nullable: true,
    example: '[💊](https://pump.fun/coin/…)',
  },
  chainName: { type: 'derived', nullable: false, example: 'Solana' },
  venue: { type: 'derived', nullable: true, example: 'LaunchLab' },
  venueTech: { type: 'derived', nullable: true, example: 'Raydium' },
  venueLine: {
    type: 'derived',
    nullable: true,
    example: 'LaunchLab via Raydium',
  },
  venueSuffix: {
    type: 'derived',
    nullable: true,
    example: ' @ Flap via Pancakeswap V2',
    description:
      'Same resolution as venueLine, composed as a suffix (" @ X"); empty when no venue. Never leaves a bare ` @ ` behind.',
  },
  venueSuffixShort: { type: 'derived', nullable: true, example: ' @ Pump' },
  fdvAth: { type: 'derived', nullable: true, example: '5.6K' },
  fdvAthAgo: { type: 'derived', nullable: true, example: '9d' },
  alternatives: {
    type: 'derived',
    nullable: true,
    example: 'Also on: bsc, eth',
  },
  liquidityRatio: {
    type: 'derived',
    nullable: true,
    example: 'x3',
    description:
      'FDV÷liquidity multiplier (round); brackets are author-composed. Empty below 1× or unknown.',
  },
  age: {
    type: 'derived',
    nullable: true,
    example: '3d',
    description:
      'Best-pair age (best-liquidity PAIR creation time; proxy — never token deploy age). Empty when unknown.',
  },
  honeypotLine: {
    type: 'derived',
    nullable: true,
    example: 'SIM: OK ⋅ T: 3/5',
    description:
      '🍯 tax/simulation row: value lowers a NEW line (\\n🍯 …); empty when silenced (clean 0/0 or nothing measured).',
  },
  headerIcon: {
    type: 'derived',
    nullable: true,
    example: '🟡',
    description:
      'Launchpad icon-link when a launchpad resolves, else the chain display emoji (empty when neither exists).',
  },
  newTokenIcon: {
    type: 'derived',
    nullable: true,
    example: '🆕',
    description:
      'Title status emoji for best-pair age under 15 minutes; compose before headerIcon ({{newTokenIcon}}{{headerIcon}} → 🆕💊). Empty at/after 15m and when the age is unknown or in the future.',
  },
  curveRow: {
    type: 'derived',
    nullable: true,
    example: '\\n⏳ 45% @ Pump',
    description:
      'Launchpad-layout bonding row lowered as a NEW line: ⏳ + optional progress% + the launchpad display name. The name falls back to bondingCurve.launchpadId when the snapshot launchpad is null (so the launchpadName override still applies). Empty off curve.',
  },
  quoteSuffix: {
    type: 'derived',
    nullable: true,
    example: '/Bitcoin',
    description:
      'Curve quote-symbol suffix for the headline ($SYMBOL/Bitcoin). Empty off curve or without a quote symbol.',
  },
  fdvChangeBracket: {
    type: 'derived',
    nullable: true,
    example: '\\[9.6K/353%\\] ',
    description:
      'Headline [FDV/24h change] bracket with its OWN trailing space. The key owns the MarkdownV2 bracket escaping (\\[…\\]) — a body must NOT add literal brackets. Empty when both values are unknown or on curve (the launchpad layout drops it).',
  },
  usdRow: {
    type: 'derived',
    nullable: true,
    example: '\\n💰 USD: `0.00007707`',
    description:
      '💰 USD line lowered as a NEW line with the price in a MarkdownV2 code span (raw value inside — never compose the span in the body); empty on curve (the launchpad layout has no USD row).',
  },
  liqRow: {
    type: 'derived',
    nullable: true,
    example: '\\n💦 Liq: `394` ⚠️🔒',
    description:
      '💦 Liq line lowered as a NEW line: one-side liquidity in a MarkdownV2 code span (raw value inside) plus the badges outside it; empty on curve (the launchpad layout has no Liq row).',
  },
  market5mRow: {
    type: 'derived',
    nullable: true,
    example: '\\n📈 5M: `159` ⋅ `1.7%` 🅑 `3` Ⓢ `5`',
    description:
      'Rick-style 5-minute row (mirror of market1hRow) lowered as a NEW line: 📈/📉 direction, 5m volume, 5m change, buys (🅑) and sells (Ⓢ), every number in its own code span. Empty unless all four 5m values are known.',
  },
  marketRow: {
    type: 'derived',
    nullable: true,
    example: '\\n📈 5M: `159` ⋅ `1.7%` 🅑 `3` Ⓢ `5`',
    description:
      'Layout switch for the window row, lowered as a NEW line: the market5mRow row on a bonding curve, the market1hRow row off curve. Empty when the selected window is unknown.',
  },
  liquidityUsdSide: {
    type: 'derived',
    nullable: true,
    example: '394',
    description:
      'Display-only one-side liquidity (liquidityUsd ÷ 2); N/A when unknown. liquidityUsd keeps meaning total.',
  },
  liquidityFlags: {
    type: 'derived',
    nullable: true,
    example: ' ⚠️🔒',
    description:
      'Liq badges (raw emoji, one leading space when non-empty): ⚠️ low one-side liquidity heuristic + 🔒 locked/burned LP ≥ 50%.',
  },
  honeypotBlock: {
    type: 'derived',
    nullable: true,
    example: '\\n\\n🍯 SIM: OK ⋅ T: 3/5',
    description:
      'Same 🍯 core as honeypotLine, lowered after a BLANK line; empty when silenced.',
  },
  ageSuffix: {
    type: 'derived',
    nullable: true,
    example: ' ⋅ Age: `7d`',
    description:
      'Suffix carrying the pair age; empty when the age is unknown, so no dangling separator is left.',
  },
  nameLink: {
    type: 'derived',
    nullable: true,
    example: '[Koda](https://t.me/DexterBot?start=…)',
    description:
      'Plain name link using botStartUrl; falls back to the plain name without a URL. Reuses the name default (N/A) and unverified suffix. Compose bold as [*{{name}}*]({{botStartUrl}}).',
  },
  market1hRow: {
    type: 'derived',
    nullable: true,
    example: '📈 1H: `159` ⋅ `1.7%` 🅑 `3` Ⓢ `5`',
    description:
      'Rick-style 1-hour row: 📈/📉 direction, 1h volume, 1h change, buys (🅑) and sells (Ⓢ). Every number rides its own MarkdownV2 code span (monospace). Empty unless all four 1h values are known.',
  },
  holderTopRow: {
    type: 'derived',
    nullable: true,
    example: '\\n\\n👥 TH: `4.3`⋅`3.3`⋅`2.8`⋅`2.3`⋅`1.8` [`20%`]',
    description:
      'Holders top-5 row lowered after a BLANK line: per-holder % at 1 decimal (trailing zero kept) each in its own code span, joined by ⋅, then the top-10 total in brackets (also monospaced). Empty on any gap/malformed input (never N/A, never a partial row).',
  },
  staleBadge: {
    type: 'derived',
    nullable: true,
    example: ' 🕰️ stale 40m',
    description:
      'Staleness indicator (plan dexter-rick-compact-card §10.20.7 T4): empty on a fresh serve, otherwise the replayed row age as a compact badge that owns its leading space. Ages at render time from staleAsOf; never claims an age when none is recoverable (renders the bare badge).',
  },
  timeframe: { type: 'string', nullable: true, example: '5m' },
  botStartUrl: {
    type: 'url',
    nullable: true,
    example: 'https://t.me/DexterBot?start=So1111…',
    description:
      'Raw bot deep-link URL — compose links in bodies as [{{name}}]({{botStartUrl}}) or [o]({{botStartUrl}}).',
  },
};

export interface PlaceholdersView {
  readonly command: TemplateCommand;
  readonly placeholders: PlaceholderDescriptor[];
}

/**
 * Placeholder catalog (`GET /api/dexter/placeholders/:command`).
 *
 * Metadata-only read of the closed registry vocabulary: 62 keys for
 * `ca|x|z|bare`, 63 for `c|cc` (`timeframe` ONLY there). No
 * persistence, no pipeline, no sends. Unknown command → 404.
 *
 * v1 sin auth como /dexter/token — same unauthenticated regime as the
 * existing `/dexter/*` lookup surface; auth arrives in a later phase.
 */
@Controller('api/dexter/placeholders')
export class PlaceholdersController {
  public constructor(
    @Optional()
    @Inject(TemplateRendererService)
    private readonly renderer?: TemplateRendererService,
    @Optional()
    @Inject(PreviewSnapshotRepository)
    private readonly previewSnapshots?: PreviewSnapshotRepository,
  ) {}

  @Get(':command/preview')
  public async preview(
    @Param('command') command: string,
  ): Promise<PlaceholdersPreviewView> {
    if (!(TEMPLATE_COMMANDS as readonly string[]).includes(command)) {
      throw new NotFoundException({
        error: `Unknown template command: ${command}`,
        valid: [...TEMPLATE_COMMANDS],
      });
    }
    const typed = command as TemplateCommand;
    const record = (await this.previewSnapshots?.findLatest()) ?? null;
    const snapshot: PreviewSnapshotSummary | null =
      record !== null
        ? {
            address: record.address,
            chain: record.chain,
            symbol: record.symbol,
            name: typeof record.token.name === 'string' ? record.token.name : null,
            launchpadId:
              typeof record.token.launchpad?.id === 'string'
                ? record.token.launchpad.id
                : null,
            timeframe: record.timeframe,
            updatedAt: record.updatedAt.toISOString(),
          }
        : null;
    const values: TemplateValues | null =
      record !== null
        ? {
            ...record.token,
            ...(record.timeframe !== null ? { timeframe: record.timeframe } : {}),
          }
        : null;

    return {
      command: typed,
      snapshot,
      placeholders: placeholdersFor(typed).map((key) => {
        const meta = PLACEHOLDER_META[key] ?? {
          type: 'string',
          nullable: true,
          example: '',
        };
        let previewValue: string | null = null;
        if (values !== null && this.renderer) {
          try {
            previewValue = this.renderer.resolvePlaceholderValue(
              key,
              values,
              typed,
            );
          } catch {
            previewValue = '';
          }
        }
        return {
          key,
          ...meta,
          previewValue,
          displayMapKeys: PLACEHOLDER_DISPLAY_MAP_KEYS[key] ?? [],
        };
      }),
    };
  }

  @Get(':command')
  public list(@Param('command') command: string): PlaceholdersView {
    if (!(TEMPLATE_COMMANDS as readonly string[]).includes(command)) {
      throw new NotFoundException({
        error: `Unknown template command: ${command}`,
        valid: [...TEMPLATE_COMMANDS],
      });
    }
    const typed = command as TemplateCommand;
    return {
      command: typed,
      placeholders: placeholdersFor(typed).map((key) => ({
        key,
        ...(PLACEHOLDER_META[key] ?? {
          type: 'string',
          nullable: true,
          example: '',
        }),
      })),
    };
  }
}
