import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { SnapshotModule } from '../snapshot.module';
import { AddressSnapshotService } from './address-snapshot.service';
import { DirectFastPathService } from './direct-fast-path.service';
import { AddressExistenceService } from './address-existence.service';
import { SnapshotHistoryRepository } from '../infrastructure/snapshot-history.repository';
import { LaunchpadDetectorService } from 'launchpad/application/launchpad-detector.service';
import { ChainCatalogPort } from 'chain/application/ports/chain-catalog.port';
import { DexScreenerService } from 'provider/infrastructure/dexscreener';
import { GeckoTerminalService } from 'provider/infrastructure/geckoterminal';
import { BirdeyeService } from 'provider/infrastructure/birdeye';
import { DevHoldingsPort } from 'holders/domain/holdings.port';
import {
  SNAPSHOT_QUOTE_PROVIDERS,
  emptySnapshotQuote,
  type SnapshotQuote,
} from '../domain/snapshot-quote.types';

/**
 * Serve audit wiring (`dexter-rick-compact-card` §10.20.7 T1).
 *
 * Acceptance: "reproducir una captura futura y explicar cada valor
 * servido sin tocar la DB". Each of the FOUR existing serve lines must
 * carry `req=`, `requested=`, `served=` and a per-field `asOf=`.
 *
 * These tests drive the four real paths (swr-now / existence-gate /
 * served=fast / served=fanout) with every adapter stubbed — zero
 * network — and read the emitted line from `Logger.prototype.log`. The
 * pure clock math lives in `snapshot-serve-audit.spec.ts`; here the
 * assertion is that the line actually carries it.
 */
const CHAIN = 'solana';
const TOKEN = '4knPntzr1KgN9G4AtJTyCUAXZkndqZGcMXX5Fu8cpump';
const input = { chain: CHAIN, value: TOKEN, kindHint: 'token' as const };
const REQUEST_ID = /req=r[0-9a-z]+-[0-9a-f]{8} /;

type Mode = 'swr' | 'invalid' | 'fast' | 'fanout';

interface HarnessOptions {
  readonly mode: Mode;
}

const FAST_RESULT = {
  outcome: {
    quote: { ...emptySnapshotQuote(), priceUsd: 2, liquidityUsd: 20 },
    sources: ['onchain-direct'],
    errors: { 'onchain-direct': 'fast-path partial' },
    allFailed: false,
  },
  venue: null,
  launchpad: null,
  pairCreatedAt: 1791892874000,
  pairAddress: null,
  pairSide: null,
  timings: { discoveryMs: 10, directMs: 50, launchpadMs: null, totalMs: 60 },
};

const modules: TestingModule[] = [];

interface Harness {
  readonly snapshots: AddressSnapshotService;
  readonly history: SnapshotHistoryRepository;
}

async function harness(options: HarnessOptions): Promise<Harness> {
  const module = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
      SnapshotModule,
    ],
  })
    .overrideProvider(SNAPSHOT_QUOTE_PROVIDERS)
    .useValue([
      {
        name: 'stub-native',
        supportsChains: [CHAIN],
        fetch: async (): Promise<Partial<SnapshotQuote>> => ({
          priceUsd: 1,
          fdvUsd: 1_000,
          totalSupply: 1_000,
          symbol: 'STUB',
        }),
      },
    ])
    .overrideProvider(LaunchpadDetectorService)
    .useValue({ detectLaunchpad: async () => null })
    .overrideProvider(DirectFastPathService)
    .useValue({
      tryResolve: async () => (options.mode === 'fast' ? FAST_RESULT : null),
    })
    .overrideProvider(ChainCatalogPort)
    .useValue({
      findById: async (id: string) => ({
        id: (id ?? '').trim().toLowerCase(),
        family: 'SOLANA',
        displayName: id,
        nativeSymbol: 'SOL',
        explorerUrl: null,
        geckoTerminalSlug: id,
        logoUrl: '',
      }),
      listAll: async () => [],
      listByFamily: async () => [],
    })
    .overrideProvider(DexScreenerService)
    .useValue({
      getBestPairSummary: async () => null,
      getBestPairSummaryForChain: async () => null,
    })
    .overrideProvider(GeckoTerminalService)
    .useValue({
      getTokenPools: async () => null,
      searchPools: async () => null,
      getPoolOhlcv: async () => null,
      getPoolOhlcvDay: async () => null,
    })
    .overrideProvider(BirdeyeService)
    .useValue({ getTokenOhlcv: async () => null })
    .overrideProvider(DevHoldingsPort)
    .useValue({ resolve: async () => null })
    .overrideProvider(AddressExistenceService)
    .useValue({
      probe: async () =>
        options.mode === 'invalid'
          ? {
              verdict: 'missing' as const,
              reason: 'no account for mint (getAccountInfo returned null)',
              ms: 1,
            }
          : {
              verdict: 'unresolved' as const,
              reason: 'spec stub (fail-open)',
              ms: 0,
            },
    })
    .compile();
  modules.push(module);
  const snapshots = module.get(AddressSnapshotService);
  const history = module.get(SnapshotHistoryRepository);
  if (options.mode === 'swr') {
    const createdAt = new Date(Date.now() - 60_000).toISOString();
    await history.saveSeeded({
      key: `${CHAIN}:${TOKEN.toLowerCase()}`,
      chain: CHAIN,
      address: TOKEN.toLowerCase(),
      kind: 'token',
      status: 'ready',
      quote: {
        ...emptySnapshotQuote(),
        priceUsd: 1,
        fdvUsd: 1_000,
        symbol: 'STUB',
      },
      sources: ['stub-native'],
      providerErrors: {},
      createdAt,
    });
  }
  return { snapshots, history };
}

function lines(): string[] {
  const log = jest.mocked(Logger.prototype.log);
  return log.mock.calls.map((call) => String(call[0]));
}

afterEach(async () => {
  jest.restoreAllMocks();
  while (modules.length > 0) {
    const module = modules.pop();
    if (module !== undefined) await module.close();
  }
});

describe('AddressSnapshotService serve audit (T1)', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  it('swr-now line carries req/requested/served and a REPLAY-clock asOf', async () => {
    const { snapshots } = await harness({ mode: 'swr' });
    const snapshot = await snapshots.getSnapshot(input);
    expect(snapshot.stale).toBe(true);

    const line = lines().find((entry) => entry.startsWith('swr-now'));
    expect(line).toBeDefined();
    expect(line).toMatch(REQUEST_ID);
    expect(line).toContain(`requested=${TOKEN} `);
    expect(line).toContain(`served=${CHAIN}:${TOKEN.toLowerCase()} `);
    // Every persisted value is stamped with the ROW clock; the ATH is
    // absent on this row, so it is not listed at all.
    const asOf = line?.match(/asOf=(\{[^}]*\})/)?.[1] ?? '';
    const stamp = snapshot.staleAsOf;
    expect(stamp).not.toBeNull();
    expect(asOf).toContain(`priceUsd:${stamp}`);
    expect(asOf).toContain(`fdvUsd:${stamp}`);
    // The ATH resolved from history is stamped with ITS row clock
    // (`fdvAth.at`), never the serve clock — the two happen to be the
    // same row here, so the assertion ties it to the resolved value.
    expect(snapshot.fdvAth).not.toBeNull();
    expect(asOf).toContain(`fdvAthUsd:${snapshot.fdvAth?.at}`);
  });

  it('swr-now never stamps live-only extras it did not resolve', async () => {
    const { snapshots } = await harness({ mode: 'swr' });
    await snapshots.getSnapshot(input);
    const line = lines().find((entry) => entry.startsWith('swr-now')) ?? '';
    const asOf = line.match(/asOf=(\{[^}]*\})/)?.[1] ?? '';
    expect(asOf).not.toContain('launchpad:');
    expect(asOf).not.toContain('venue:');
    expect(asOf).not.toContain('pairCreatedAt:');
  });

  it('existence-gate line explains an all-null invalid card with asOf={}', async () => {
    const { snapshots } = await harness({ mode: 'invalid' });
    const snapshot = await snapshots.getSnapshot(input);
    expect(snapshot.status).toBe('invalid');

    const line = lines().find((entry) => entry.startsWith('existence-gate'));
    expect(line).toBeDefined();
    expect(line).toMatch(REQUEST_ID);
    expect(line).toContain(`requested=${TOKEN} `);
    expect(line).toContain(`served=${CHAIN}:${TOKEN.toLowerCase()} `);
    expect(line).toContain('asOf={} ');
  });

  it('served=fast line stamps every served value with the serve clock', async () => {
    const { snapshots } = await harness({ mode: 'fast' });
    const before = Date.now();
    const snapshot = await snapshots.getSnapshot(input);
    expect(snapshot.status).toBe('ready');

    const line = lines().find(
      (entry) =>
        entry.startsWith('direct-fast-path') && entry.includes('served=fast'),
    );
    expect(line).toBeDefined();
    expect(line).toMatch(REQUEST_ID);
    expect(line).toContain(`requested=${TOKEN} `);
    expect(line).toContain(`served=${CHAIN}:${TOKEN.toLowerCase()} `);
    const asOf = line?.match(/asOf=(\{[^}]*\})/)?.[1] ?? '';
    expect(asOf).toContain('priceUsd:');
    expect(asOf).toContain('liquidityUsd:');
    // Serve-clock stamps are within this test's window.
    const stamps = [
      ...asOf.matchAll(/:(2026-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)/g),
    ].map((match) => Date.parse(match[1]));
    expect(stamps.length).toBeGreaterThan(0);
    for (const at of stamps) expect(at).toBeGreaterThanOrEqual(before - 1_000);
  });

  it('served=fanout line carries the same audit shape', async () => {
    const { snapshots } = await harness({ mode: 'fanout' });
    const snapshot = await snapshots.getSnapshot(input);
    expect(snapshot.status).toBe('ready');

    const line = lines().find(
      (entry) =>
        entry.startsWith('direct-fast-path') && entry.includes('served=fanout'),
    );
    expect(line).toBeDefined();
    expect(line).toMatch(REQUEST_ID);
    expect(line).toContain(`requested=${TOKEN} `);
    expect(line).toContain(`served=${CHAIN}:${TOKEN.toLowerCase()} `);
    const asOf = line?.match(/asOf=(\{[^}]*\})/)?.[1] ?? '';
    expect(asOf).toMatch(/priceUsd:\d{4}-\d{2}-\d{2}T/);
    expect(asOf).toMatch(/symbol:\d{4}-\d{2}-\d{2}T/);
  });

  it('stamps the ATH with its own clock when history carries one', async () => {
    const { snapshots, history } = await harness({ mode: 'fanout' });
    // A seeded ATH row (older than every live sample) gives the fanout
    // serve an ATH whose `at` must NOT equal the serve clock.
    const createdAt = new Date(
      Date.now() - 9 * 24 * 60 * 60 * 1000,
    ).toISOString();
    await history.saveSeeded({
      key: `${CHAIN}:${TOKEN.toLowerCase()}`,
      chain: CHAIN,
      address: TOKEN.toLowerCase(),
      kind: 'token',
      status: 'ready',
      quote: {
        ...emptySnapshotQuote(),
        priceUsd: 90,
        fdvUsd: 90_000,
        fdvProvenance: 'computed',
      },
      sources: ['geckoterminal-ath-seed'],
      providerErrors: {},
      createdAt,
    });
    await snapshots.getSnapshot(input);

    const line = lines().find(
      (entry) =>
        entry.startsWith('direct-fast-path') && entry.includes('served=fanout'),
    );
    const asOf = line?.match(/asOf=(\{[^}]*\})/)?.[1] ?? '';
    expect(asOf).toContain(`fdvAthUsd:${createdAt}`);
    expect(asOf).not.toMatch(new RegExp(`priceUsd:${createdAt}`));
  });
});
