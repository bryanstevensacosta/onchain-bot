import https from 'https';
import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import axios from 'axios';
import { DataProviderPort } from '../../domain/data-provider.port';
import type { AlchemyConfig } from './alchemy.config';
import { ALCHEMY_CONFIG } from './alchemy.config';
import type {
  JsonRpcRequest,
  JsonRpcResponse,
  TokenBalancesResponse,
  TransactionReceipt,
  LogEntry,
} from './alchemy.types';
import {
  chainRpcUrl,
  chainstackEvmRpcUrl,
  drpcRpcUrl,
  EVM_RPC_TIER_TIMEOUT_MS,
  isChainstackChainAllowed,
  isChainSupported,
  parseChainstackChains,
  publicEvmRpcUrls,
  type ChainRpc,
} from './alchemy.chains';
import {
  isPublicRpcBackoffSignal,
  PublicRpcRotator,
  publicRpcBackoffReason,
  publicRpcHost,
  type PublicRotationNote,
} from '../rpc-rotation/public-rpc-rotator';

const BASE = 'https://eth-mainnet.g.alchemy.com/v2';

/**
 * Alchemy blockchain data provider — EVM mainnet.
 *
 * Exposes standard JSON-RPC methods and Alchemy Enhanced APIs:
 * - Core: eth_getBalance, eth_getCode, eth_call, eth_chainId
 * - Tokens: alchemy_getTokenBalances
 * - Logs: eth_getLogs
 * - Transactions: eth_getTransactionReceipt
 *
 * @see https://docs.alchemy.com/
 */
@Injectable()
/**
 * Alchemy blockchain data provider — multi-chain EVM (Lane T, todo 22).
 *
 * Legacy single-chain methods (`getBalance`, `getChainId`,
 * `getTokenBalances`, `getLogs`, `getTransactionReceipt`,
 * `getBlockNumber`) stay eth-mainnet-only. The on-chain transport
 * surface (`getCode`, `getTransactionCount`, `ethCall`) is per-chain
 * via `EVM_CHAIN_TRANSPORTS` (`alchemy.chains.ts`) and satisfies the
 * frozen `ChainRpc` contract Lane S/E readers build against.
 */
export class AlchemyService
  extends DataProviderPort
  implements ChainRpc, OnModuleDestroy
{
  public readonly name = 'alchemy';
  protected readonly logger = new Logger(AlchemyService.name);

  public readonly apiKey: string;
  private readonly rpcUrl: string;
  private readonly drpcApiKey: string;
  private readonly chainstackApiKey: string;
  private readonly chainstackChains: ReadonlySet<string> | null;
  // Prefer IPv4 (`family: 4`) to avoid ~1.1s IPv6 DNS stalls on dual-stack
  // hosts during cold existence-gate bursts.
  private readonly httpsAgent = new https.Agent({
    keepAlive: true,
    keepAliveMsecs: 30_000,
    maxSockets: 32,
    maxFreeSockets: 16,
    family: 4,
  });
  /**
   * Public-rotation state per chain (dexter plan todo 42): in-memory
   * scores + backoffs, reset on deploy by construction. Keyed tiers
   * carry no rotation state (order pinned, first non-null wins).
   */
  private readonly publicRotators = new Map<string, PublicRpcRotator>();

  public constructor(@Inject(ALCHEMY_CONFIG) config: AlchemyConfig) {
    super();
    this.apiKey = config.apiKey;
    this.rpcUrl = `${BASE}/${config.apiKey}`;
    this.drpcApiKey = (process.env.DRPC_API_KEY ?? '').trim();
    this.chainstackApiKey = (process.env.CHAINSTACK_API_KEY ?? '').trim();
    this.chainstackChains = parseChainstackChains(
      process.env.CHAINSTACK_CHAINS,
    );
    if (!config.apiKey) {
      this.logger.warn(
        'ALCHEMY_API_KEY missing — Alchemy provider will return null',
      );
    }
    if (!this.drpcApiKey) {
      this.logger.debug(
        'DRPC_API_KEY missing — dRPC tier skipped (owner: create a free key at drpc.org to enable it)',
      );
    }
    if (!this.chainstackApiKey) {
      this.logger.debug(
        'CHAINSTACK_API_KEY missing — Chainstack tier skipped (owner: create a free key at chainstack.com to enable it)',
      );
    }
  }

  public async onModuleInit(): Promise<void> {
    if (this.apiKey) {
      this.logger.log('Alchemy provider initialized');
    }
  }

  public onModuleDestroy(): void {
    this.httpsAgent.destroy();
  }

  // ─────────────────────────────────────────────
  //  JSON-RPC (shared by all methods)
  // ─────────────────────────────────────────────

  /**
   * Generic JSON-RPC call.
   *
   * Used internally by all public methods. JSON-RPC is the standard
   * Ethereum protocol — the helper is justified here unlike REST providers.
   *
   * @param method - JSON-RPC method (e.g. eth_getBalance)
   * @param params - Method parameters
   * @see https://docs.alchemy.com/reference/eth-call-rpc
   */
  public async rpcCall<T>(
    method: string,
    params?: unknown[],
  ): Promise<T | null> {
    if (!this.apiKey) return null;
    try {
      const body: JsonRpcRequest = {
        jsonrpc: '2.0',
        id: `alc-${Date.now()}`,
        method,
        params,
      };
      const { data } = await axios.post<JsonRpcResponse<T>>(this.rpcUrl, body, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 8_000,
        httpsAgent: this.httpsAgent,
      });
      if (data.error) {
        this.logger.debug(
          `Alchemy ${method} error [${data.error.code}]: ${data.error.message}`,
        );
        return null;
      }
      return data.result ?? null;
    } catch (err) {
      this.logger.debug(`Alchemy ${method} failed: ${(err as Error).message}`);
      return null;
    }
  }

  // ─────────────────────────────────────────────
  //  Chain-routed transport (Lane T: ChainRpc surface)
  // ─────────────────────────────────────────────

  /**
   * Per-chain JSON-RPC call with fallback tiers (todo 24 + free-B todo 30a
   * + public rotation todo 42).
   *
   * Order per call, first non-null wins: Alchemy (only when
   * `ALCHEMY_API_KEY` is set) → dRPC free (only when `DRPC_API_KEY`
   * is set AND the chain has a verified dRPC slug — otherwise the
   * tier is skipped silently) → Chainstack free-B (only when
   * `CHAINSTACK_API_KEY` is set AND the chain has a pinned host in
   * `CHAINSTACK_EVM_HOSTS` — `*`-rows are convention-extrapolated,
   * fail-open; robinhood/avalanche have no row and skip) → keyless
   * public ROTATION (`PUBLIC_EVM_RPC_URLS`, round-robin + latency
   * scores + 5m backoff on 429/timeout, ONE tier position) → honest
   * `null`. Unknown chain ⇒ `null`
   * with zero network (never throws). Keyed tiers keep their pinned
   * order and carry no rotation state. Every tier carries its own
   * timeout; the serving tier is debug-logged (`served-by=`, public
   * legs labeled `public:<host>`) so quota decisions are made on data.
   * Supports `AbortSignal` so multicall timeouts cancel in-flight HTTP
   * instead of merely ignoring late winners.
   */
  public async rpcCallForChain<T>(
    chain: string,
    method: string,
    params?: unknown[],
    options?: { readonly signal?: AbortSignal },
  ): Promise<T | null> {
    const body: JsonRpcRequest = {
      jsonrpc: '2.0',
      id: `alc-${chain}-${Date.now()}`,
      method,
      params,
    };
    // Alchemy Enhanced methods (`alchemy_*`, e.g. fix-5
    // `getAssetTransfers`) exist on the Alchemy endpoint ONLY: dRPC,
    // Chainstack and every public RPC answer `-32601 method not found`
    // (measured in the fix-5 spec logs). Walking those tiers would burn
    // one request per tier for a guaranteed miss, so the Alchemy-only
    // method space stays on its own tier; standard `eth_*` reads keep
    // the untouched keyed → public fallback chain.
    const alchemyOnly = method.startsWith('alchemy_');
    const chainstackAllowed = isChainstackChainAllowed(
      chain,
      this.chainstackChains,
    );
    if (!alchemyOnly && this.chainstackApiKey && !chainstackAllowed) {
      this.logger.debug(
        `Chainstack tier skipped for chain ${chain} (not in CHAINSTACK_CHAINS allowlist)`,
      );
    }
    const tiers: ReadonlyArray<{ name: string; url: string | null }> = [
      {
        name: 'alchemy',
        url: this.apiKey ? chainRpcUrl(chain, this.apiKey) : null,
      },
      ...(alchemyOnly
        ? []
        : [
            {
              name: 'drpc',
              url: this.drpcApiKey ? drpcRpcUrl(chain, this.drpcApiKey) : null,
            },
            {
              name: 'chainstack',
              url:
                this.chainstackApiKey && chainstackAllowed
                  ? chainstackEvmRpcUrl(chain, this.chainstackApiKey)
                  : null,
            },
          ]),
    ];
    for (const tier of tiers) {
      if (tier.url === null) continue;
      const timeoutMs =
        tier.name === 'alchemy' ? 8_000 : EVM_RPC_TIER_TIMEOUT_MS;
      try {
        const response = await axios.post<JsonRpcResponse<T>>(tier.url, body, {
          headers: { 'Content-Type': 'application/json' },
          timeout: timeoutMs,
          signal: options?.signal,
          httpsAgent: this.httpsAgent,
        });
        const data = response?.data;
        if (!data) {
          this.logger.debug(
            `Alchemy ${chain} ${method} [${tier.name}] empty body`,
          );
          continue;
        }
        if (data.error) {
          this.logger.debug(
            `Alchemy ${chain} ${method} [${tier.name}] error [${data.error.code}]: ${data.error.message}`,
          );
          continue;
        }
        const result = data.result ?? null;
        if (result !== null) {
          this.logger.debug(
            `evm-rpc ${chain} ${method} served-by=${tier.name}`,
          );
          return result;
        }
      } catch (err) {
        this.logger.debug(
          `Alchemy ${chain} ${method} [${tier.name}] failed: ${(err as Error).message}`,
        );
      }
    }
    if (alchemyOnly) {
      // No public/dRPC/Chainstack fallback for the Enhanced namespace:
      // an honest null is cheaper than N guaranteed `-32601` requests.
      if (!isChainSupported(chain)) {
        this.logger.debug(`Alchemy ${method}: unsupported chain ${chain}`);
      }
      return null;
    }
    const rotated = await this.publicRotationCall<T>(
      chain,
      method,
      body,
      options?.signal,
    );
    if (rotated !== null) return rotated;
    if (!isChainSupported(chain)) {
      this.logger.debug(`Alchemy ${method}: unsupported chain ${chain}`);
    }
    return null;
  }

  private publicRotatorFor(chain: string): PublicRpcRotator {
    const existing = this.publicRotators.get(chain);
    if (existing) return existing;
    const rotator = new PublicRpcRotator(publicEvmRpcUrls(chain));
    this.publicRotators.set(chain, rotator);
    return rotator;
  }

  /**
   * Public tier as ONE rotating position: round-robin + latency-score
   * order, 5m backoff on 429/timeout, `served-by=public:<host>`.
   * Bounded fan-out (≤ listed endpoints, first success wins).
   */
  private async publicRotationCall<T>(
    chain: string,
    method: string,
    body: JsonRpcRequest,
    signal?: AbortSignal,
  ): Promise<T | null> {
    const rotator = this.publicRotatorFor(chain);
    const now = Date.now();
    for (const url of rotator.orderedEndpoints(now)) {
      if (signal?.aborted) return null;
      const startedAt = Date.now();
      try {
        const response = await axios.post<JsonRpcResponse<T>>(url, body, {
          headers: { 'Content-Type': 'application/json' },
          timeout: EVM_RPC_TIER_TIMEOUT_MS,
          signal,
          httpsAgent: this.httpsAgent,
        });
        const data = response?.data;
        if (!data) {
          this.logger.debug(`Alchemy ${chain} ${method} [public] empty body`);
          rotator.recordFailure(url, false, 'empty body', Date.now());
          continue;
        }
        if (data.error) {
          this.logger.debug(
            `Alchemy ${chain} ${method} [public] error [${data.error.code}]: ${data.error.message}`,
          );
          rotator.recordFailure(
            url,
            isPublicRpcBackoffSignal(null, data.error.code, data.error.message),
            publicRpcBackoffReason(null, data.error.code, data.error.message),
            Date.now(),
          );
          continue;
        }
        const result = data.result ?? null;
        if (result !== null) {
          rotator.recordSuccess(url, Date.now() - startedAt);
          this.logger.debug(
            `evm-rpc ${chain} ${method} served-by=public:${publicRpcHost(url)}`,
          );
          return result;
        }
        rotator.recordFailure(url, false, 'null result', Date.now());
      } catch (err) {
        const message = (err as Error).message;
        this.logger.debug(
          `Alchemy ${chain} ${method} [public] failed: ${message}`,
        );
        const status = axios.isAxiosError(err)
          ? (err.response?.status ?? null)
          : null;
        rotator.recordFailure(
          url,
          isPublicRpcBackoffSignal(status, null, message),
          publicRpcBackoffReason(status, null, message),
          Date.now(),
        );
      }
    }
    return null;
  }

  /**
   * Rotation audit drain (todo 42): providerErrors-shaped backoff
   * enter/exit notes across all chain rotators, drain-once. The
   * snapshot service merges these into `providerErrors` (existing
   * seam — no new metrics); the governor reads 429-flavored enters
   * as pressure through its existing scan.
   */
  public drainRotationNotes(): ReadonlyArray<PublicRotationNote> {
    const notes: PublicRotationNote[] = [];
    for (const rotator of this.publicRotators.values()) {
      notes.push(...rotator.drainNotes());
    }
    return notes;
  }

  public isChainSupported(chain: string): boolean {
    return isChainSupported(chain);
  }

  /**
   * Creation-hash leg (fix 5): the FIRST ERC-20 transfer touching
   * `token`, ascending from genesis — i.e. the mint/creation transfer.
   *
   * Alchemy Enhanced API (`alchemy_getAssetTransfers`) is the ONLY
   * keyless-door replacement for the retired Blockscout
   * `getcontractcreation` call (bnb/bsc Blockscout answer HTTP 404).
   * Enhanced methods are keyed-only: absent `ALCHEMY_API_KEY` resolves
   * `null` with ZERO HTTP (the dRPC/Chainstack/public fallback tiers do
   * not implement `alchemy_getAssetTransfers`, so there is nothing to
   * gain by walking them keyless). Unknown chains resolve `null` with
   * zero network as well.
   *
   * Returns the first hash ONLY when it is a well-formed 32-byte tx
   * hash (`0x` + 64 hex); malformed payloads resolve `null` — never a
   * bad hash. Transport/RPC errors and throws collapse to `null`
   * (fail-open, never throws), matching every other Alchemy method.
   *
   * @see https://docs.alchemy.com/reference/alchemy-getassettransfers
   */
  public async getAssetTransfers(
    chain: string,
    token: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<string | null> {
    if (!this.apiKey) return null;
    if (!isChainSupported(chain)) return null;
    const result = await this.rpcCallForChain<{
      readonly transfers?: ReadonlyArray<{ readonly hash?: unknown }> | null;
    }>(
      chain,
      'alchemy_getAssetTransfers',
      [
        {
          fromBlock: '0x0',
          toBlock: 'latest',
          contractAddresses: [token],
          category: ['erc20'],
          order: 'asc',
          maxCount: '0x1',
          excludeZeroValue: false,
        },
      ],
      options,
    );
    const transfers = result?.transfers;
    if (!Array.isArray(transfers) || transfers.length === 0) return null;
    const hash = transfers[0]?.hash;
    if (typeof hash !== 'string') return null;
    return /^0x[0-9a-fA-F]{64}$/.test(hash) ? hash : null;
  }

  // ─────────────────────────────────────────────
  //  Account & chain data (mainnet-only legacy)
  // ─────────────────────────────────────────────

  /**
   * ETH balance for an address (in wei, hex string).
   *
   * @param address - Ethereum address
   * @see https://docs.alchemy.com/reference/eth-getbalance
   */
  public async getBalance(address: string): Promise<string | null> {
    return this.rpcCall<string>('eth_getBalance', [address, 'latest']);
  }

  /**
   * Contract bytecode — empty result means the address is an EOA.
   * Single-arg form stays eth-mainnet (backend `evm-chain-prober`
   * calls it); the two-arg form is the frozen `ChainRpc.getCode`.
   *
   * @see https://docs.alchemy.com/reference/eth-getcode
   */
  public async getCode(address: string): Promise<string | null>;
  public async getCode(
    chain: string,
    address: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<string | null>;
  public async getCode(
    first: string,
    second?: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<string | null> {
    if (second === undefined) {
      return this.rpcCall<string>('eth_getCode', [first, 'latest']);
    }
    return this.rpcCallForChain<string>(
      first,
      'eth_getCode',
      [second, 'latest'],
      options,
    );
  }

  /**
   * Transaction count (hex nonce) — EOA-vs-dead signal for Lane T
   * existence checks. Frozen `ChainRpc.getTransactionCount`.
   *
   * @see https://docs.alchemy.com/reference/eth-gettransactioncount
   */
  public async getTransactionCount(
    chain: string,
    address: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<string | null> {
    return this.rpcCallForChain<string>(
      chain,
      'eth_getTransactionCount',
      [address, 'latest'],
      options,
    );
  }

  /**
   * Raw read-only contract invocation on any supported chain.
   * Frozen `ChainRpc.ethCall` — returns raw hex return-data,
   * `null` on revert/transport failure (never throws).
   *
   * NOTE (Lane T breaking change): the old mainnet-only
   * `ethCall(to, data, block?)` is now `ethCall(chain, to, data,
   * block?)`. No in-repo callers existed (verified 2026-10-05);
   * the backend `evm-chain-prober` only uses `getCode(address)`,
   * which keeps its single-arg form.
   *
   * @see https://docs.alchemy.com/reference/eth-call-rpc
   */
  public async ethCall(
    chain: string,
    to: string,
    data: string,
    block: string = 'latest',
    options?: { readonly signal?: AbortSignal },
  ): Promise<string | null> {
    return this.rpcCallForChain<string>(
      chain,
      'eth_call',
      [{ to, data }, block],
      options,
    );
  }

  /**
   * Chain ID (e.g. 1 = Ethereum mainnet, 137 = Polygon).
   *
   * @see https://docs.alchemy.com/reference/eth-chainid
   */
  public async getChainId(): Promise<number | null> {
    return this.rpcCall<string>('eth_chainId').then((hex) =>
      hex ? Number.parseInt(hex, 16) : null,
    );
  }

  // ─────────────────────────────────────────────
  //  Tokens & balances
  // ─────────────────────────────────────────────

  /**
   * Token balances for an address (Alchemy Enhanced API).
   *
   * @param address           - Owner address
   * @param contractAddresses - Optional filter (default: DEFAULT_TOKENS)
   * @see https://docs.alchemy.com/reference/alchemy-gettokenbalances
   */
  public async getTokenBalances(
    address: string,
    contractAddresses?: readonly string[],
  ): Promise<TokenBalancesResponse | null> {
    const params: unknown[] = contractAddresses
      ? [address, [...contractAddresses]]
      : [address, 'DEFAULT_TOKENS'];
    return this.rpcCall<TokenBalancesResponse>(
      'alchemy_getTokenBalances',
      params,
    );
  }

  // ─────────────────────────────────────────────
  //  Logs & transactions
  // ─────────────────────────────────────────────

  /**
   * Logs matching a filter (event logs, e.g. Swap events).
   *
   * @param filter - Address, block range, and topics
   * @see https://docs.alchemy.com/reference/eth-getlogs
   */
  public async getLogs(filter: {
    address?: string;
    fromBlock?: string;
    toBlock?: string;
    topics?: ReadonlyArray<string | null>;
  }): Promise<ReadonlyArray<LogEntry> | null> {
    return this.rpcCall<{ readonly logs: ReadonlyArray<LogEntry> }>(
      'eth_getLogs',
      [filter],
    ).then((r) => r?.logs ?? null);
  }

  /**
   * Transaction receipt by hash.
   *
   * @param txHash - Transaction hash
   * @see https://docs.alchemy.com/reference/eth-gettransactionreceipt
   */
  public async getTransactionReceipt(
    txHash: string,
  ): Promise<TransactionReceipt | null> {
    return this.rpcCall<TransactionReceipt>('eth_getTransactionReceipt', [
      txHash,
    ]);
  }

  /**
   * Latest block number.
   *
   * @see https://docs.alchemy.com/reference/eth-blocknumber
   */
  public async getBlockNumber(): Promise<number | null> {
    return this.rpcCall<string>('eth_blockNumber').then((hex) =>
      hex ? Number.parseInt(hex, 16) : null,
    );
  }
}
