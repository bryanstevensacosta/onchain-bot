# Dexter Placeholders Preview & Display Maps Fusion — Design Spec

**Date:** 2026-12-21
**Branch:** `dev`
**Status:** Approved by user (post-review amendments included)

## Why

Today on `/dexter`:

1. `PlaceholdersSection` only displays static `example` strings, so operators cannot see what each `{{placeholder}}` actually rendered from the latest `Load data` token lookup.
2. `DisplayMapsSection` sits separately below it with a free-text `placeholderKey` filter that triggers 400 errors when searching by `matchValue` (e.g. `solana` or `pump-fun`) and offers no visual link to the placeholders affected by each dimension.

## Goals

1. **Persist the latest resolved preview token in Postgres (`dexter_db`):** singleton table `dexter_preview_snapshots` (`id = 'latest'`, `token JSONB`, `address`, `chain`, `symbol`, `timeframe`, `updatedAt`). Written on successful address-based `POST /api/dexter/templates/preview` (`Load data` or `Generate preview`), never on `{ draft, token }` keystrokes or unresolved outcomes (`not-found`, `ambiguous`, `invalid`, `pending`).
2. **Evaluate all 62/63 placeholders on-read:** additive endpoint `GET /api/dexter/placeholders/:command/preview` using `TemplateRendererService.resolvePlaceholderValue(key, values, command)` (intact values without `cleanupDanglingSeparators` stripping leading `@` or `\n\n`) against the persisted `ResolvedToken` and live `DisplayResolverService` cache.
3. **Replace static `Example` with real preview output + `[Telegram | Raw]` toggle:**
   - Default **Telegram** view renders via `parseMarkdownV2(...)` (never `<RenderMarkdownV2 />`, avoiding 62 duplicate `dexter-markdown-render` testids).
   - **Raw** view displays exact MarkdownV2 emitted by the renderer.
   - Silent `""` on an existing snapshot shows `— (empty for $<SYMBOL>)` with the static `example` in a tooltip.
   - Missing snapshot (`snapshot === null`) shows guidance banner and falls back to static `example` labeled `example`.
4. **Master-Detail unified card (`PlaceholdersPreviewSection`, `lg:grid-cols-12`):**
   - Left (`lg:col-span-8`): independent-scroll table (`max-h-[34rem] overflow-y-auto`, sticky `<thead>`), `[All | Non-empty | Mapped]` filter pills, clickable map chips on the 12 mapped placeholders.
   - Right (`lg:col-span-4`): `DisplayMapsPanel` with client-side filtering across dimension pills (`All`, `chain`, `launchpad`, `launchpadName`) + free-text search (`matchValue`, `display`, `placeholderKey`), emerald `in snapshot` highlight for rows matching the persisted token's `chain` or `launchpad.id`, and grouped `<select>` in `DisplayMapFormModal`.
5. **Automatic reactive invalidation:** resolved address-based `usePreviewTemplate` calls and `DisplayMap` CRUD mutations invalidate `dexterKeys.placeholdersPreviewAll`.

## Exact DisplayMap → Placeholder Dependency Map

- `chain`: `chainDisplay`, `headerIcon`
- `launchpad`: `headerIcon`, `launchpadIcon`, `launchpadIconLink`
- `launchpadName`: `launchpadText`, `launchpadTextLink`, `launchpadIconLink`, `headerIcon`, `curveRow`, `venue`, `venueTech`, `venueLine`, `venueSuffix`, `venueSuffixShort`

## Review Amendments

1. `resolvePlaceholderValue()` on `TemplateRendererService` returns intact values (no `cleanupDanglingSeparators`).
2. Explicit `@Optional() @Inject(...)` without `| null` union in `PlaceholdersController` to avoid `emitDecoratorMetadata` emitting `Object`.
3. `parseMarkdownV2()` inside table cells instead of `<RenderMarkdownV2 />`.
4. `PreviewSnapshotOrmEntity` assertion added to `database.module.spec.ts`.
5. Independent scrolling panes + `[All | Non-empty | Mapped]` filter pills.
6. Client-side filtering in `DisplayMapsPanel` (fixes 400 when searching match values).

## Global Invariants

- Dual persistence: `DATABASE_ENABLED=false` → `InMemoryPreviewSnapshotRepository`; `DATABASE_ENABLED=true` → `TypeOrmPreviewSnapshotRepository` + migration `1791700000000-CreateDexterPreviewSnapshots.ts`.
- Relative imports ONLY in `apps/dexter-onchain-bot/src/shared/database/entities.ts`.
- Zero-send guard: `preview-template.use-case.ts`, `template-preview.controller.ts`, and `placeholders.controller.ts` must never mention `TelegramBotClient` or `sendMessage`.
- Best-effort `await saveLatest(...)` inside `try/catch` before returning HTTP response.
- 100% English UI on `/dexter`, zero `any`, defensive `Array.isArray(...)` guards, backward-compatible `data-testid`s visible on initial render.
