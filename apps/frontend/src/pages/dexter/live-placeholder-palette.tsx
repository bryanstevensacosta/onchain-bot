import { useState } from 'react';
import type { PlaceholderInfo } from '@/entities/dexter';
import { Badge } from '@/shared/ui';

export interface LivePlaceholderPaletteProps {
  readonly command: string;
  readonly placeholders: ReadonlyArray<PlaceholderInfo>;
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly usedKeys: ReadonlySet<string>;
  readonly onInsert: (key: string) => void;
}

/**
 * Compact searchable placeholder palette for `LiveEditorSection`.
 * Click inserts `{{key}}` at the draft textarea cursor while preserving
 * selection via `onMouseDown` preventDefault.
 */
export function LivePlaceholderPalette({
  command,
  placeholders,
  isPending,
  isError,
  usedKeys,
  onInsert,
}: LivePlaceholderPaletteProps) {
  const [filter, setFilter] = useState('');
  const needle = filter.trim().toLowerCase();
  const filtered =
    needle === ''
      ? placeholders
      : placeholders.filter(
          (p) =>
            p.key.toLowerCase().includes(needle) ||
            (p.description ?? '').toLowerCase().includes(needle),
        );

  return (
    <div className="space-y-1.5" data-testid="dexter-live-ph-palette">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs text-slate-400">
          <span>Placeholders ({command})</span>
          {!isPending && !isError && placeholders.length > 0 && (
            <Badge tone="gray">{String(placeholders.length)}</Badge>
          )}
        </div>
        <input
          type="search"
          data-testid="dexter-live-ph-filter"
          className="w-44 bg-slate-900 border border-slate-700 rounded px-2 py-0.5 text-xs font-mono text-slate-100 placeholder:text-slate-500"
          placeholder="Filter placeholders…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>

      {isPending && (
        <div
          data-testid="dexter-live-ph-loading"
          className="text-xs text-slate-500"
        >
          Loading…
        </div>
      )}

      {!isPending && (isError || placeholders.length === 0) && (
        <div
          data-testid="dexter-live-ph-empty"
          className="text-xs text-slate-500"
        >
          Placeholders unavailable
        </div>
      )}

      {!isPending &&
        !isError &&
        placeholders.length > 0 &&
        filtered.length === 0 && (
          <div
            data-testid="dexter-live-ph-no-match"
            className="text-xs text-slate-500"
          >
            No matching placeholders
          </div>
        )}

      {!isPending && !isError && filtered.length > 0 && (
        <div
          data-testid="dexter-live-ph-list"
          className="max-h-28 overflow-y-auto flex flex-wrap gap-1 p-1.5 bg-slate-950 border border-slate-800 rounded"
        >
          {filtered.map((p) => {
            const isUsed = usedKeys.has(p.key);
            const title = [
              p.description,
              p.example !== '' ? `Example: ${p.example}` : '',
              `Type: ${p.type}${p.nullable ? ' (nullable)' : ''}`,
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <button
                key={p.key}
                type="button"
                data-testid={`dexter-live-ph-chip-${p.key}`}
                title={title}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onInsert(p.key)}
                className={
                  isUsed
                    ? 'px-1.5 py-0.5 rounded border text-xs font-mono cursor-pointer border-blue-500/70 bg-blue-950/60 text-blue-200 hover:border-blue-400'
                    : 'px-1.5 py-0.5 rounded border text-xs font-mono cursor-pointer border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
                }
              >
                {`{{${p.key}}}`}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
