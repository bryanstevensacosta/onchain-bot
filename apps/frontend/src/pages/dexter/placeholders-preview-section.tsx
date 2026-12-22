import { useState } from 'react';
import {
  usePlaceholdersPreview,
  type PlaceholderPreviewInfo,
} from '@/entities/dexter';
import { parseMarkdownV2 } from '@/shared/lib/render-markdown-v2';
import { Badge, Button, Card } from '@/shared/ui';
import { DEXTER_COMMANDS, formatStaleAge } from './dexter-template-helpers';
import { DisplayMapsPanel } from './display-maps-panel';

type ViewMode = 'telegram' | 'raw';
type PlaceholderFilterMode = 'all' | 'non-empty' | 'mapped';

function shortenAddress(address: string): string {
  return address.length > 12
    ? `${address.slice(0, 6)}…${address.slice(-4)}`
    : address;
}

/**
 * Unified Master-Detail section replacing the separate `PlaceholdersSection`
 * and `DisplayMapsSection` cards on `/dexter`.
 *
 * Left pane (`lg:col-span-8`): evaluates every placeholder for the selected
 * command against the persisted singleton DB snapshot (`dexter_preview_snapshots`).
 * Uses `parseMarkdownV2(...)` directly inside table cells (never
 * `<RenderMarkdownV2 />`, which hardcodes a single `data-testid`).
 *
 * Right pane (`lg:col-span-4`): live `DisplayMapsPanel` cross-filtered by
 * clickable map chips (`chain`, `launchpad`, `launchpadName`).
 */
export function PlaceholdersPreviewSection() {
  const [command, setCommand] = useState<string>('ca');
  const [filterText, setFilterText] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('telegram');
  const [filterMode, setFilterMode] = useState<PlaceholderFilterMode>('all');
  const [selectedDimension, setSelectedDimension] = useState('');

  const previewQuery = usePlaceholdersPreview(command);
  const snapshot = previewQuery.data?.snapshot ?? null;
  const allRows: ReadonlyArray<PlaceholderPreviewInfo> = Array.isArray(
    previewQuery.data?.placeholders,
  )
    ? previewQuery.data.placeholders
    : [];

  const availableKeys = allRows.map((p) => p.key);
  const mappedCount = allRows.filter(
    (p) => Array.isArray(p.displayMapKeys) && p.displayMapKeys.length > 0,
  ).length;
  const nonEmptyCount =
    snapshot !== null
      ? allRows.filter((p) => (p.previewValue ?? '') !== '').length
      : 0;

  const needle = filterText.trim().toLowerCase();
  const filteredRows = allRows.filter((p) => {
    const mapKeys = Array.isArray(p.displayMapKeys) ? p.displayMapKeys : [];
    if (filterMode === 'mapped' && mapKeys.length === 0) return false;
    if (
      filterMode === 'non-empty' &&
      snapshot !== null &&
      (p.previewValue ?? '') === ''
    ) {
      return false;
    }
    if (needle === '') return true;
    return (
      p.key.toLowerCase().includes(needle) ||
      (p.description ?? '').toLowerCase().includes(needle)
    );
  });

  const snapshotAge =
    snapshot !== null
      ? formatStaleAge(
          Math.max(0, Date.now() - Date.parse(snapshot.updatedAt)),
          snapshot.updatedAt,
        )
      : '';

  const modePillClass = (active: boolean, disabled = false): string =>
    disabled
      ? 'px-2 py-0.5 rounded text-xs border border-slate-800 bg-slate-950 text-slate-600 cursor-not-allowed'
      : active
        ? 'px-2 py-0.5 rounded text-xs border border-blue-500/80 bg-blue-600/25 text-blue-200 cursor-pointer'
        : 'px-2 py-0.5 rounded text-xs border border-slate-700 bg-slate-900 text-slate-400 hover:border-slate-500 cursor-pointer';

  return (
    <Card>
      <div className="space-y-2.5" data-testid="dexter-placeholders-section">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-slate-100">
              Placeholders Preview &amp; Display Maps
            </h2>
            <select
              data-testid="dexter-placeholders-command"
              className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
            >
              {DEXTER_COMMANDS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <input
              type="search"
              data-testid="dexter-placeholders-filter"
              className="w-48 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100 placeholder:text-slate-500"
              placeholder="Filter placeholder keys…"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
            />
          </div>

          <div className="flex items-center gap-1" role="group">
            <Button
              size="sm"
              variant={viewMode === 'telegram' ? 'primary' : 'secondary'}
              data-testid="dexter-placeholders-view-telegram"
              onClick={() => setViewMode('telegram')}
            >
              Telegram
            </Button>
            <Button
              size="sm"
              variant={viewMode === 'raw' ? 'primary' : 'secondary'}
              data-testid="dexter-placeholders-view-raw"
              onClick={() => setViewMode('raw')}
            >
              Raw
            </Button>
          </div>
        </div>

        <div
          data-testid="dexter-placeholders-snapshot-banner"
          className={
            snapshot !== null
              ? 'text-xs text-emerald-300 bg-emerald-950/30 border border-emerald-700/50 rounded px-2.5 py-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5'
              : 'text-xs text-slate-400 bg-slate-950/70 border border-slate-800 rounded px-2.5 py-1.5'
          }
        >
          {snapshot !== null ? (
            <>
              <span className="font-semibold">
                {`Last persisted snapshot (DB): $${snapshot.symbol}`}
              </span>
              <span className="text-slate-400">·</span>
              <span className="font-mono">{snapshot.chain}</span>
              {snapshot.launchpadId !== null && (
                <>
                  <span className="text-slate-400">·</span>
                  <span className="font-mono">{`launchpad: ${snapshot.launchpadId}`}</span>
                </>
              )}
              <span className="text-slate-400">·</span>
              <span className="font-mono">
                {shortenAddress(snapshot.address)}
              </span>
              <span className="text-slate-400">·</span>
              <span className="text-emerald-200">{`saved ${snapshotAge}`}</span>
            </>
          ) : (
            <span>
              No snapshot saved yet — run Load data above to replace examples
              with real token output.
            </span>
          )}
        </div>

        <div className="grid gap-4 lg:grid-cols-12 items-start">
          {/* Left pane: Placeholders Preview table */}
          <div className="lg:col-span-8 min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="dexter-placeholders-mode-all"
                className={modePillClass(filterMode === 'all')}
                onClick={() => setFilterMode('all')}
              >
                {`All (${allRows.length})`}
              </button>
              <button
                type="button"
                data-testid="dexter-placeholders-mode-non-empty"
                disabled={snapshot === null}
                className={modePillClass(
                  filterMode === 'non-empty',
                  snapshot === null,
                )}
                onClick={() => setFilterMode('non-empty')}
              >
                {snapshot !== null
                  ? `Non-empty (${nonEmptyCount})`
                  : 'Non-empty'}
              </button>
              <button
                type="button"
                data-testid="dexter-placeholders-mode-mapped"
                className={modePillClass(filterMode === 'mapped')}
                onClick={() => setFilterMode('mapped')}
              >
                {`Mapped (${mappedCount})`}
              </button>
            </div>

            {previewQuery.isPending && (
              <div
                data-testid="dexter-placeholders-loading"
                className="text-xs text-slate-500"
              >
                Loading…
              </div>
            )}

            {previewQuery.isError && (
              <div
                data-testid="dexter-placeholders-empty"
                className="text-xs text-slate-500"
              >
                Placeholders unavailable — is the dexter service up?
              </div>
            )}

            {previewQuery.data &&
              !previewQuery.isError &&
              allRows.length === 0 && (
                <div
                  data-testid="dexter-placeholders-empty"
                  className="text-xs text-slate-500"
                >
                  No placeholders
                </div>
              )}

            {previewQuery.data &&
              !previewQuery.isError &&
              allRows.length > 0 && (
                <div className="max-h-[34rem] overflow-y-auto border border-slate-800 rounded">
                  <table
                    data-testid="dexter-placeholders-table"
                    className="w-full text-xs"
                  >
                    <thead className="sticky top-0 bg-slate-900 z-10 border-b border-slate-800">
                      <tr className="text-left text-slate-400">
                        <th className="py-1.5 px-2">Key</th>
                        <th className="py-1.5 px-2">Type</th>
                        <th className="py-1.5 px-2">
                          {snapshot !== null ? 'Last real output' : 'Example'}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRows.length === 0 && (
                        <tr>
                          <td
                            colSpan={3}
                            className="py-3 px-2 text-center text-slate-500"
                          >
                            No matching placeholders
                          </td>
                        </tr>
                      )}
                      {filteredRows.map((p) => {
                        const mapKeys = Array.isArray(p.displayMapKeys)
                          ? p.displayMapKeys
                          : [];
                        const exampleTitle =
                          p.example !== ''
                            ? `Example: ${p.example}`
                            : undefined;
                        return (
                          <tr
                            key={p.key}
                            data-testid={`dexter-placeholder-row-${p.key}`}
                            className="border-t border-slate-800/80 font-mono align-top"
                          >
                            <td className="py-1.5 px-2 text-slate-200 whitespace-nowrap">
                              <div
                                className="flex flex-wrap items-center gap-1"
                                title={p.description}
                              >
                                <span>{`{{${p.key}}}`}</span>
                                {mapKeys.map((dim) => {
                                  const activeDim = selectedDimension === dim;
                                  return (
                                    <button
                                      key={dim}
                                      type="button"
                                      data-testid={`dexter-placeholder-map-chip-${p.key}-${dim}`}
                                      onClick={() =>
                                        setSelectedDimension(
                                          activeDim ? '' : dim,
                                        )
                                      }
                                      className={
                                        activeDim
                                          ? 'px-1 py-0 rounded border text-[11px] border-blue-400 bg-blue-600/30 text-blue-100 cursor-pointer'
                                          : 'px-1 py-0 rounded border text-[11px] border-slate-700 bg-slate-900 text-slate-400 hover:border-slate-500 cursor-pointer'
                                      }
                                    >
                                      {dim === 'launchpadName' ? 'lpName' : dim}
                                    </button>
                                  );
                                })}
                              </div>
                            </td>
                            <td className="py-1.5 px-2 text-slate-400 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <span>{p.type}</span>
                                <Badge tone={p.nullable ? 'yellow' : 'gray'}>
                                  {p.nullable ? 'Yes' : 'No'}
                                </Badge>
                              </div>
                            </td>
                            <td className="py-1.5 px-2 text-slate-200 min-w-[160px]">
                              {snapshot !== null ? (
                                (p.previewValue ?? '') === '' ? (
                                  <span
                                    title={exampleTitle}
                                    className="text-slate-500"
                                  >
                                    {`— (empty for $${snapshot.symbol})`}
                                  </span>
                                ) : viewMode === 'raw' ? (
                                  <code
                                    title={exampleTitle}
                                    className="whitespace-pre-wrap break-all text-slate-200"
                                  >
                                    {p.previewValue ?? ''}
                                  </code>
                                ) : (
                                  <div
                                    title={exampleTitle}
                                    className="whitespace-pre-wrap break-words font-sans text-slate-200"
                                  >
                                    {parseMarkdownV2(
                                      (p.previewValue ?? '').replace(
                                        /^\n+|\n+$/g,
                                        '',
                                      ),
                                    )}
                                  </div>
                                )
                              ) : p.example === '' ? (
                                <span className="text-slate-500">—</span>
                              ) : (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-slate-400 break-all">
                                    {p.example}
                                  </span>
                                  <Badge tone="gray">example</Badge>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
          </div>

          {/* Right pane: Display Maps Panel */}
          <div className="lg:col-span-4 min-w-0">
            <DisplayMapsPanel
              selectedDimension={selectedDimension}
              onSelectDimension={setSelectedDimension}
              activeChain={snapshot?.chain ?? null}
              activeLaunchpadId={snapshot?.launchpadId ?? null}
              availablePlaceholderKeys={availableKeys}
            />
          </div>
        </div>
      </div>
    </Card>
  );
}
