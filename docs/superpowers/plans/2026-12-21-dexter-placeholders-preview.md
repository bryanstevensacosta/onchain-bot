# Dexter Placeholders Preview & Display Maps Fusion — Implementation Plan

> **Goal:** Persist the latest resolved `ResolvedToken` preview snapshot in `dexter_db`, serve live on-read per-placeholder previews via `GET /api/dexter/placeholders/:command/preview`, and fuse `PlaceholdersSection` + `DisplayMapsSection` into a connected Master-Detail `PlaceholdersPreviewSection` on `/dexter`.

**Spec:** `docs/superpowers/specs/2026-12-21-dexter-placeholders-preview-design.md`
**Tech Stack:** NestJS 11, TypeORM 0.3, PostgreSQL (`dexter_db`), Jest, React 18, TypeScript, Tailwind CSS, TanStack Query v5, Vitest + Testing Library, Playwright.

## Tasks

- [x] **Task 1: Spec & Plan docs** — persist approved spec and post-review plan.
- [ ] **Task 2: Backend `PreviewSnapshot` persistence + migration** — entity, port, InMemory & TypeORM repos, migration `1791700000000-CreateDexterPreviewSnapshots.ts`, relative import in `entities.ts`, assertion in `database.module.spec.ts`.
- [ ] **Task 3: Persist snapshot in `PreviewTemplateUseCase`** — optional 5th constructor param, best-effort `await saveLatest(...)` only on resolved `address` requests, never on `{ draft, token }` or unresolved shapes.
- [ ] **Task 4: `resolvePlaceholderValue()`, `GET :command/preview` & `DexterModule` wiring** — intact value helper on `TemplateRendererService`, explicit `@Optional() @Inject(...)` without `| null` in `PlaceholdersController`, DI unit test, full backend test suite + `tsc --noEmit`.
- [ ] **Task 5: Apply migration to local `dexter_db` & smoke test PM2 `dexter`**.
- [ ] **Task 6: Frontend entity layer** — `ENDPOINTS`, types, fetcher, `usePlaceholdersPreview`, reactive invalidations from `usePreviewTemplate` and Display Map mutations.
- [ ] **Task 7: Frontend Master-Detail `PlaceholdersPreviewSection` + `DisplayMapsPanel` + unit & E2E tests**.
- [ ] **Task 8: Scoped docs (`AGENTS.md` / `CHANGELOG.md`) & full verification**.
