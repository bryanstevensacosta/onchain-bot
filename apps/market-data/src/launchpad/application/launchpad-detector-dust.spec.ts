import axios from 'axios';
import { Logger } from '@nestjs/common';
import { LaunchpadDetectorService } from './launchpad-detector.service';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

/**
 * T6 regression — the dusted-PDA false positive
 * (`dexter-rick-compact-card` §10.20.7 T6).
 *
 * MEASURED 2026-11-03 (local RPC, verbatim): the pump `bonding-curve`
 * PDA of the canonical USDC mint (`EPjFWdd…`) exists as a
 * system-owned, ZERO-BYTE account holding 2_000_000 lamports; BONK's
 * (`DezXAZ…`) holds 1_122_000_004 lamports and is equally empty. The
 * detector's existence-only probe therefore served
 * `launchpad: pump-fun` for a mint that never launched on pump.fun —
 * the `null → pump-fun` flip this task chased. A real curve
 * (DOGEOWEEN `4knP…pump`) is pump-owned and carries 224 base64 chars.
 *
 * Acceptance for the guard: dust resolves NULL, an initialized account
 * still resolves the launchpad, and the `launchpad:detect` line names
 * the leg + the reason (`miss-empty` vs `miss-missing`).
 */
const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const PUMP_FUN_PROGRAM = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
const LAUNCHLAB_PROGRAM = 'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj';

/** Captured dust shape: exists, system-owned, zero bytes. */
function dusted(lamports = 2_000_000) {
  return {
    data: ['', 'base64'] as unknown as readonly [string, string],
    executable: false,
    lamports,
    owner: SYSTEM_PROGRAM,
    rentEpoch: 0,
  };
}

/** Captured real-account shape: program-owned, non-empty data. */
function initialized(owner: string, bytes = new Uint8Array([1])) {
  return {
    data: [
      Buffer.from(bytes).toString('base64'),
      'base64',
    ] as unknown as readonly [string, string],
    executable: false,
    lamports: 1_493_520,
    owner,
    rentEpoch: 0,
  };
}

function detectorWith(batch: ReadonlyArray<unknown>) {
  const solanaRpc = {
    getMultipleAccounts: jest.fn().mockResolvedValue(batch),
    getAccountInfo: jest.fn().mockResolvedValue(null),
  };
  mockedAxios.post.mockResolvedValue({ data: {} });
  mockedAxios.get.mockResolvedValue({ status: 404, data: null });
  return {
    detector: new LaunchpadDetectorService(solanaRpc as never),
    solanaRpc,
  };
}

function detectorLines(): string[] {
  return jest
    .mocked(Logger.prototype.log)
    .mock.calls.map((call) => String(call[0]))
    .filter((line) => line.startsWith('launchpad:detect'));
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('LaunchpadDetectorService — dusted PDA is not a launchpad (T6)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  it('USDC: a dusted pump PDA resolves NULL (was pump-fun)', async () => {
    const { detector } = detectorWith([
      dusted(2_000_000),
      null,
      null,
      null,
      null,
    ]);
    await expect(
      detector.detectLaunchpad(
        'solana',
        'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      ),
    ).resolves.toBeNull();
  });

  it('BONK: 1.12 SOL of dust at the PDA is still NOT a curve', async () => {
    const { detector } = detectorWith([
      dusted(1_122_000_004),
      null,
      null,
      null,
      null,
    ]);
    await expect(
      detector.detectLaunchpad(
        'solana',
        'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
      ),
    ).resolves.toBeNull();
  });

  it('an initialized curve still resolves pump-fun (guard is not a blanket null)', async () => {
    const { detector } = detectorWith([
      initialized(PUMP_FUN_PROGRAM),
      null,
      null,
      null,
      null,
    ]);
    const res = await detector.detectLaunchpad(
      'solana',
      '4knPNtzr1KgN9G4AtJTyCUAXZkndqZGcMXX5Fu8cpump',
    );
    expect(res?.id).toBe('pump-fun');
  });

  it('dust at pump + a real LaunchLab pool falls through to the NEXT leg', async () => {
    const { detector } = detectorWith([
      dusted(),
      initialized(LAUNCHLAB_PROGRAM),
      null,
      null,
      null,
    ]);
    const res = await detector.detectLaunchpad(
      'solana',
      '4knPNtzr1KgN9G4AtJTyCUAXZkndqZGcMXX5Fu8cpump',
    );
    expect(res?.id).toBe('raydium-launchlab');
  });

  it('the detect line distinguishes miss-empty (dust) from miss-missing (absent)', async () => {
    const { detector } = detectorWith([dusted(), null, null, null, null]);
    await detector.detectLaunchpad(
      'solana',
      'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    );

    const line = detectorLines().at(-1) ?? '';
    expect(line).toContain('verdict=null');
    expect(line).toContain('pump:miss-empty');
    expect(line).toContain('launchlab-wsol:miss-missing');
    expect(line).toContain('heaven:miss-miss');
    expect(line).toContain('helius:miss-miss');
    expect(line).toContain('ms=');
  });

  it('the detect line names the winning leg on a hit', async () => {
    const { detector } = detectorWith([
      initialized(PUMP_FUN_PROGRAM),
      null,
      null,
      null,
      null,
    ]);
    await detector.detectLaunchpad(
      'solana',
      '4knPNtzr1KgN9G4AtJTyCUAXZkndqZGcMXX5Fu8cpump',
    );

    const line = detectorLines().at(-1) ?? '';
    expect(line).toContain('verdict=pump-fun');
    expect(line).toContain('strategies=pump:hit');
  });

  it('a transport-level batch miss is named as such (not negative evidence)', async () => {
    const { detector } = detectorWith([null, null, null, null, null]);
    // The batch resolved all-null — distinct from `batch:miss-rpc-failed`
    // (that path requires `batch === null`, i.e. every RPC tier died).
    await detector.detectLaunchpad(
      'solana',
      '4knPNtzr1KgN9G4AtJTyCUAXZkndqZGcMXX5Fu8cpump',
    );
    const line = detectorLines().at(-1) ?? '';
    expect(line).toContain('pump:miss-missing');
    expect(line).not.toContain('batch:miss-rpc-failed');
  });
});
