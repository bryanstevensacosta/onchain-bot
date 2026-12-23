import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AddressModule } from 'address/address.module';
import { ChainModule } from 'chain/chain.module';
import { ProviderModule } from 'provider/provider.module';
import { ProvidersModule } from 'provider/infrastructure/providers.module';
import { RateLimiterModule } from 'rate-limiter/rate-limiter.module';
import { isDatabaseEnabled } from 'shared/infrastructure/config/database.config';
import { DexScreenerService } from 'provider/infrastructure/dexscreener';
import { GeckoTerminalService } from 'provider/infrastructure/geckoterminal';
import { BirdeyeService } from 'provider/infrastructure/birdeye';
import { CcxtService } from 'provider/infrastructure/ccxt';
import { CoinGeckoService } from 'provider/infrastructure/coingecko';
import { DefiLlamaService } from 'provider/infrastructure/defillama';
import { EtherscanService } from 'provider/infrastructure/etherscan';
import { MobulaService } from 'provider/infrastructure/mobula';
import { MoralisService } from 'provider/infrastructure/moralis';
import { RugCheckService } from 'provider/infrastructure/rugcheck';
import { SolanaRpcService } from 'provider/infrastructure/solana-rpc';
import { GoplusModule } from 'provider/infrastructure/goplus';
import { AlchemyService } from 'provider/infrastructure/alchemy/alchemy.service';
import { MulticallService } from 'provider/infrastructure/alchemy/multicall.service';
import { OnchainEvmReaderService } from 'provider/infrastructure/onchain/onchain-evm.reader';
import { OnchainSolanaReaderService } from 'provider/infrastructure/onchain/onchain-solana.reader';
import { DirectFastPathService } from './application/direct-fast-path.service';
import { AddressSnapshotService } from './application/address-snapshot.service';
import { SnapshotHistoryJanitorService } from './application/snapshot-history-janitor.service';
import { SnapshotNullMetricsService } from './application/snapshot-null-metrics.service';
import { HoldersModule } from '../holders/holders.module';
import { AggregatorsModule } from 'aggregators/aggregators.module';
import { AssetRegistryModule } from 'asset-registry/asset-registry.module';
import { LaunchpadModule } from 'launchpad/launchpad.module';
import { SNAPSHOT_QUOTE_PROVIDERS } from './domain/snapshot-quote.types';
import { buildProviderQuoteFetchers } from 'provider/infrastructure/quote-fetchers/provider-quote.fetchers';
import { SnapshotHistoryEntity } from './infrastructure/snapshot-history.entity';
import { SnapshotHistoryRepository } from './infrastructure/snapshot-history.repository';
import { DiscoveryCacheEntity } from './infrastructure/discovery-cache.entity';
import { DiscoveryCacheRepository } from './infrastructure/discovery-cache.repository';
import { DiscoveryCacheService } from './application/discovery-cache.service';
import { DiscoveryCacheJanitorService } from './application/discovery-cache-janitor.service';
import { SingleflightService } from './application/singleflight.service';
import { QuotaGovernorService } from './application/quota-governor.service';
import { AddressExistenceService } from './application/address-existence.service';
import { PendingAgingService } from './application/pending-aging.service';
import { SnapshotFdvAthService } from './application/snapshot-fdv-ath.service';
import { SnapshotOhlcvDerivationService } from './application/snapshot-ohlcv-derivation.service';
import { SnapshotTailEnrichmentService } from './application/snapshot-tail-enrichment.service';
import { SnapshotFanoutPipelineService } from './application/snapshot-fanout-pipeline.service';
import { SnapshotReplayPersistenceService } from './application/snapshot-replay-persistence.service';
import { SnapshotFinalizerService } from './application/snapshot-finalizer.service';
/**
 * SnapshotModule (Tramo 3, todo 12, P50; market-data restructure:
 * aggregation moved to AggregatorsModule — this module owns history
 * persistence only, plus the thin pipeline orchestrator).
 *
 * The orchestrator (`AddressSnapshotService`) runs the pipeline —
 * address resolve -> cache-first -> aggregators policy order ->
 * provider fetch (token-bucket) -> merge -> history persist ->
 * cache set — consuming chain/provider ports, the address kind
 * detector, the aggregation policy + merge from AggregatorsModule, and
 * dev holdings through `DevHoldingsPort`; delivery stays in gateway/
 * (P43). The live fan-out runs over thin `QuoteFetcher` wrappers
 * around the canonical adapters (imported via `ProvidersModule` —
 * adapters themselves untouched), each gated by its per-provider
 * outbound token bucket (registry `rateLimitPerMin`, fail-open with an
 * explicit error on deny). History persists to `snapshot_history` when
 * `DATABASE_ENABLED=true` (TypeORM entity + 90d janitor); otherwise
 * the v1 in-memory ring.
 */
@Module({
  imports: [
    AddressModule,
    ChainModule,
    ProviderModule,
    ProvidersModule,
    HoldersModule,
    AggregatorsModule,
    AssetRegistryModule,
    LaunchpadModule,
    RateLimiterModule,
    // GoPlus honeypot leg (todo 71): keyless service, consumed by the
    // snapshot tail via `@Optional()` ctor injection on
    // `AddressSnapshotService` (hand-built specs without it stay
    // byte-identical).
    GoplusModule,
    ...(isDatabaseEnabled()
      ? [
          TypeOrmModule.forFeature([
            SnapshotHistoryEntity,
            DiscoveryCacheEntity,
          ]),
        ]
      : []),
  ],
  providers: [
    AddressSnapshotService,
    SnapshotFdvAthService,
    SnapshotOhlcvDerivationService,
    SnapshotTailEnrichmentService,
    SnapshotFanoutPipelineService,
    SnapshotReplayPersistenceService,
    SnapshotFinalizerService,
    SnapshotHistoryJanitorService,
    SnapshotHistoryRepository,
    SnapshotNullMetricsService,
    DiscoveryCacheRepository,
    DiscoveryCacheService,
    DiscoveryCacheJanitorService,
    SingleflightService,
    QuotaGovernorService,
    // Latency package (dexter plan todo 21): pre-fan-out existence
    // gate + pending-aging escalator. Both in-memory and reset-on-
    // deploy (same class as the breaker/governor state).
    AddressExistenceService,
    PendingAgingService,
    DirectFastPathService,
    // On-chain readers (todo 22 wire-up): built from the frozen Lane T
    // transports via factories (interface-typed ctor params need
    // explicit tokens). Unregistered anywhere else — snapshot owns them.
    {
      provide: OnchainSolanaReaderService,
      inject: [SolanaRpcService],
      useFactory: (rpc: SolanaRpcService) =>
        new OnchainSolanaReaderService(rpc, rpc, rpc),
    },
    {
      provide: OnchainEvmReaderService,
      inject: [MulticallService, AlchemyService],
      useFactory: (multicall: MulticallService, chainRpc: AlchemyService) =>
        new OnchainEvmReaderService(multicall, chainRpc),
    },
    {
      provide: SNAPSHOT_QUOTE_PROVIDERS,
      inject: [
        DexScreenerService,
        GeckoTerminalService,
        BirdeyeService,
        CcxtService,
        CoinGeckoService,
        MobulaService,
        MoralisService,
        RugCheckService,
        SolanaRpcService,
        DiscoveryCacheService,
        DefiLlamaService,
        EtherscanService,
        MulticallService,
      ],
      useFactory: (
        dexscreener: DexScreenerService,
        geckoterminal: GeckoTerminalService,
        birdeye: BirdeyeService,
        ccxt: CcxtService,
        coingecko: CoinGeckoService,
        mobula: MobulaService,
        moralis: MoralisService,
        rugcheck: RugCheckService,
        solanaRpc: SolanaRpcService,
        discoveryCache: DiscoveryCacheService,
        defillama: DefiLlamaService,
        etherscan: EtherscanService,
        multicall: MulticallService,
      ) =>
        buildProviderQuoteFetchers({
          dexscreener,
          geckoterminal,
          birdeye,
          ccxt,
          coingecko,
          mobula,
          moralis,
          rugcheck,
          solanaRpc,
          discoveryCache,
          defillama,
          etherscan,
          multicall,
        }),
    },
  ],
  exports: [
    AddressSnapshotService,
    SnapshotHistoryJanitorService,
    SnapshotHistoryRepository,
    DiscoveryCacheRepository,
    DiscoveryCacheService,
    DiscoveryCacheJanitorService,
  ],
})
export class SnapshotModule {}
