import { useState } from 'react';
import type {
  MessageTemplateView,
  useActivateTemplate,
  useCreateTemplate,
  useUpdateTemplate,
} from '@/entities/dexter';
import { Button, Modal } from '@/shared/ui';
import {
  DEXTER_COMMANDS,
  englishMutationError,
} from './dexter-template-helpers';

export interface LiveSaveModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly editorCommand: string;
  readonly bodyMarkdown: string;
  readonly allTemplates: ReadonlyArray<MessageTemplateView>;
  readonly linkedTemplate: MessageTemplateView | null;
  readonly createMutation: ReturnType<typeof useCreateTemplate>;
  readonly updateMutation: ReturnType<typeof useUpdateTemplate>;
  readonly activateMutation: ReturnType<typeof useActivateTemplate>;
  readonly onSaved: (saved: MessageTemplateView) => void;
}

type SaveMode = 'overwrite' | 'create';

/**
 * Save modal for `LiveEditorSection`. Mounted conditionally when open so
 * every open initializes clean state without effect resets. Reuses the
 * mutations instantiated in `LiveEditorSection` (no duplicate CRUD hooks
 * or raw fetchers).
 */
export function LiveSaveModal({
  isOpen,
  onClose,
  editorCommand,
  bodyMarkdown,
  allTemplates,
  linkedTemplate,
  createMutation,
  updateMutation,
  activateMutation,
  onSaved,
}: LiveSaveModalProps) {
  const sameCommandTemplates = allTemplates.filter(
    (t) => t.command === editorCommand,
  );
  const canOverwrite = sameCommandTemplates.length > 0;
  const isSameCommandLink =
    linkedTemplate !== null && linkedTemplate.command === editorCommand;

  const [mode, setMode] = useState<SaveMode>(
    isSameCommandLink && canOverwrite ? 'overwrite' : 'create',
  );
  const [overwriteTargetId, setOverwriteTargetId] = useState<string>(
    isSameCommandLink ? linkedTemplate.id : (sameCommandTemplates[0]?.id ?? ''),
  );
  const [newName, setNewName] = useState<string>('');
  const [newCommand, setNewCommand] = useState<string>(editorCommand);
  const [activateAfterSave, setActivateAfterSave] = useState(false);
  const [createdPendingActivation, setCreatedPendingActivation] =
    useState<MessageTemplateView | null>(null);

  const pending =
    createMutation.isPending ||
    updateMutation.isPending ||
    activateMutation.isPending;

  const targetTemplate =
    sameCommandTemplates.find((t) => t.id === overwriteTargetId) ?? null;
  const trimmedName = newName.trim();
  const isDuplicateName =
    createdPendingActivation === null &&
    trimmedName !== '' &&
    allTemplates.some(
      (t) => t.command === newCommand && t.name === trimmedName,
    );

  const errorObj =
    createMutation.error ?? updateMutation.error ?? activateMutation.error;
  const hasError =
    createMutation.isError ||
    updateMutation.isError ||
    activateMutation.isError;

  const confirmDisabled =
    pending ||
    bodyMarkdown.trim() === '' ||
    (mode === 'overwrite' && targetTemplate === null) ||
    (mode === 'create' &&
      createdPendingActivation === null &&
      (trimmedName === '' || isDuplicateName));

  const handleClose = () => {
    if (pending) return;
    createMutation.reset();
    updateMutation.reset();
    activateMutation.reset();
    onClose();
  };

  const handleConfirm = () => {
    if (confirmDisabled) return;

    if (mode === 'overwrite' && targetTemplate !== null) {
      updateMutation.mutate(
        { id: targetTemplate.id, body: { bodyMarkdown } },
        {
          onSuccess: (updated) => {
            onSaved(updated);
            handleClose();
          },
        },
      );
      return;
    }

    if (createdPendingActivation !== null) {
      if (!activateAfterSave) {
        onSaved(createdPendingActivation);
        handleClose();
        return;
      }
      activateMutation.mutate(createdPendingActivation.id, {
        onSuccess: (activated) => {
          onSaved(activated);
          handleClose();
        },
      });
      return;
    }

    createMutation.mutate(
      { command: newCommand, name: trimmedName, bodyMarkdown },
      {
        onSuccess: (created) => {
          if (!activateAfterSave) {
            onSaved(created);
            handleClose();
            return;
          }
          setCreatedPendingActivation(created);
          onSaved(created);
          activateMutation.mutate(created.id, {
            onSuccess: (activated) => {
              onSaved(activated);
              handleClose();
            },
          });
        },
      },
    );
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title="Save template"
      size="lg"
      closeOnBackdropClick={!pending}
      closeOnEscape={!pending}
    >
      <div className="space-y-3">
        <div
          className={
            mode === 'overwrite'
              ? 'border border-blue-500/70 bg-slate-950 rounded p-3 space-y-2'
              : 'border border-slate-800 bg-slate-950/60 rounded p-3 space-y-2'
          }
        >
          <label className="flex items-center gap-2 text-sm text-slate-100 cursor-pointer">
            <input
              type="radio"
              name="dexter-live-save-mode"
              data-testid="dexter-live-save-mode-overwrite"
              checked={mode === 'overwrite'}
              disabled={!canOverwrite || createdPendingActivation !== null}
              onChange={() => setMode('overwrite')}
            />
            <span>
              {`Overwrite existing template in "${editorCommand}"`}
              {!canOverwrite && (
                <span className="text-xs text-slate-500 ml-1">
                  (none available)
                </span>
              )}
            </span>
          </label>
          <select
            data-testid="dexter-live-save-overwrite-target"
            className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100 disabled:opacity-50"
            value={overwriteTargetId}
            disabled={mode !== 'overwrite' || pending || !canOverwrite}
            onChange={(e) => setOverwriteTargetId(e.target.value)}
          >
            {sameCommandTemplates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.isActive ? ' (active)' : ''}
              </option>
            ))}
          </select>
          {mode === 'overwrite' && targetTemplate?.isActive === true && (
            <div
              data-testid="dexter-live-save-active-warning"
              className="text-xs text-amber-300 bg-amber-950/40 border border-amber-700/60 rounded px-2 py-1.5"
            >
              {`This template is currently active for "${editorCommand}". Saving will immediately update live bot replies.`}
            </div>
          )}
        </div>

        <div
          className={
            mode === 'create'
              ? 'border border-blue-500/70 bg-slate-950 rounded p-3 space-y-2'
              : 'border border-slate-800 bg-slate-950/60 rounded p-3 space-y-2'
          }
        >
          <label className="flex items-center gap-2 text-sm text-slate-100 cursor-pointer">
            <input
              type="radio"
              name="dexter-live-save-mode"
              data-testid="dexter-live-save-mode-create"
              checked={mode === 'create'}
              disabled={pending || createdPendingActivation !== null}
              onChange={() => setMode('create')}
            />
            <span>Save as new template</span>
          </label>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="block text-xs text-slate-400 sm:col-span-2">
              Name
              <input
                data-testid="dexter-live-save-name"
                className="mt-1 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-sm font-mono text-slate-100 disabled:opacity-50"
                placeholder="new-template-name"
                value={newName}
                disabled={
                  mode !== 'create' ||
                  pending ||
                  createdPendingActivation !== null
                }
                onChange={(e) => setNewName(e.target.value)}
              />
            </label>
            <label className="block text-xs text-slate-400">
              Command
              <select
                data-testid="dexter-live-save-command"
                className="mt-1 w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100 disabled:opacity-50"
                value={newCommand}
                disabled={
                  mode !== 'create' ||
                  pending ||
                  createdPendingActivation !== null
                }
                onChange={(e) => setNewCommand(e.target.value)}
              >
                {DEXTER_COMMANDS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {mode === 'create' && isDuplicateName && (
            <div
              data-testid="dexter-live-save-dup-hint"
              className="text-xs text-amber-300"
            >
              {`A template named "${trimmedName}" already exists for "${newCommand}".`}
            </div>
          )}
          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              data-testid="dexter-live-save-activate"
              checked={activateAfterSave}
              disabled={mode !== 'create' || pending}
              onChange={(e) => setActivateAfterSave(e.target.checked)}
            />
            <span>{`Activate immediately for "${newCommand}" after saving`}</span>
          </label>
        </div>

        {hasError && (
          <div
            data-testid="dexter-live-save-error"
            className="text-xs text-red-400"
          >
            {englishMutationError(errorObj)}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button
            size="sm"
            variant="secondary"
            data-testid="dexter-live-save-cancel"
            disabled={pending}
            onClick={handleClose}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            data-testid="dexter-live-save-confirm"
            disabled={confirmDisabled}
            onClick={handleConfirm}
          >
            {pending ? 'Saving…' : 'Confirm'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
