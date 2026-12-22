# Dexter Live Editor UX Reorganization (Option 1) — Implementation Plan

> **Goal:** Reorganize `LiveEditorSection` on `/dexter` into a 2-column layout with a global `<optgroup>` template picker, `Command` selector visible only in `Free draft` (read-only badge when linked), interactive `LivePlaceholderPalette`, and explicit `LiveSaveModal` (overwrite / save-as-new / optional activate with safe retry).

**Spec:** `docs/superpowers/specs/2026-12-21-dexter-live-editor-ux-design.md`
**Tech Stack:** React 18, TypeScript, Tailwind CSS, TanStack Query, Vitest + Testing Library, Playwright.

## Tasks

- [x] **Task 1: Spec & Plan docs** — save approved design spec and plan summary.
- [x] **Task 2: Entity type + pure helpers (TDD)** — add optional `description?: string` to `PlaceholderInfo`; add unit tests and implementations for `extractBodyPlaceholders`, `insertTextAtSelection`, and `groupTemplatesByCommand` in `dexter-template-helpers.ts`.
- [x] **Task 3: `LivePlaceholderPalette`** — create `apps/frontend/src/pages/dexter/live-placeholder-palette.tsx` with search filter, used-key highlighting, `onMouseDown` focus preservation, native `title` tooltips, and loading/empty/no-match states.
- [x] **Task 4: `LiveSaveModal`** — create `apps/frontend/src/pages/dexter/live-save-modal.tsx` with overwrite (including active warning) and save-as-new (duplicate hint, command picker, optional activate with safe retry) modes reusing passed-in CRUD hooks.
- [x] **Task 5: `LiveEditorSection` + unit & E2E tests** — reorganize `live-editor-section.tsx` into 2-column layout preserving all snapshot/debounce/abort/stale/degraded contracts and raw-source invariants; update `live-editor-section.test.tsx` and `apps/frontend/e2e/dexter-templates.spec.ts`.
- [x] **Task 6: Scoped docs & verification** — update `apps/frontend/AGENTS.md` and `apps/frontend/CHANGELOG.md`; verify `npm run test:frontend`, `tsc --noEmit`, `npm run lint:frontend`, Playwright E2E `dexter-templates.spec.ts`, and `npm run docs:check`.
