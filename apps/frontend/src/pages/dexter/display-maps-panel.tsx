import { useState } from 'react';
import {
  useCreateDisplayMap,
  useDeleteDisplayMap,
  useDisplayMaps,
  useUpdateDisplayMap,
  type DisplayMapView,
} from '@/entities/dexter';
import { Badge, Button, Modal } from '@/shared/ui';
import { englishMutationError } from './dexter-template-helpers';

export const ACTIVE_DISPLAY_DIMENSIONS = [
  'chain',
  'launchpad',
  'launchpadName',
] as const;

type ModalMode =
  | { kind: 'closed' }
  | { kind: 'create' }
  | { kind: 'edit'; row: DisplayMapView };

function DisplayMapFormModal({
  mode,
  defaultKey,
  availablePlaceholderKeys,
  onClose,
}: {
  mode: Exclude<ModalMode, { kind: 'closed' }>;
  defaultKey: string;
  availablePlaceholderKeys: ReadonlyArray<string>;
  onClose: () => void;
}) {
  const isCreate = mode.kind === 'create';
  const create = useCreateDisplayMap();
  const update = useUpdateDisplayMap();
  const mutation = isCreate ? create : update;
  const pending = mutation.isPending;

  const [placeholderKey, setPlaceholderKey] = useState(
    defaultKey !== '' ? defaultKey : 'chain',
  );
  const [matchValue, setMatchValue] = useState(
    mode.kind === 'edit' ? mode.row.matchValue : '',
  );
  const [display, setDisplay] = useState(
    mode.kind === 'edit' ? mode.row.display : '',
  );

  const activeSet = new Set<string>(ACTIVE_DISPLAY_DIMENSIONS);
  const otherKeys = Array.from(new Set(availablePlaceholderKeys)).filter(
    (k) => !activeSet.has(k),
  );

  const close = () => {
    if (pending) return;
    mutation.reset();
    onClose();
  };

  const submit = () => {
    if (isCreate) {
      create.mutate(
        { placeholderKey, matchValue, display },
        { onSuccess: close },
      );
    } else if (mode.kind === 'edit') {
      update.mutate(
        { id: mode.row.id, body: { matchValue, display } },
        { onSuccess: close },
      );
    }
  };

  return (
    <Modal
      isOpen
      onClose={close}
      title={isCreate ? 'Create display-map' : 'Edit display-map'}
      closeOnBackdropClick={!pending}
      closeOnEscape={!pending}
    >
      <div className="space-y-3">
        {isCreate && (
          <label className="block text-xs text-slate-400">
            Placeholder (immutable after create)
            <select
              data-testid="dexter-display-form-key"
              className="mt-1 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-sm font-mono text-slate-100"
              value={placeholderKey}
              onChange={(e) => setPlaceholderKey(e.target.value)}
              disabled={pending}
            >
              <optgroup label="Active renderer dimensions">
                {ACTIVE_DISPLAY_DIMENSIONS.map((dim) => (
                  <option key={dim} value={dim}>
                    {dim}
                  </option>
                ))}
              </optgroup>
              {otherKeys.length > 0 && (
                <optgroup label="Other placeholder keys">
                  {otherKeys.map((key) => (
                    <option key={key} value={key}>
                      {key}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
        )}
        <label className="block text-xs text-slate-400">
          Match value
          <input
            data-testid="dexter-display-form-match"
            className="mt-1 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-sm font-mono text-slate-100"
            value={matchValue}
            onChange={(e) => setMatchValue(e.target.value)}
            disabled={pending}
          />
        </label>
        <label className="block text-xs text-slate-400">
          Display
          <input
            data-testid="dexter-display-form-display"
            className="mt-1 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-sm font-mono text-slate-100"
            value={display}
            onChange={(e) => setDisplay(e.target.value)}
            disabled={pending}
          />
        </label>
        {mutation.isError && (
          <div
            data-testid="dexter-display-form-error"
            className="text-xs text-red-400"
          >
            {englishMutationError(mutation.error)}
          </div>
        )}
        <div className="flex gap-2">
          <Button
            size="sm"
            data-testid="dexter-display-form-submit"
            disabled={
              pending || matchValue.trim() === '' || display.trim() === ''
            }
            onClick={submit}
          >
            {pending ? 'Saving…' : 'Confirm'}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            data-testid="dexter-display-form-cancel"
            disabled={pending}
            onClick={close}
          >
            Cancel
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function DisplayMapRow({
  row,
  isActiveInSnapshot,
}: {
  row: DisplayMapView;
  isActiveInSnapshot: boolean;
}) {
  const remove = useDeleteDisplayMap();
  const [modal, setModal] = useState<ModalMode>({ kind: 'closed' });
  const [confirmDelete, setConfirmDelete] = useState(false);

  return (
    <li
      data-testid={`dexter-display-row-${row.id}`}
      className={
        isActiveInSnapshot
          ? 'border border-emerald-500/70 bg-emerald-950/20 rounded p-2 space-y-1.5'
          : 'border border-slate-800 bg-slate-950/60 rounded p-2 space-y-1.5'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-1 font-mono text-xs">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="text-slate-400">{row.placeholderKey}</span>
          <span className="text-slate-600">·</span>
          <span className="text-slate-200 break-all">{row.matchValue}</span>
          <span className="text-slate-500">→</span>
          <span className="text-slate-100">
            {row.display === '' ? '—' : row.display}
          </span>
        </div>
        {isActiveInSnapshot && (
          <span data-testid={`dexter-display-active-${row.id}`}>
            <Badge tone="green">in snapshot</Badge>
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="secondary"
          data-testid={`dexter-display-edit-${row.id}`}
          onClick={() => setModal({ kind: 'edit', row })}
        >
          Edit
        </Button>
        {!confirmDelete && (
          <Button
            size="sm"
            variant="danger"
            data-testid={`dexter-display-delete-${row.id}`}
            disabled={remove.isPending}
            onClick={() => setConfirmDelete(true)}
          >
            Delete
          </Button>
        )}
        {confirmDelete && (
          <span className="flex flex-wrap gap-1.5 items-center text-xs text-slate-400">
            Delete this row?
            <Button
              size="sm"
              variant="danger"
              data-testid={`dexter-display-delete-confirm-${row.id}`}
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(row.id, {
                  onSuccess: () => setConfirmDelete(false),
                })
              }
            >
              Confirm
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={remove.isPending}
              onClick={() => {
                remove.reset();
                setConfirmDelete(false);
              }}
            >
              Cancel
            </Button>
          </span>
        )}
      </div>
      {remove.isError && (
        <div
          data-testid={`dexter-display-row-error-${row.id}`}
          className="text-xs text-red-400"
        >
          {englishMutationError(remove.error)}
        </div>
      )}
      {modal.kind === 'edit' && (
        <DisplayMapFormModal
          mode={modal}
          defaultKey={row.placeholderKey}
          availablePlaceholderKeys={[]}
          onClose={() => setModal({ kind: 'closed' })}
        />
      )}
    </li>
  );
}

export interface DisplayMapsPanelProps {
  readonly selectedDimension: string;
  readonly onSelectDimension: (dimension: string) => void;
  readonly activeChain: string | null;
  readonly activeLaunchpadId: string | null;
  readonly availablePlaceholderKeys: ReadonlyArray<string>;
}

/**
 * Right-pane Display Maps manager inside `PlaceholdersPreviewSection`.
 * Fetches `useDisplayMaps()` unfiltered and filters client-side by dimension
 * pill + free-text search across `placeholderKey`, `matchValue`, and `display`
 * (fixes 400 errors from forwarding arbitrary search text as `?placeholderKey=`).
 */
export function DisplayMapsPanel({
  selectedDimension,
  onSelectDimension,
  activeChain,
  activeLaunchpadId,
  availablePlaceholderKeys,
}: DisplayMapsPanelProps) {
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const maps = useDisplayMaps();
  const allRows = Array.isArray(maps.data) ? maps.data : [];

  const countsByDim = new Map<string, number>();
  for (const row of allRows) {
    countsByDim.set(
      row.placeholderKey,
      (countsByDim.get(row.placeholderKey) ?? 0) + 1,
    );
  }

  const needle = search.trim().toLowerCase();
  const filteredRows = allRows.filter((row) => {
    if (selectedDimension !== '' && row.placeholderKey !== selectedDimension) {
      return false;
    }
    if (needle === '') return true;
    return (
      (row.placeholderKey ?? '').toLowerCase().includes(needle) ||
      (row.matchValue ?? '').toLowerCase().includes(needle) ||
      (row.display ?? '').toLowerCase().includes(needle)
    );
  });

  const normalizedChain =
    activeChain !== null ? activeChain.trim().toLowerCase() : null;
  const normalizedLaunchpad =
    activeLaunchpadId !== null ? activeLaunchpadId.trim().toLowerCase() : null;

  const isRowActive = (row: DisplayMapView): boolean => {
    const match =
      typeof row.matchValue === 'string'
        ? row.matchValue.trim().toLowerCase()
        : '';
    if (match === '') return false;
    if (row.placeholderKey === 'chain') {
      return normalizedChain !== null && match === normalizedChain;
    }
    if (
      row.placeholderKey === 'launchpad' ||
      row.placeholderKey === 'launchpadName'
    ) {
      return normalizedLaunchpad !== null && match === normalizedLaunchpad;
    }
    return false;
  };

  const pillClass = (active: boolean): string =>
    active
      ? 'px-2 py-0.5 rounded text-xs font-mono border border-blue-500/80 bg-blue-600/25 text-blue-200 cursor-pointer'
      : 'px-2 py-0.5 rounded text-xs font-mono border border-slate-700 bg-slate-900 text-slate-400 hover:border-slate-500 cursor-pointer';

  return (
    <div
      className="space-y-2 border border-slate-800 bg-slate-950/40 rounded p-2.5"
      data-testid="dexter-display-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h3 className="text-xs font-bold text-slate-100">Display maps</h3>
          <Badge tone="gray">{String(allRows.length)}</Badge>
        </div>
        <Button
          size="sm"
          data-testid="dexter-display-create"
          onClick={() => setModalOpen(true)}
        >
          Create
        </Button>
      </div>

      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          data-testid="dexter-display-pill-all"
          className={pillClass(selectedDimension === '')}
          onClick={() => onSelectDimension('')}
        >
          {`All (${allRows.length})`}
        </button>
        {ACTIVE_DISPLAY_DIMENSIONS.map((dim) => (
          <button
            key={dim}
            type="button"
            data-testid={`dexter-display-pill-${dim}`}
            className={pillClass(selectedDimension === dim)}
            onClick={() =>
              onSelectDimension(selectedDimension === dim ? '' : dim)
            }
          >
            {`${dim === 'launchpadName' ? 'lpName' : dim} (${countsByDim.get(dim) ?? 0})`}
          </button>
        ))}
      </div>

      <input
        data-testid="dexter-display-filter"
        className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100 placeholder:text-slate-500"
        placeholder="Filter match, display, or key…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      {maps.isPending && (
        <div
          data-testid="dexter-display-loading"
          className="text-xs text-slate-500"
        >
          Loading…
        </div>
      )}
      {maps.isError && (
        <div
          data-testid="dexter-display-empty"
          className="text-xs text-slate-500"
        >
          Display maps unavailable — is the dexter service up?
        </div>
      )}
      {maps.data && !maps.isError && filteredRows.length === 0 && (
        <div
          data-testid="dexter-display-empty"
          className="text-xs text-slate-500"
        >
          No display maps
        </div>
      )}
      {maps.data && !maps.isError && filteredRows.length > 0 && (
        <ul
          data-testid="dexter-display-list"
          className="max-h-[34rem] overflow-y-auto space-y-1.5 pr-1 text-sm"
        >
          {filteredRows.map((row) => (
            <DisplayMapRow
              key={row.id}
              row={row}
              isActiveInSnapshot={isRowActive(row)}
            />
          ))}
        </ul>
      )}
      {modalOpen && (
        <DisplayMapFormModal
          mode={{ kind: 'create' }}
          defaultKey={selectedDimension}
          availablePlaceholderKeys={availablePlaceholderKeys}
          onClose={() => setModalOpen(false)}
        />
      )}
    </div>
  );
}
