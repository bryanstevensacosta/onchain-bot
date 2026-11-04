import { isInitializedLaunchpadAccount } from './launchpad-account';
import type { SolanaAccountInfoValue } from 'provider/infrastructure/solana-rpc/solana-rpc.types';

/**
 * `isInitializedLaunchpadAccount` (rick-compact-card §10.20.7 T6).
 *
 * The fixtures below are the VERBATIM on-chain shapes captured
 * 2026-11-03 from `getAccountInfo` on `api.mainnet-beta.solana.com`
 * for the two non-pump mints the detector used to call pump-fun, plus
 * the real DOGEOWEEN curve as the positive control.
 */
const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const PUMP_FUN_PROGRAM = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';

/** Captured: USDC pump `bonding-curve` PDA is system-owned with 0 bytes (2_000_000 lamports). */
const USDC_DUSTED: SolanaAccountInfoValue = {
  data: ['', 'base64'],
  executable: false,
  lamports: 2_000_000,
  owner: SYSTEM_PROGRAM,
  rentEpoch: 0,
};

/** Captured: BONK's pump PDA carries 1_122_000_004 lamports and still ZERO bytes. */
const BONK_DUSTED: SolanaAccountInfoValue = {
  data: ['', 'base64'],
  executable: false,
  lamports: 1_122_000_004,
  owner: SYSTEM_PROGRAM,
  rentEpoch: 0,
};

/** Captured: DOGEOWEEN's real curve is pump-owned and carries 224 base64 chars. */
const DOGEOWEEN_CURVE: SolanaAccountInfoValue = {
  data: ['A'.repeat(224), 'base64'],
  executable: false,
  lamports: 1_493_520,
  owner: PUMP_FUN_PROGRAM,
  rentEpoch: 0,
};

describe('isInitializedLaunchpadAccount (T6 dust guard)', () => {
  it('rejects the two captured dusted PDAs (existence alone is not a launch)', () => {
    expect(isInitializedLaunchpadAccount(USDC_DUSTED)).toBe(false);
    expect(isInitializedLaunchpadAccount(BONK_DUSTED)).toBe(false);
  });

  it('accepts the captured DOGEOWEEN curve', () => {
    expect(isInitializedLaunchpadAccount(DOGEOWEEN_CURVE)).toBe(true);
  });

  it('treats an absent account as not initialized', () => {
    expect(isInitializedLaunchpadAccount(null)).toBe(false);
    expect(isInitializedLaunchpadAccount(undefined)).toBe(false);
  });

  it('fails closed on malformed payloads (never throws)', () => {
    const malformed = [
      { ...USDC_DUSTED, data: [] },
      { ...USDC_DUSTED, data: [null] },
      { ...USDC_DUSTED, data: [] as unknown as readonly [string, string] },
      { ...USDC_DUSTED, data: [42, 'base64'] },
      { ...USDC_DUSTED, data: 'not-an-array' },
      { ...USDC_DUSTED, data: undefined },
    ] as unknown as ReadonlyArray<SolanaAccountInfoValue>;

    for (const account of malformed) {
      expect(isInitializedLaunchpadAccount(account)).toBe(false);
    }
  });

  it('a single byte of data is enough (no length pin that a program upgrade could break)', () => {
    expect(
      isInitializedLaunchpadAccount({
        ...USDC_DUSTED,
        data: ['AQ==', 'base64'],
      }),
    ).toBe(true);
  });
});
