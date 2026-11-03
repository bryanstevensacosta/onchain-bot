import type { ResolvedToken } from '@/scan/domain/ports/scan-pipeline.port';
import { TemplateRendererService } from '@/placeholders/application/template-renderer.service';
import {
  TEMPLATE_COMMANDS,
  placeholdersFor,
} from '@/placeholders/domain/placeholder-registry';

/**
 * `staleBadge` — staleness indicator (plan dexter-rick-compact-card
 * §10.20.7 T4, owner-approved cheap option).
 *
 * Acceptance (§10.20.7): "un replay de 40 min se ve distinto de un
 * serve fresco". The plumbing (`stale`/`staleAsOf`/`staleAgeMs`) was
 * already on `ResolvedToken` (scan-pipeline port, todo 19b1); this
 * lane adds the missing RENDER only.
 */
const NOW = Date.parse('2026-11-02T12:39:00.000Z');

function token(overrides: Partial<ResolvedToken> = {}): ResolvedToken {
  return {
    address: '4knP…pump',
    chain: 'solana',
    symbol: 'DOGEOWEEN',
    name: 'Dogeoween',
    marketCapUsd: null,
    fdvUsd: 3116.459,
    priceUsd: null,
    priceChange24h: null,
    liquidityUsd: null,
    lockedLiquidityPercent: null,
    burnedPercent: null,
    volume24hUsd: null,
    holders: null,
    top10HolderPercent: null,
    top20HolderPercent: null,
    totalSupply: null,
    circulatingSupply: null,
    maxSupply: null,
    devWallets: null,
    devPctSupply: null,
    poolAddress: null,
    source: 'market-data-http',
    ...overrides,
  };
}

const render = (body: string, values: ResolvedToken): string =>
  new TemplateRendererService().render(body, values, 'ca').text;

describe('TemplateRendererService staleBadge (§10.20.7 T4)', () => {
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('whitelists staleBadge on every command', () => {
    for (const command of TEMPLATE_COMMANDS) {
      expect(placeholdersFor(command)).toContain('staleBadge');
    }
  });

  it('is SILENT on a fresh serve (bit false or absent) — body byte-identical', () => {
    expect(render('X{{staleBadge}}Y', token({ stale: false }))).toBe('XY');
    expect(render('X{{staleBadge}}Y', token())).toBe('XY');
  });

  it('renders the compact age of the replayed row (40m replay ≠ fresh)', () => {
    expect(
      render(
        'X{{staleBadge}}Y',
        token({
          stale: true,
          staleAsOf: '2026-11-02T11:59:00.000Z',
          staleAgeMs: 2_400_000,
        }),
      ),
    ).toBe('X 🕰️ stale 40mY');
  });

  it('ages at RENDER time from staleAsOf (render clock by design)', () => {
    const older = Date.parse('2026-11-02T09:39:00.000Z'); // 3h before NOW
    jest.spyOn(Date, 'now').mockReturnValue(older + 3 * 60 * 60 * 1000);
    expect(
      render(
        '{{staleBadge}}',
        token({
          stale: true,
          // Serve-time age said 40m; the row clock now says 3h.
          staleAgeMs: 2_400_000,
          staleAsOf: '2026-11-02T09:39:00.000Z',
        }),
      ),
    ).toBe(' 🕰️ stale 3h');
  });

  it('falls back to staleAgeMs when staleAsOf is unparseable (never a bare silence)', () => {
    expect(
      render(
        '{{staleBadge}}',
        token({
          stale: true,
          staleAsOf: 'not-a-date',
          staleAgeMs: 90 * 60 * 1000,
        }),
      ),
    ).toBe(' 🕰️ stale 1h');
  });

  it('still badges the bit alone when no age is recoverable (never invents one)', () => {
    expect(
      render(
        '{{staleBadge}}',
        token({ stale: true, staleAsOf: null, staleAgeMs: null }),
      ),
    ).toBe(' 🕰️ stale');
  });

  it('ignores a negative/NaN age (clamps, never a future timestamp)', () => {
    expect(
      render(
        '{{staleBadge}}',
        token({ stale: true, staleAsOf: null, staleAgeMs: -5_000 }),
      ),
    ).toBe(' 🕰️ stale 0m');
    expect(
      render(
        '{{staleBadge}}',
        token({ stale: true, staleAsOf: null, staleAgeMs: Number.NaN }),
      ),
    ).toBe(' 🕰️ stale');
  });

  it('composes with the compact body without extra separators (owns its leading space)', () => {
    const body =
      '*FDV:* ${{fdvUsd}}{{staleBadge}}';
    expect(
      render(
        body,
        token({
          stale: true,
          staleAsOf: '2026-11-02T11:59:00.000Z',
          staleAgeMs: 2_400_000,
        }),
      ),
    ).toBe('*FDV:* $3\\.1K 🕰️ stale 40m');
  });

  it('never leaks a MarkdownV2 special (no escaping needed, none applied)', () => {
    const out = render('{{staleBadge}}', token({
      stale: true,
      staleAsOf: '2026-11-02T11:59:00.000Z',
    }));
    expect(out).not.toMatch(/[\\_*[\]()~`>#+\-=|{}.!]/);
  });

  it('does not disturb the existing age keys (clock separation intact)', () => {
    // The two clocks pinned in `template-renderer-fdv-ath.spec.ts` stay
    // separate: a 39m-old pair with a 9d-old ATH keeps rendering `9d`
    // while the staleness badge describes the ROW, not the token.
    const values = token({
      stale: true,
      staleAsOf: '2026-11-02T12:00:00.000Z',
      staleAgeMs: 2_340_000,
      fdvAthUsd: 33560.5886,
      fdvAthAt: '2026-10-24T12:00:00.000Z',
      pairCreatedAt: '2026-11-02T11:59:39.000Z',
    });
    expect(render('{{age}}/{{fdvAthAgo}}', values)).toBe('39m/9d');
  });
});
