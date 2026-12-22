# Changelog — frontend

Manual changelog (see root `RELEASE-FLOW.md`). Version history starts from v1.0.0.

## [Unreleased]

### Changed

- **Dexter Placeholders Preview & Display Maps fusion (Master-Detail):**
  Replaced the separate `PlaceholdersSection` and `DisplayMapsSection` cards on
  `/dexter` with the unified `PlaceholdersPreviewSection`
  (`pages/dexter/placeholders-preview-section.tsx`) + `DisplayMapsPanel`
  (`pages/dexter/display-maps-panel.tsx`). Adds `usePlaceholdersPreview(command)`
  over `GET /api/dexter/placeholders/:command/preview` with automatic
  invalidation on resolved address-based `usePreviewTemplate` mutations and
  `DisplayMap` CRUD writes. Shows real output from the persisted DB snapshot in
  Telegram (`parseMarkdownV2`) or Raw MarkdownV2 mode, explicit empty markers
  for silent placeholders, `[All | Non-empty | Mapped]` pills, clickable map
  chips cross-filtering Display Maps, emerald `in snapshot` highlights, grouped
  `<select>` in `DisplayMapFormModal`, and client-side Display Map filtering
  (fixing 400 errors on match-value searches). Spec:
  `docs/superpowers/specs/2026-12-21-dexter-placeholders-preview-design.md`.

- **Dexter Live Editor UX reorganization (Option 1):**
  `LiveEditorSection` (`pages/dexter/live-editor-section.tsx`) now uses a
  2-column desktop layout (`lg:grid-cols-2`) with: (1) a global `<optgroup>`
  template picker (`useDexterTemplates()` without command filter) so templates
  from all commands (e.g. `bare` / `RickBurpBot`) stay visible without a prior
  command change, plus dirty-draft confirmation and a `Command` selector shown
  only in `Free draft` (hidden while linked, with read-only command badge); (2) an interactive `LivePlaceholderPalette`
  (`pages/dexter/live-placeholder-palette.tsx`, `dexter-live-ph-*` testids)
  with search filter, cursor-position insertion, used-key highlighting,
  native tooltips (`PlaceholderInfo.description?` + example), and inline
  unknown-placeholder warnings; (3) `LiveSaveModal`
  (`pages/dexter/live-save-modal.tsx`, opened via `Save…`) replacing the
  inline `Name` field with Overwrite (active-template warning) and Save as new
  (local duplicate hint, command picker, optional activate-after-save with safe
  retry) reusing the shared CRUD hooks. Pure helpers added to
  `dexter-template-helpers.ts` (`extractBodyPlaceholders`,
  `insertTextAtSelection`, `groupTemplatesByCommand`). Spec:
  `docs/superpowers/specs/2026-12-21-dexter-live-editor-ux-design.md`.

### Added

- **Formatters money unificados a las reglas dexter (dexter plan todo 70):**
  `formatUsd` (`shared/lib/format.ts`) reemplaza la regla 2-decimales por la
  money vigente de dexter (todos 64/65: compacto B/M/K a 1 decimal con ceros
  colgantes recortados, entero más cercano bajo 1000 — `2.5M`/`1.5B`/`55.7K`,
  `10.85`→`$11`; sin arrastre de unidad: `999960`→`$1000K`, `999.5`→`$1K`;
  signo preservado, `—` en null/NaN) y se agrega `formatPriceUsd` (todo 66:
  `<1` a 8 decimales fijos half-up con ceros recortados, fallback a 3 cifras
  significativas bajo 1e-8, `>=1` agrupado máx. 2 decimales, `$0` para cero).
  El duplicado `formatMc` (`entities/template/model/helpers.ts`) se elimina:
  `CallsTable` (`widgets/template-dashboard`) y el campo Price de token-detail
  ahora consumen `@/shared/lib`. Tests: nuevo `shared/lib/format.test.ts`
  (pins dexter 64/65/66, 9 tests) + `helpers.test.ts` sin `formatMc`. Suite
  completa 55 files / 559 tests verde, `tsc -b` + eslint limpios (evidencia
  `.omo/evidence/task-fe-frontend-money-vitest.log`).

- **Tail-degraded badge (dexter plan todo 41b):**
  `ResolvedTokenSnapshot` gains optional `degraded?` (backend always
  sets it, older shapes read full). `PreviewSection`
  (`dexter-preview-degraded`) + `LiveEditorSection`
  (`dexter-live-degraded-data`) badge tail-degraded cards `Partial
data` (amber, English per dexter page convention). Independent of
  the stale badge — a card can carry both. Tests: both section specs
  (badge + no-badge cases).

- **Stale-data disclosure badge (dexter plan todo 19b1):**
  `ResolvedTokenSnapshot` gains the serve-stale trio (`stale?`/
  `staleAsOf?`/`staleAgeMs?`, all optional — backend always sets
  them, older shapes stay fresh). `PreviewSection`
  (`dexter-preview-stale`) + `LiveEditorSection`
  (`dexter-live-stale-data`, distinct from the existing
  `dexter-live-stale` frozen-snapshot reload hint) badge stale
  replays `Stale data from X ago` via `formatStaleAge`
  (`dexter-template-helpers.ts`: `just now`/`Xm`/`Xh`/`Xd` rungs,
  as-of-date/generic fallbacks, English per dexter page
  convention). Fresh previews render no badge. Tests: helper unit
  spec + both section specs (badge + no-badge cases).

- Dexter template-management data layer (Wave 1 Lane A, no UI yet):
  new `entities/dexter/` slice (`model/types.ts`:
  `MessageTemplateView`/`DisplayMapView`/`PlaceholdersView`/
  `PreviewTemplateBody`/`PreviewTemplateOutput`, wire field `display`
  NOT `emoji`, derived key `{{chainDisplay}}`;
  `api/dexter-queries.ts` fetchers for templates CRUD + activate +
  preview, placeholders catalog, display-maps CRUD with `dexterKeys`
  factory; hooks `useDexterTemplates`/`useDexterTemplate`/
  `useCreateTemplate`/`useUpdateTemplate`/`useDeleteTemplate`/
  `useActivateTemplate` + `usePlaceholders`/`useDisplayMaps`/
  `useCreateDisplayMap`/`useUpdateDisplayMap`/`useDeleteDisplayMap` +
  `usePreviewTemplate` (mutation, no polling)) + `ENDPOINTS.dexter`
  template routes via `dexterPath` same-origin `/dexter-api` prefix
  (vite dev → `:4060`) + `/dexter-api/` nginx locations in BOTH confs
  (prefix stripped, lazy-DNS; staging upstream
  `onchain-bot-dexter-staging:4060` live, prod upstream
  `onchain-bot-dexter:4060` planned — prod 502s until dexter
  deploys). No page/widget consumes these hooks yet:
  template-management UI is pending (Lane B). Tests:
  `entities/dexter/api/dexter-queries.test.ts`.
  (feat/dexter-frontend)

- Dexter template-management UI (Wave 1 Lane B, consumes Lane A hooks,
  no entity changes): four sections below binding+scan on `/dexter`
  (`pages/dexter/`, `previewSeed: string | null` wiring in `index.tsx`):
  `TemplatesSection` (per-command CRUD + activate + "Vista previa"
  row action), `PreviewSection` (active/id/draft modes, `isPreviewUnresolved()`
  narrowing, copy + `truncado` badge), `PlaceholdersSection` (read-only
  catalog), `DisplayMapsSection` (CRUD) + tokenized MarkdownV2 renderer
  ( `shared/lib/render-markdown-v2.tsx`, React rebuild, never
  `dangerouslySetInnerHTML`, XSS-safe) + `dexter-template-helpers.ts`
  (command enum, timeframe hint, HttpError-to-English mapper).
  English strings, `dexter-*` testids, API-down empty states (never
  crashes). Tests: `e2e/dexter-templates.spec.ts` (6 tests con
  `/dexter-api/**` mockeados: list + activate, preview render,
  unresolved state, timeframe gating, placeholders + display-maps,
  API-down empty states).
  (feat/dexter-frontend)

- Dexter live template editor with frozen snapshot (Wave 1 follow-up,
  frontend lane; backend contract already live): new `LiveEditorSection`
  (`pages/dexter/live-editor-section.tsx`, wired below `PreviewSection`
  in `index.tsx`) — split Markdown textarea with `{{placeholders}}` on
  top + `RenderMarkdownV2` result below, address input + `Load data`
  button (one `{draft, address}` resolve via `usePreviewTemplate`,
  freezes the returned `token`), debounced keystroke re-renders
  (`LIVE_EDITOR_DEBOUNCE_MS` 400 ms) sending `{draft, token}` WITHOUT
  address through `previewDexterTemplate` (per-fire `AbortController`
  cancel + sequence-id stale discard; address/command edits invalidate
  the snapshot with a re-load hint); `placeholdersUsed` chips +
  `truncated` badge + unresolved states; English strings, `dexter-live-*`
  testids, no save button (drafts never persisted). Additive-only
  entity delta: TYPE-ONLY `ResolvedTokenSnapshot` mirror of backend
  `ResolvedToken` (required `address/chain/symbol`, rest
  optional/nullable, JSON-safe primitives) as `PreviewTemplateBody.token`
  (making `address` optional) + `PreviewResult.token`;
  `previewDexterTemplate(body, signal?)` forwards to `httpPost` (new
  optional signal param, backward compatible). Tests:
  `live-editor-section.test.tsx` (5 tests) + 2 mocked e2e cases in
  `dexter-templates.spec.ts` (load→type→stable render, stale-discard).
  (feat/dexter-frontend)

- Dexter live-editor save flow sharing the CRUD persistence (no
  duplication): extracted the create/edit modal from
  `TemplatesSection` into shared `TemplateFormModal`
  (`pages/dexter/template-form-modal.tsx`, same fields/validations/
  mutations, zero visible change); `LiveEditorSection` gains a template
  picker (`dexter-live-template-picker` over `useDexterTemplates(command)`
  — selecting loads body+command into the draft, `dexter-live-editing`
  state + Detach back to a free draft) and an explicit-only Save button
  (`dexter-live-save`: linked + name unchanged → `useUpdateTemplate`
  PATCH body, version++; free draft or renamed link →
  `useCreateTemplate` POST with the name input; 409/400 via
  `englishMutationError`, refresh via the hooks' existing global
  invalidation; no new validation logic, no autosave). English strings,
  `dexter-live-*` testids. Tests: `live-editor-section.test.tsx`
  (save-new/save-back/detach/rename/409) +
  `template-form-modal.test.tsx` (shared submit paths + raw-source
  no-duplication guard) + 3 mocked e2e in `dexter-templates.spec.ts`
  (save-as-new appears in list, save-back bumps version, detach).
  (feat/dexter-frontend)

- Dexter launchpad placeholders (Wave 1 Lane S, backend contract only,
  no local code on this branch): `{{launchpadText}}`/
  `{{launchpadTextLink}}`/`{{launchpadIcon}}`/`{{launchpadIconLink}}`
  in the dexter registry+renderer + DisplayMap `launchpad` dimension
  (data-layer/UI/e2e live on `feat/dexter-frontend`).
- New `FRONTEND.md` plain-language guide: describes every dashboard screen
  in non-technical words (what each screen is for, what it shows, what you
  can do there), with routes and data sources as the only technical detail.
  Docs only, no code change.
  (feat/mega-refactor-tramos)

- Docs split into `docs/frontend/*.md` (one file per screen, plus README
  index); `FRONTEND.md` is now a slim pointer. Docs only, no code change.
  (feat/mega-refactor-tramos)

### Changed

- Dexter templates without a visible version (owner decision: display
  without action = noise): the `v1/v2/...` badge is gone from template
  rows, the live-editor picker options, and the live-editor editing
  line; the `version` field stays in `MessageTemplateView`/hooks and in
  the backend (traceability via `templateUsed`). Tests updated
  (`templates-section.test.tsx`, `live-editor-section.test.tsx`,
  `e2e/dexter-templates.spec.ts`).
  (feat/dexter-frontend)

- Dexter page English pass (owner override of the repo's Spanish-UI
  convention — dexter page only): all user-visible strings in
  `pages/dexter/` translated to operator English (templates / preview /
  placeholders / display-maps sections, create/edit/delete/activate
  modals + confirms, 409/400 inline errors, empty / loading states,
  filter inputs, Yes/No badges, tooltips); `spanishMutationError`
  renamed to `englishMutationError` (+ all imports). Testids
  `dexter-*` unchanged. Tests updated (`templates-section.test.tsx`,
  `scan-search-modal.test.tsx`, `e2e/dexter-templates.spec.ts`).
  (feat/dexter-frontend)
- Scheduling app rename `scheduling-posts` → `publishing-queue` (no behaviour change): `SCHEDULING_POSTS_*` env/consts become `PUBLISHING_QUEUE_*`, `VITE_SCHEDULING_POSTS_URL` becomes `VITE_PUBLISHING_QUEUE_URL`. Proxy prefix `/scheduling-api`, routes and ports unchanged. (feat/feed-frontend)

- Manage Sessions moved into the Overview tab (breaking UI change):
  `widgets/feed-sessions/ui/manage-session-modal.tsx` deleted; its
  content (create form with name/template + validation, session list
  with activate/deactivate + delete behind confirms) now renders
  inline in the Overview tab as `SessionManagementPanel`
  (`session-management`, new file
  `widgets/feed-sessions/ui/session-management-panel.tsx`, FSD
  widget UI). The `Manage Sessions` button
  (`manage-session-button`) and the picker `＋ Create new session`
  entry are gone — creation/selection live in Overview. Behaviours
  kept: lowercase-live name + normalized id preview + duplicate guard,
  template-scoped create, delete confirms (session + template),
  template load/save/delete confirms. Unsaved guard extended:
  switching sessions (picker or Overview `session-select-*`) or tabs
  with a dirty `SessionWindow` draft asks first
  (`Discard unsaved session changes and switch sessions/tabs?`);
  creating selects the new session, deleting the selected one clears
  the selection, empty state renders the panel so the first session
  can be created without a modal. Barrel exports
  `SessionManagementPanel` instead of `ManageSessionModal`. Tests:
  `feed-sessions.test.tsx` 32/32 (no-manage-button, no-create-entry,
  Overview-inline management, duplicate guard, inline create, list
  delete confirm, select-guard, tab-guard) + `feed-page.test.tsx`
  sessions section (no Manage button, management renders) +
  Playwright `e2e/feed-sessions.spec.ts` 8/8 (Overview-inline
  management with `session-management-overview.png`, inline create
  selects it in the header via stateful POST mock). Full suite
  48 files / 479 tests green, `tsc -b` clean (evidence
  `.omo/evidence/manage-overview.log`).
  (feat/mega-refactor-tramos)

### Changed

- Keywords panel moved into the Session window (breaking UI change):
  `/feed` no longer renders the standalone keywords/blacklist CRUD
  (`KeywordsManager` barrel export kept as `@deprecated`, no page
  renders it). The sidebar Keywords section is a moved-notice
  (`keywords-moved-notice`) with an `Open Session → Keywords` button
  (`keywords-open-session`) that dispatches `open-session-keywords` —
  `FeedSessionsSection` (`id="publishing-sessions"`) listens and jumps
  to the Keywords tab. The tab now hosts the full UI scoped per
  session: preview tables (allowed filtered by session `keywordIds`,
  blocked by session sources, compound AND-groups) + full CRUD
  (`KeywordsSection` gains optional `filterIds`/`sessionName` with
  `session-keywords-scope`/`session-keywords-empty`;
  `BlacklistManager` gains optional `filterSourceIds`/`sessionName`
  with `session-blacklist-scope`, global + in-scope sources shown).
  Entity hooks and API contract untouched (CRUD still uses the
  `features/feed-publisher` hooks, preview the `entities/feed-session`
  hooks). Tests: `feed-page.test.tsx` moved-notice trio (no standalone
  CRUD, notice renders, event dispatched) + `llm-config.test.tsx`
  keyword-template binding now renders the moved `KeywordsSection`
  directly + `feed-sessions.test.tsx` 24/24 (scoped CRUD, scoped
  preview, session empty state) + Playwright `e2e/feed-sessions.spec.ts`
  7/7 (legacy `/feed-publisher/**` mocks added, moved-notice →
  keywords tab flow pinned). Full suite 48 files / 471 tests green,
  `tsc -b` clean (evidence `.omo/evidence/keywords-move.log`).
  (feat/mega-refactor-tramos)

### Changed

- KOL-add feature slice renamed to `add-kol-telegram` (name only, no
  behaviour change): moved via `git mv` to
  `src/features/add-kol-telegram/`; inside, client/hook/modal/barrel
  symbols gained the `Telegram` infix (`addKolTelegram`,
  `useAddKolTelegram`, `AddKolTelegramModal`, DOM ids
  `add-kol-telegram-kolId`). Sole caller `pages/kols/index.tsx`
  re-imported from `@/features/add-kol-telegram`. No i18n keys existed
  for this feature. Tests renamed alongside
  (`add-kol-telegram-client.test.ts`,
  `__tests__/add-kol-telegram-modal.test.tsx`).
  (feat/mega-refactor-tramos)

- Type rename `FeedMessageType` → `TelegramFeedMessageType` (type name only):
  literals `'kol' | 'crypto-news'` stay — backend/ingestion still emit
  them until the feed-tables migration
  (TODO feed-tables-migration: revisit the union then). Barrel
  `entities/feed` re-exports the new name; specs pin both literals.
  (feat/mega-refactor-tramos)

- `/profiles` merged into `/feed` as sessions (breaking UI change):
  `pages/profiles/ui/*` moved to `widgets/feed-sessions/ui/` (FSD:
  pages cannot import from other pages) and rendered at the top of
  `FeedPage` as `FeedSessionsSection`: sticky header
  `[Session: <name>]` (session picker + `template: <name>|Ad-hoc` +
  Manage Sessions button) + sticky tab menu
  (sources|keywords|queue|target|filters|llm) + recent with status
  badges. Legacy `/profiles` answers `<Navigate to="/feed" replace />`
  so old bookmarks keep working; nav drops the Profiles link (10 links
  left); `pages/profiles/index.tsx` is a deprecated redirect stub.
  User-facing labels renamed profiles→sessions/templates (entity layer
  `entities/profile`, hooks, testids aside, API contract untouched;
  session testids renamed `sessions-*`/`session-*`). Feed source filter
  select gains `aria-label="Filter by source"` (was positional
  `combobox[0]` in specs, now displaced by the session picker). Tests:
  `widgets/feed-sessions/__tests__/feed-sessions.test.tsx` (moved +
  renamed, + Ad-hoc/template-bound template-name cases) +
  `pages/feed/__tests__/feed-page.test.tsx` sessions section (header +
  template + tabs render, empty state; `@/entities/profile` mocked) +
  Playwright `e2e/feed-sessions.spec.ts` (renamed, 6 flows on `/feed` +
  redirect test + `feed-sessions.png` screenshot).
  (feat/mega-refactor-tramos)

### Added

- Session management window on `/feed` (P34-ter): the sessions header is
  now a `Session` dropdown (●/○ status per session + `＋ Create new
session` entry) opening ONE management window per session
  (`SessionWindow`: Overview|Sources|Keywords|Filters|LLM|Target — the old
  standalone queue tab folded into Overview as a queue summary + stats
  strip). Window name lowercases live and validates lowercase-dash
  (`isValidFeedSessionName`: digits ok, spaces never, only `-`); Save
  stays disabled while invalid. Overview target rows click through to
  the Target tab (bot+channel / thread-handle rows). Templates:
  empty-or-bound select + new-name field, save-as-new / overwrite /
  load / ×-delete, session delete + template overwrite/delete + template
  load-while-dirty + session switching-while-dirty all behind
  `window.confirm` guards. Save/Delete/Activate-Deactivate buttons on
  the window; per-tab Matching / Target-publish / LLM switches on every
  tab except Sources; Sources tab keeps global CRUD
  (`ManageFeedSourcesModal`) + per-session staged toggles (toggle flips
  the draft with a `staged` badge, one Save PATCHes
  `/feed-api/api/sessions/:id` — no per-toggle PATCH). Unsaved-changes
  guard also covers the header dropdown and the create entry. Tests:
  `feed-sessions.test.tsx` 22/22 (staged-save, confirms, template
  snapshot excludes session name/targets) + `feed-page.test.tsx`
  sessions section + Playwright `e2e/feed-sessions.spec.ts` 7/7 with
  `feed-sessions.png` / `session-window-sources.png` /
  `session-window-target.png` screenshots (evidence
  `.omo/evidence/session-window.log`). Full frontend suite 48 files /
  468 tests green, `tsc -b` clean.
  (feat/mega-refactor-tramos)

- Entity rename `entities/profile` → `entities/feed-session`
  (P34-quater, no API break): `FeedSessionView` / `FeedTemplateView` /
  `feedSessionKeys` / `fetchFeedSessions` + fetchers are the canonical
  names; every old `Profile*` type, key, fetcher and helper stays as an
  `@deprecated` alias in place. Hooks still named
  `useProfiles`/`useProfile*` (hook rename pending). All
  `@/entities/profile` imports moved to `@/entities/feed-session`.
  (feat/mega-refactor-tramos)

- Profiles UI on `/profiles` (Tramo 2, todo 16): publishing profiles are
  feed-publisher sessions (one tab = one session, P34) with content
  templates as creation-time starting points. Sticky header
  `[Profile: <name>]` (profile picker + Manage Profile button) + sticky
  tab menu (sources|keywords|queue|target|filters|llm). Manage Profile
  modal validates lowercase-dash names, previews the normalized id
  (dedup-friendly, mirrors backend `slugify`), loads a template or runs
  ad-hoc, and lists existing profiles with activate/deactivate/delete.
  Sources tab: global sources with per-profile toggles (toggles only).
  Keywords tab: paginated preview tables (allowed / blocked / compound
  AND-groups, 5 per page). Queue tab: session queue entries + stats
  strip. Target tab: telegram/threads bindings + matching/publishing/llm
  switches with canConsume/canPublish badges. Filters tab: per-source
  filter list with toggles + server-side preview with RAW/filtered badge.
  LLM tab: global llm config + pipeline flags mode. Recent messages show
  a 3-line clamp with per-message status badges from the new status
  endpoint (Not matched / Pending to publish / Blocked by … / Published
  / Failed / Not found) + a fixed scrollable details modal with reasons.
  Profile names render as React text (XSS-safe). Tests:
  `entities/profile/model/profile-helpers.test.ts` (normalize/validate/
  badge tones/pagination/compound split) +
  `pages/profiles/__tests__/profiles.test.tsx` (header/tabs/sticky/
  validation/XSS/badges/modal/keywords/llm/sources) + Playwright
  `e2e/profiles.spec.ts` (5 flows, `/feed-api/**` + `/ingestion-api/**`
  mocked). (feat/mega-refactor-tramos)

### Changed

- UI route renamed `/crypto-news` -> `/feed` (breaking UI change):
  nav label `News` -> `Feed`, page heading `Crypto News` -> `Feed`,
  legacy `/crypto-news` answers `<Navigate to="/feed" replace />` so old
  bookmarks keep working. Backend/API surface untouched on purpose:
  `type=crypto-news`, `/crypto-news/*` filter + publisher + scheduling
  prefixes, `['crypto-news', …]` query keys and `uploads/crypto-news/`
  paths stay as-is (backend contract, not UI route). E2E
  `feed-publisher.spec.ts` moved to `/feed` + new legacy-redirect test.
  (feat/mega-refactor-tramos)

- Deprecation sweep `crypto-news` in frontend (Tramo 2, todo 15,
  no behavior change): every remaining `crypto-news` ref carries an
  `@deprecated` header + new-path pointer (`/feed` newsroom,
  `/feed-publisher/*`, `/feed-filters/:id*`, `/scheduling-api/*`,
  `/feed-threads-publisher/*`): route shim in `app/router/routes.tsx`,
  `'crypto-news'` type pins (`useFeedSources` default, `FeedPage`,
  prompt-playground samples), `ENDPOINTS.feed.sources` legacy
  `?type=crypto-news`, `/crypto-news-scheduling/*` pins in
  `http-client.test.ts`, and `/crypto-news(-publisher)/*` guards in the
  threads suites. Acceptance
  `grep -rni "crypto.news\|crypto_news" apps/frontend/src | grep -vi "@deprecated\|CHANGELOG\|feed-" | wc -l`
  = 0; suite 48 files / 469 tests green, `tsc -b` clean. Removal at
  cutover T2-11. (feat/mega-refactor-tramos)

### Added

- Scanner search modal on `/dexter`: `ScanSearchModal`
  (`pages/dexter/scan-search-modal.tsx`) opened from the scanner search box
  (`dexter-open-modal`); dark blurred backdrop (`bg-black/70
backdrop-blur-sm`), centered panel (`role=dialog aria-modal`), focus trap
  (Tab cycles, autofocus on open, focus restored on close), Esc +
  backdrop-click + close-button dismiss. Recent searches section
  (`use-recent-scans`, `localStorage dexter:recent-scans:v1`, max 10, dedup
  by normalized query, clear-all button, click re-runs); results area reuses
  `ScanResultView` (FullScanCard/ChartCard, now in `scan-views.tsx` shared by
  page + modal; page hides inline results while the modal is open so testids
  never duplicate). Recent items render as React text (XSS-safe, no
  `dangerouslySetInnerHTML`). Tests: `scan-search-modal.test.tsx`
  (open/close/recent persist/dedup-cap/clear/XSS) + Playwright
  `e2e/scan-modal.spec.ts` (open → search → reopen shows recent).
  (feat/mega-refactor-tramos)

### Added

- Dexter bot binding UI on `/dexter`: gateway inventory list with
  Link-as-target / Unlink actions plus Create-from-env-token; binding is
  gateway-exclusive 1:1 (one bot serves one app, locked bots cannot bind).
  (feat/mega-refactor-tramos)

- Dev holdings risk badge + dump-alert wiring: `MarketDataSnapshotView`
  gains `devWallets[]` + `devPctSupply`; new `DevRiskBadge` (green <5% /
  yellow 5-15% / red >=15% / gray N/A, wallet tooltip) +
  `useDevDumpAlert` (threshold 15% wiring point for tracking alerts)
  rendered on `/tokens/:chain/:address` (`dev-dump-alert`) and `/dexter`
  full-scan (`dexter-dev-pct` + `dexter-dev-alert`). Null-safe N/A, never
  crashes. Test: `dev-risk-badge.test.tsx` (N/A + tones + pct).
  (feat/mega-refactor-tramos)

- Supply fields on the `/dexter` full-scan card: FDV (fetched but never
  displayed until now) + Total / Circulating / Max supply cards from the
  extended `MarketDataSnapshotView` (null → `—` glyph, never crashes).
  Failing-first: real-values + null-safe cases in `dexter.test.tsx`.
  (feat/mega-refactor-tramos)

- Bare-address Dexter scans: pasting a lone contract (or `/x <address>` / `/c <address>`) no longer shows the usage error. `detectChainForAddress` (`entities/market-data/model/helpers.ts`) auto-fills the chain by format (0x + 40 hex → ethereum, base58 32-44 chars → solana) with a `dexter-detected-chain` notice; bare EVM adds a `dexter-ambiguous-hint` naming every EVM alternative (explicit retry for base/bsc/arbitrum/polygon, never a silent guess); garbage single tokens stay a parse error with bare-aware usage guidance. Failing-first: bare solana + bare EVM + ambiguous + invalid cases in `dexter.test.tsx` + `helpers.test.ts`. (feat/mega-refactor-tramos)

- Tramo 3 todo 7 (C-UX-01) market-data dashboard: `/market-data` page (chain catalog + detect-chain probe, provider health/latency table, address lookup with kind badge, 12-field compat snapshot, batch lookup up to 50 with per-item errors) and `/dexter` page (Dexter `/x` full-scan and `/c` chart lookup over market-data HTTP, no bot token), both behind the same-origin `/market-data-api` proxy (vite dev → `:4000`, staging `:4001`, prod `:4002` via `MARKET_DATA_PROXY_TARGET`/`VITE_MARKET_DATA_URL`) with TanStack polling (chains 30s, providers 15s, lookups on-demand) and empty states on API down. Playwright `e2e/market-data.spec.ts` (7 tests). Prod/staging nginx locations added but flagged deploy follow-up (todo 8: upstream service not deployed yet). (feat/mega-refactor-tramos)

### Changed

- Tramo 3 todo 6 (R-4/G-18) legacy rename: `ENDPOINTS.enrichment` moved from `/token/market-data/*` to `/token/enrichment/*` (backend keeps a temporary 307 redirect for one version); new `endpoints-enrichment.test.ts` pins the new paths + asserts zero legacy paths. (feat/mega-refactor-tramos)

### Changed

- P41 API prefix migration (T2 todo 13 Fase 2): feed fetchers moved to new prefixes (`/feed-publisher/*`, `/feed-threads-publisher/*`, `/feed-filters/*`); per-channel `/crypto-news/sources/:channelId/filters` CRUD stays (P41 exclusion). Dev `vite.config.ts` + prod `nginx.conf` + staging `nginx.staging.conf` proxy old+new side by side with coherence (vite prefix set == nginx location set x env); `ops/backups` untouched. Old paths still served until cutover todo 11. (feat/mega-refactor-tramos)

### Added

- `/templates` route: per-template dashboard (source picker, calls, 5+5 ranking, 30D/7D/1D top callers, extended config, avatars) + Playwright e2e. (feat/mega-refactor-tramos)
- Feed-publisher control-plane wiring: queue stats strip (`GET /feed-api/api/queue/stats`), matching flags + `pipeline-mode` badge, LLM config over migrated paths, scheduling catalog over `/feed-api/api/scheduling/*`, threads 501 stub section, and the `/feed-api` dev proxy. (feat/mega-refactor-tramos)

### Changed

- Scheduling slice renamed `feed-ads` -> `feed-scheduling` (English naming). (feat/mega-refactor-tramos)

### Fixed

- Crypto-news sources pinned to `?type=crypto-news` (no longer list kol). (feat/mega-refactor-tramos)

### Note

- `/templates` works in dev only until `/kol-api` is mirrored in prod/staging nginx. (feat/mega-refactor-tramos)

## [1.2.0] - 2026-09-24

### Changed

- Newsroom pinned to `type=crypto-news` (+ prompt-playground). (PR #247)
- KOL page + sources read from the feed API. (PR #247)
- `nginx.staging.conf` twin upstream. (PR #247)

## [1.1.0] - 2026-09-16

### Added

- `/threads` page: keywords, per-channel content filters, queue + health + toggles, blocked list, LLM config, prompt templates, backed by `threads-publisher` hooks (10s polls, no bare query keys). (PR #227)

## [1.0.2] - 2026-09-15

### Added

- Browser tab title per environment (Dev / Stage / Prod Onchain Bot). (PR #217)

### Removed

- Matching health badge from the Queue section (Start/Stop buttons already convey state). (PR #217)

### Fixed

- Staging bundle no longer identifies as prod (`VITE_APP_ENV` baked at build). (PR #217)

## [1.0.1] - 2026-09-12

### Added

- Pipeline health status badge on crypto-news page showing real-time scheduler state (LOADING/UNKNOWN/ON-OFF) with 15-second polling. Never crashes on 404 (tolerates old backend). (PR #203)
- `useMatchingHealth` hook for consuming pipeline health API (`GET /crypto-news/matching/health`). (PR #203)

### Fixed

- Deprecated `matchingEnabled` field removed from LLM config types (backend no longer returns it). (PR #203)

## [1.0.0] - 2026-09-11

**Baseline release**: Version reset for consistency across monorepo. This is the first official release with all apps aligned at v1.0.0.

### Features

- React 18 + Vite 5 dashboard with Feature-Sliced Design architecture
- Real-time WebSocket updates for pipeline events
- Token explorer with canonical calls and market snapshots
- KOL management with reputation scoring and lifecycle controls
- Crypto-news hub with messages, queue, keywords, blacklist, and LLM config
- Crypto-news ads manager with staged media protocol
- Content filters UI with live preview
- Settings management with presets
- Call tracking with milestone notifications
- Comprehensive test coverage (23 spec files, Vitest)

### Architecture

- TanStack Query v5 for server state management
- Socket.IO client for real-time updates
- Direct ingestion-service integration for crypto-news data
- Tailwind CSS 3.4 utility-first styling
- React Router v6 with 6 routes
- Nginx production deployment with per-prefix proxying

### UI/UX

- Dark mode slate-950 theme
- Responsive layout with mobile support
- Live feed with 50-item ring buffer
- Pagination (client-side)
- Clickable URLs with Telegram entity formatting
- Link previews with OG image display
- Media lightbox with keyboard navigation
- Toast notifications for actions
