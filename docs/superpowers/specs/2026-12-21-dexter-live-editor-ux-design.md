# Dexter Live Editor UX Reorganization (Option 1) — Design Spec

**Date:** 2026-12-21
**Branch:** `dev`
**Status:** Approved by user

## Why

The current `LiveEditorSection` (`apps/frontend/src/pages/dexter/live-editor-section.tsx`) filters the `Template` selector by the currently selected `Command` (default `ca`). Because of this, templates belonging to other commands — such as `RickBurpBot` under `bare` — appear hidden until the operator manually switches `Command` first. In addition, the inline `Name (for save as new)` input is permanently visible even when editing existing templates, and the `Placeholders` reference lives far below in a separate 62-row table.

## Goals

1. **Global template picker first:** show all templates across all commands grouped by `<optgroup>` (`ca`, `x`, `z`, `c`, `cc`, `bare`) via `useDexterTemplates()` (no command filter). Selecting a template loads its `bodyMarkdown` and syncs `command`.
2. **Command selector only in `Free draft`:** visible alongside `Template` only when editing a free draft (or after `Detach`, pre-set to the detached template's command). Hidden while a template is linked — `Template` expands to full width and the linked command is shown read-only as a badge (`dexter-live-linked-command`) and in `Placeholders (<command>)`. Cross-command cloning works via `Save…` → `Save as new` or `Detach` → change `Command`.
3. **Interactive placeholder toolbar above the draft:** `LivePlaceholderPalette` provides a search input, clickable `{{key}}` chips that insert at the textarea cursor/selection, highlighted used chips, native `title` tooltips with backend `description` + `example` + `type`/`nullable`, and an inline warning below the textarea for unknown `{{keys}}` against the selected command.
4. **Explicit `Save…` modal (`LiveSaveModal`):** remove the inline `Name` field and open a modal with two explicit modes:
   - **Overwrite existing template** in the current command (preselected when linked to a same-command template; amber warning when the target template is active).
   - **Save as new template** (preselected for free drafts or cross-command clones; local duplicate-name detection, command selector, and optional `"Activate immediately for <command> after saving"` checkbox with safe retry if `create` succeeds and `activate` fails).
5. **Two-column desktop layout (`lg:grid-cols-2`):** construction controls on the left (`Template`, `Command`, `Placeholders`, `Draft`) and frozen-snapshot loading + live Telegram preview on the right. Stacks vertically on narrow screens.

## Non-Goals (Out of Scope)

- Backend API or database changes (existing `GET /api/dexter/templates` and `GET /api/dexter/placeholders/:command` already provide all required data).
- Changes to `TemplatesSection`, `PreviewSection`, `PlaceholdersSection` (kept on `/dexter` to preserve existing E2E contract), or `DisplayMapsSection`.
- Timeframe selector inside the live editor, recent-scan chips, or placeholder category tabs.

## Invariants & Constraints (Verified Gap Check)

1. **100% English UI copy on `/dexter`** (`apps/frontend/AGENTS.md:117`).
2. **Never display template `version` anywhere in the UI** (`apps/frontend/AGENTS.md:117` and `apps/frontend/e2e/dexter-templates.spec.ts:499` asserting `not.toContainText('(v')`).
3. **Raw-source CRUD contract** (`apps/frontend/src/pages/dexter/template-form-modal.test.tsx:107-115`): `live-editor-section.tsx` must reference `useCreateTemplate` and `useUpdateTemplate`, must not reference `httpPost`, `httpPatch`, `createDexterTemplate`, `updateDexterTemplate`, or `function TemplateFormModal`. All three mutations (`useCreateTemplate`, `useUpdateTemplate`, `useActivateTemplate`) are instantiated in `LiveEditorSection` and passed to `LiveSaveModal`.
4. **Defensive `Array.isArray` guards** around `templateList.data` and `placeholdersQuery.data?.placeholders` so tests stubbing `{}` responses (e.g. `dexter.test.tsx`) never crash.
5. **Distinct testids:** placeholder palette uses `dexter-live-ph-*` (never `dexter-placeholders-*`, which belong to `PlaceholdersSection`). Stale-replay badge remains `dexter-live-stale-data`, distinct from frozen-snapshot reload hint `dexter-live-stale`.
6. **ESLint/Prettier:** zero `any`, single quotes, trailing commas (`all`).

## Builder Decisions

- Native `window.confirm` guards switching templates when `isDirty` is true.
- `LiveSaveModal` mounts conditionally (`{saveModalOpen && <LiveSaveModal ... />}`) so every open starts from clean derived state without `useEffect` resets.
- `"Activate immediately"` defaults to unchecked.
- Editing indicator formats as `Editing <name>` (or `Editing <name> · Unsaved` when modified), with no version text.

## Approaches Considered

- **Option 1 (Selected):** Refactor `LiveEditorSection` only with new child components (`LivePlaceholderPalette`, `LiveSaveModal`) and pure helpers. Lowest risk, preserves all sibling sections and E2E tests.
- **Option 2 (Deferred):** Unified `/dexter` page (add `"Edit in Live"` button in `TemplatesSection`, connect recent scans, remove `PlaceholdersSection`). Higher blast radius across multiple sections and E2E specs.
