import { useEffect, useRef, useState } from 'react';
import {
  isPreviewUnresolved,
  previewDexterTemplate,
  useActivateTemplate,
  useCreateTemplate,
  useDexterTemplates,
  usePlaceholders,
  usePreviewTemplate,
  useUpdateTemplate,
  type MessageTemplateView,
  type PreviewTemplateOutput,
  type ResolvedTokenSnapshot,
} from '@/entities/dexter';
import { Badge, Button, Card } from '@/shared/ui';
import { RenderMarkdownV2 } from '@/shared/lib/render-markdown-v2';
import {
  DEXTER_COMMANDS,
  englishMutationError,
  extractBodyPlaceholders,
  formatStaleAge,
  groupTemplatesByCommand,
  insertTextAtSelection,
} from './dexter-template-helpers';
import { LivePlaceholderPalette } from './live-placeholder-palette';
import { LiveSaveModal } from './live-save-modal';

/** Keystroke idle time before re-rendering from the frozen snapshot. */
export const LIVE_EDITOR_DEBOUNCE_MS = 400;

const DEFAULT_DRAFT = '*{{symbol}}* | {{name}} — {{chain}}\n`{{address}}`';

interface FrozenSnapshot {
  readonly token: ResolvedTokenSnapshot;
  readonly address: string;
  readonly command: string;
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

/**
 * Live template editor (separate from `PreviewSection` by design: that
 * section owns the one-shot active/id/draft modes + seed wiring, while
 * this one owns the snapshot lifecycle — resolve once, re-render on
 * every keystroke without re-resolving).
 *
 * Layout: 2 columns on desktop (`lg:grid-cols-2`).
 * - Left column: global `<optgroup>` Template picker (no command filter
 *   so templates across every command stay visible), Command selector
 *   shown only in `Free draft` (hidden while editing a linked template,
 *   whose command is immutable and displayed read-only), interactive
 *   `LivePlaceholderPalette`, and Draft textarea with unknown-placeholder
 *   warnings.
 * - Right column: contract address loader + frozen snapshot banner +
 *   live Telegram preview (`RenderMarkdownV2`).
 *
 * Save reuses the shared CRUD mutations (`useCreateTemplate` /
 * `useUpdateTemplate` / `useActivateTemplate`) instantiated here and
 * passed into `LiveSaveModal` (never raw fetchers, never duplicated).
 */
export function LiveEditorSection() {
  const [command, setCommand] = useState<string>('ca');
  const [bodyText, setBodyText] = useState(DEFAULT_DRAFT);
  const [addressInput, setAddressInput] = useState('');
  const [snapshot, setSnapshot] = useState<FrozenSnapshot | null>(null);
  const [liveResult, setLiveResult] = useState<
    PreviewTemplateOutput | undefined
  >(undefined);
  const [liveErrorText, setLiveErrorText] = useState<string | null>(null);
  const [livePending, setLivePending] = useState(false);

  const resolve = usePreviewTemplate();

  // Global template catalog (all commands) + per-command placeholders.
  const templateList = useDexterTemplates();
  const createTemplate = useCreateTemplate();
  const updateTemplate = useUpdateTemplate();
  const activateTemplate = useActivateTemplate();
  const [linkedId, setLinkedId] = useState<string | null>(null);
  const [saveModalOpen, setSaveModalOpen] = useState(false);

  const allTemplates: ReadonlyArray<MessageTemplateView> = Array.isArray(
    templateList.data,
  )
    ? templateList.data
    : [];
  const groupedTemplates = groupTemplatesByCommand(allTemplates);
  const linked: MessageTemplateView | null =
    linkedId !== null
      ? (allTemplates.find((t) => t.id === linkedId) ?? null)
      : null;
  const effectiveCommand = linked !== null ? linked.command : command;
  const placeholdersQuery = usePlaceholders(effectiveCommand);
  const placeholderRows = Array.isArray(placeholdersQuery.data?.placeholders)
    ? placeholdersQuery.data.placeholders
    : [];
  const isDirty =
    linked !== null
      ? bodyText !== linked.bodyMarkdown
      : bodyText !== DEFAULT_DRAFT && bodyText.trim() !== '';

  const draftKeys = extractBodyPlaceholders(bodyText);
  const usedKeysSet = new Set(draftKeys);
  const knownKeySet = new Set(placeholderRows.map((p) => p.key));
  const unknownDraftKeys =
    !placeholdersQuery.isPending &&
    !placeholdersQuery.isError &&
    placeholderRows.length > 0
      ? draftKeys.filter((k) => !knownKeySet.has(k))
      : [];

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const pickTemplate = (id: string) => {
    if (id === (linked?.id ?? '')) return;
    if (
      isDirty &&
      !window.confirm('Discard unsaved draft changes and switch template?')
    ) {
      return;
    }
    createTemplate.reset();
    updateTemplate.reset();
    activateTemplate.reset();
    if (id === '') {
      setLinkedId(null);
      setBodyText(DEFAULT_DRAFT);
      return;
    }
    const target = allTemplates.find((t) => t.id === id);
    if (!target) return;
    setLinkedId(target.id);
    setCommand(target.command);
    setBodyText(target.bodyMarkdown);
  };

  const detach = () => {
    createTemplate.reset();
    updateTemplate.reset();
    activateTemplate.reset();
    setLinkedId(null);
  };

  const handleInsertPlaceholder = (key: string) => {
    const el = textareaRef.current;
    const { nextText, nextCursor } = insertTextAtSelection(
      bodyText,
      `{{${key}}}`,
      el?.selectionStart,
      el?.selectionEnd,
    );
    setBodyText(nextText);
    window.requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const handleSaved = (saved: MessageTemplateView) => {
    setLinkedId(saved.id);
    setCommand(saved.command);
    setBodyText(saved.bodyMarkdown);
  };

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  const cancelInFlight = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    abortRef.current?.abort();
    abortRef.current = null;
  };

  // Teardown only: cancel the debounce + abort any in-flight re-render.
  useEffect(() => cancelInFlight, []);

  const trimmedAddress = addressInput.trim();
  const snapshotStale =
    snapshot !== null &&
    (trimmedAddress !== snapshot.address ||
      effectiveCommand !== snapshot.command);

  // Re-render from the frozen snapshot on every keystroke (debounced).
  useEffect(() => {
    if (snapshot === null || snapshotStale) {
      setLivePending(false);
      return;
    }
    setLivePending(true);
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = seqRef.current + 1;
      seqRef.current = seq;
      const frozen = snapshot;
      void previewDexterTemplate(
        {
          draft: { command: frozen.command, bodyMarkdown: bodyText },
          token: frozen.token,
        },
        controller.signal,
      ).then(
        (output) => {
          if (seqRef.current !== seq) return;
          abortRef.current = null;
          setLivePending(false);
          setLiveErrorText(null);
          setLiveResult(output);
        },
        (err: unknown) => {
          if (seqRef.current !== seq || isAbortError(err)) return;
          abortRef.current = null;
          setLivePending(false);
          setLiveErrorText(englishMutationError(err));
        },
      );
    }, LIVE_EDITOR_DEBOUNCE_MS);
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [bodyText, snapshot, snapshotStale]);

  const load = () => {
    if (trimmedAddress === '' || resolve.isPending) return;
    cancelInFlight();
    seqRef.current += 1;
    setSnapshot(null);
    setLiveErrorText(null);
    void resolve
      .mutateAsync({
        draft: { command: effectiveCommand, bodyMarkdown: bodyText },
        address: trimmedAddress,
      })
      .then(
        (output) => {
          setLiveResult(output);
          if (!isPreviewUnresolved(output) && output.token !== undefined) {
            setSnapshot({
              token: output.token,
              address: trimmedAddress,
              command: effectiveCommand,
            });
          }
        },
        () => {
          setLiveResult(undefined);
        },
      );
  };

  const errorText = resolve.isError
    ? englishMutationError(resolve.error)
    : liveErrorText;
  const unresolved =
    liveResult !== undefined && isPreviewUnresolved(liveResult);

  return (
    <Card>
      <div data-testid="dexter-live-section">
        <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-100">Live editor</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Load token data once, then type — the preview re-renders from the
              frozen snapshot without re-resolving.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {linked !== null && (
              <>
                <span
                  data-testid="dexter-live-editing"
                  className="text-xs text-slate-300"
                >
                  {`Editing ${linked.name}${isDirty ? ' · Unsaved' : ''}`}
                </span>
                <span data-testid="dexter-live-linked-command">
                  <Badge tone="gray">{linked.command}</Badge>
                </span>
              </>
            )}
            {linked !== null && (
              <Button
                size="sm"
                variant="secondary"
                data-testid="dexter-live-detach"
                onClick={detach}
              >
                Detach
              </Button>
            )}
            <Button
              size="sm"
              data-testid="dexter-live-save"
              disabled={bodyText.trim() === ''}
              onClick={() => setSaveModalOpen(true)}
            >
              Save…
            </Button>
          </div>
        </div>

        <div className="grid gap-4 mt-3 lg:grid-cols-2">
          {/* Left column: Template (→ Command in Free draft) → Placeholders → Draft */}
          <div className="space-y-3 min-w-0">
            <div
              className={
                linked === null ? 'grid gap-2 sm:grid-cols-3' : 'grid gap-2'
              }
            >
              <label
                className={
                  linked === null
                    ? 'block text-xs text-slate-400 sm:col-span-2'
                    : 'block text-xs text-slate-400'
                }
              >
                Template
                <select
                  data-testid="dexter-live-template-picker"
                  className="mt-1 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100"
                  value={linked?.id ?? ''}
                  onChange={(e) => pickTemplate(e.target.value)}
                >
                  <option value="">Free draft</option>
                  {groupedTemplates.map((group) => (
                    <optgroup key={group.command} label={group.command}>
                      {group.items.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                          {t.isActive ? ' (active)' : ''}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>

              {linked === null && (
                <label className="block text-xs text-slate-400">
                  Command
                  <select
                    data-testid="dexter-live-command"
                    className="mt-1 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100"
                    value={command}
                    onChange={(e) => setCommand(e.target.value)}
                  >
                    {DEXTER_COMMANDS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <LivePlaceholderPalette
              command={effectiveCommand}
              placeholders={placeholderRows}
              isPending={placeholdersQuery.isPending}
              isError={placeholdersQuery.isError}
              usedKeys={usedKeysSet}
              onInsert={handleInsertPlaceholder}
            />

            <label className="block text-xs text-slate-400">
              Draft (Markdown with {'{{placeholders}}'})
              <textarea
                ref={textareaRef}
                data-testid="dexter-live-editor"
                className="mt-1 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-sm font-mono text-slate-100"
                rows={8}
                value={bodyText}
                onChange={(e) => setBodyText(e.target.value)}
              />
            </label>

            {unknownDraftKeys.length > 0 && (
              <div
                data-testid="dexter-live-unknown-placeholders"
                className="text-xs text-amber-300"
              >
                {`Unknown placeholder(s) for ${effectiveCommand}: ${unknownDraftKeys.map((k) => `{{${k}}}`).join(', ')}`}
              </div>
            )}
          </div>

          {/* Right column: Token snapshot + live Telegram preview */}
          <div className="space-y-3 min-w-0">
            <div className="flex flex-wrap items-end gap-2">
              <label className="block flex-1 min-w-[180px] text-xs text-slate-400">
                Address
                <input
                  data-testid="dexter-live-address"
                  className="mt-1 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-sm font-mono text-slate-100"
                  placeholder="Solana or EVM address"
                  value={addressInput}
                  onChange={(e) => setAddressInput(e.target.value)}
                />
              </label>
              <Button
                size="sm"
                data-testid="dexter-live-load"
                disabled={trimmedAddress === '' || resolve.isPending}
                onClick={load}
              >
                {resolve.isPending ? 'Loading…' : 'Load data'}
              </Button>
            </div>

            {snapshot !== null && !snapshotStale && (
              <div
                data-testid="dexter-live-frozen"
                className="text-xs text-emerald-400"
              >
                {`Frozen snapshot: ${snapshot.token.symbol} (${snapshot.token.chain})`}
              </div>
            )}

            {snapshotStale && (
              <div
                data-testid="dexter-live-stale"
                className="text-xs text-amber-300"
              >
                Inputs changed — press Load data for a fresh snapshot.
              </div>
            )}

            {errorText !== null && (
              <div
                data-testid="dexter-live-error"
                className="text-xs text-red-400"
              >
                {errorText}
              </div>
            )}

            {livePending && (
              <div
                data-testid="dexter-live-loading"
                className="text-xs text-slate-500"
              >
                Rendering…
              </div>
            )}

            {liveResult === undefined && !livePending && errorText === null && (
              <div
                data-testid="dexter-live-idle"
                className="bg-slate-950/60 border border-dashed border-slate-800 rounded p-4 text-xs text-slate-500"
              >
                Load a contract address above to freeze a token snapshot and
                preview live as you type.
              </div>
            )}

            {liveResult !== undefined && !unresolved && (
              <div data-testid="dexter-live-result" className="space-y-2">
                <div className="bg-slate-950 border border-slate-800 rounded p-3 text-sm text-slate-200">
                  <RenderMarkdownV2 body={liveResult.text} />
                </div>
                <div
                  data-testid="dexter-live-placeholders"
                  className="flex flex-wrap items-center gap-2"
                >
                  {liveResult.token?.stale === true && (
                    <span data-testid="dexter-live-stale-data">
                      <Badge tone="yellow">
                        {`Stale data from ${formatStaleAge(liveResult.token.staleAgeMs, liveResult.token.staleAsOf)}`}
                      </Badge>
                    </span>
                  )}
                  {liveResult.token?.degraded === true && (
                    <span data-testid="dexter-live-degraded-data">
                      <Badge tone="amber">Partial data</Badge>
                    </span>
                  )}
                  {liveResult.truncated && (
                    <span data-testid="dexter-live-truncated">
                      <Badge tone="yellow">truncated</Badge>
                    </span>
                  )}
                  {liveResult.placeholdersUsed.map((key) => (
                    <Badge key={key} tone="blue">
                      {key}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {liveResult !== undefined && unresolved && (
              <div
                data-testid="dexter-live-unresolved"
                className="text-xs text-amber-300 space-y-1"
              >
                <div>
                  {liveResult.pending === true
                    ? `Token data pending for ${liveResult.address} — retry shortly`
                    : `No resolution for ${liveResult.address}: ${liveResult.error}`}
                </div>
                {(liveResult.candidates ?? []).length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {(liveResult.candidates ?? []).map((c) => (
                      <Badge key={c} tone="amber">
                        {c}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {saveModalOpen && (
        <LiveSaveModal
          isOpen
          onClose={() => setSaveModalOpen(false)}
          editorCommand={effectiveCommand}
          bodyMarkdown={bodyText}
          allTemplates={allTemplates}
          linkedTemplate={linked}
          createMutation={createTemplate}
          updateMutation={updateTemplate}
          activateMutation={activateTemplate}
          onSaved={handleSaved}
        />
      )}
    </Card>
  );
}
