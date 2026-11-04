import type { SolanaAccountInfoValue } from 'provider/infrastructure/solana-rpc/solana-rpc.types';

/**
 * "Initialized" test for a launchpad PDA existence probe
 * (`dexter-rick-compact-card` §10.20.7 T6).
 *
 * WHY THIS EXISTS (measured 2026-11-03, local RPC): a PDA is just an
 * address off the ed25519 curve — ANYONE can make it "exist" by
 * transferring lamports to it. The account then shows up in
 * `getMultipleAccounts` as a system-owned, ZERO-BYTE account. The old
 * probes only checked `account !== null`, so a dusted PDA resolved as
 * a live launchpad account:
 *
 * | mint | pump `bonding-curve` PDA | account |
 * | --- | --- | --- |
 * | USDC `EPjFWdd…` | `8Rr2Qo9ch94zRZxojHfg7Xeq8DfAp9mfNaLZnQScnpbA` | system-owned, `dataLen=0`, 2_000_000 lamports |
 * | BONK `DezXAZ…` | `HYdTodMngpgXxJAMxqiN5E8p1SMzTy24eNM2Y3yWpuj2` | system-owned, `dataLen=0`, 1_122_000_004 lamports |
 * | DOGEOWEEN `4knP…pump` | `Cegqp2NFfKGpsbnx8vKpPRxwV2E4QRa7SLTExEYpLTQ3` | pump-owned, `dataLen=224`, space 166 |
 *
 * That is how a non-pump mint served `launchpad: pump-fun`: the
 * token's pump PDA had been dusted, so existence alone was not
 * evidence of a launched coin. A real curve/pool account is created
 * by its owning program and always carries data (pump `BondingCurve`
 * = 224 base64 chars in this capture); a dusted PDA cannot.
 *
 * Deliberately data-only: every launchpad leg (pump curve, Raydium
 * launchlab pool, Moonit curve, Boop curve) writes a non-empty
 * account, so one predicate covers the whole existence-probe class
 * without importing per-program layouts (and without pinning lengths
 * that a program upgrade could change). `null`, a malformed entry and
 * an empty base64 payload all resolve `false` — absence of evidence
 * stays absence.
 */
export function isInitializedLaunchpadAccount(
  account: SolanaAccountInfoValue | null | undefined,
): boolean {
  if (account === null || account === undefined) return false;
  const data: unknown = account.data;
  if (!Array.isArray(data) || data.length === 0) return false;
  const encoded: unknown = data[0];
  return typeof encoded === 'string' && encoded.length > 0;
}
