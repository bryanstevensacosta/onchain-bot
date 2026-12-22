// @vitest-environment jsdom
import '@/test/setup';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';

vi.mock('@/entities/dexter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/entities/dexter')>();
  return {
    ...actual,
    useDexterTemplates: vi.fn(),
    usePlaceholders: vi.fn(),
    useCreateTemplate: vi.fn(),
    useUpdateTemplate: vi.fn(),
    useActivateTemplate: vi.fn(),
    usePreviewTemplate: vi.fn(),
    previewDexterTemplate: vi.fn(),
  };
});

import { HttpError } from '@/shared/api/http-client';
import * as dexter from '@/entities/dexter';
import { LiveEditorSection } from './live-editor-section';

const previewMock = () =>
  vi.mocked(dexter.previewDexterTemplate) as unknown as ReturnType<
    typeof vi.fn
  >;
const hookMock = () =>
  vi.mocked(dexter.usePreviewTemplate) as unknown as ReturnType<typeof vi.fn>;

const TOKEN = { address: 'So1111', chain: 'solana', symbol: 'BONK' };

const TPL_CA = {
  id: 'tpl-ca-1',
  command: 'ca',
  name: 'full-dexter-v1',
  bodyMarkdown: '*{{symbol}}* | {{name}}',
  isActive: true,
  version: 2,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
};

const TPL_CA_IDLE = {
  id: 'tpl-ca-2',
  command: 'ca',
  name: 'compact-rick-v1',
  bodyMarkdown: '${{symbol}}',
  isActive: false,
  version: 1,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
};

const TPL_BARE = {
  id: 'tpl-bare-1',
  command: 'bare',
  name: 'RickBurpBot',
  bodyMarkdown: '{{symbol}} bare',
  isActive: true,
  version: 30,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
};

const PLACEHOLDERS = [
  {
    key: 'symbol',
    type: 'string',
    nullable: false,
    example: 'BONK',
    description: 'Token ticker',
  },
  {
    key: 'name',
    type: 'string',
    nullable: true,
    example: 'Bonk',
    description: 'Token name',
  },
  {
    key: 'chain',
    type: 'string',
    nullable: false,
    example: 'solana',
  },
  {
    key: 'address',
    type: 'string',
    nullable: false,
    example: 'So1111',
  },
  {
    key: 'fdvUsd',
    type: 'string',
    nullable: true,
    example: '23.3K',
    description: 'Fully diluted valuation',
  },
];

const LOAD_OUTPUT = {
  text: '*BONK* | Bonk',
  truncated: true,
  parseMode: 'MarkdownV2',
  placeholdersUsed: ['symbol'],
  unknown: [],
  token: TOKEN,
};

function idleHook(mutateAsync: ReturnType<typeof vi.fn>) {
  return {
    mutate: vi.fn(),
    mutateAsync,
    isPending: false,
    isError: false,
    error: null,
    reset: vi.fn(),
    data: undefined,
  };
}

function idleMutation(overrides: Record<string, unknown> = {}) {
  return {
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
    isPending: false,
    isError: false,
    error: null,
    reset: vi.fn(),
    data: undefined,
    ...overrides,
  };
}

function mockSaveHappy() {
  vi.mocked(dexter.useDexterTemplates).mockReturnValue({
    data: [TPL_CA, TPL_CA_IDLE, TPL_BARE],
    isPending: false,
    isError: false,
  } as unknown as ReturnType<typeof dexter.useDexterTemplates>);
  vi.mocked(dexter.usePlaceholders).mockReturnValue({
    data: { command: 'ca', placeholders: PLACEHOLDERS },
    isPending: false,
    isError: false,
  } as unknown as ReturnType<typeof dexter.usePlaceholders>);
  vi.mocked(dexter.useCreateTemplate).mockReturnValue(
    idleMutation() as unknown as ReturnType<typeof dexter.useCreateTemplate>,
  );
  vi.mocked(dexter.useUpdateTemplate).mockReturnValue(
    idleMutation() as unknown as ReturnType<typeof dexter.useUpdateTemplate>,
  );
  vi.mocked(dexter.useActivateTemplate).mockReturnValue(
    idleMutation() as unknown as ReturnType<typeof dexter.useActivateTemplate>,
  );
}

function pickTemplate(id = 'tpl-ca-1') {
  fireEvent.change(screen.getByTestId('dexter-live-template-picker'), {
    target: { value: id },
  });
}

function renderEditor() {
  return render(<LiveEditorSection />);
}

function loadAddress() {
  fireEvent.change(screen.getByTestId('dexter-live-address'), {
    target: { value: 'So1111' },
  });
  fireEvent.click(screen.getByTestId('dexter-live-load'));
}

beforeEach(() => {
  vi.useFakeTimers();
  mockSaveHappy();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('LiveEditorSection', () => {
  it('resolves once via address (no token on the wire) and freezes the snapshot', async () => {
    const mutateAsync = vi.fn().mockResolvedValue(LOAD_OUTPUT);
    hookMock().mockReturnValue(idleHook(mutateAsync));
    renderEditor();

    expect(screen.getByTestId('dexter-live-idle')).toBeInTheDocument();
    loadAddress();
    expect(mutateAsync).toHaveBeenCalledTimes(1);
    const sent = mutateAsync.mock.calls[0][0] as Record<string, unknown>;
    expect(sent.address).toBe('So1111');
    expect(sent).not.toHaveProperty('token');

    await act(async () => {});
    expect(screen.getByTestId('dexter-live-frozen')).toHaveTextContent(
      'Frozen snapshot: BONK (solana)',
    );
    expect(screen.getByTestId('dexter-live-result')).toHaveTextContent('BONK');
    expect(screen.getByTestId('dexter-live-placeholders')).toHaveTextContent(
      'symbol',
    );
    expect(screen.getByTestId('dexter-live-truncated')).toHaveTextContent(
      'truncated',
    );
  });

  it('re-renders from the frozen token after a 400ms debounce, without address', async () => {
    const mutateAsync = vi.fn().mockResolvedValue(LOAD_OUTPUT);
    hookMock().mockReturnValue(idleHook(mutateAsync));
    previewMock().mockResolvedValue({
      text: '*EDITED*',
      truncated: false,
      parseMode: 'MarkdownV2',
      placeholdersUsed: ['symbol'],
      unknown: [],
      token: TOKEN,
    });
    renderEditor();
    loadAddress();
    await act(async () => {});

    fireEvent.change(screen.getByTestId('dexter-live-editor'), {
      target: { value: 'edited {{symbol}}' },
    });
    expect(previewMock()).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(399);
    });
    expect(previewMock()).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    await act(async () => {});

    expect(previewMock()).toHaveBeenCalledTimes(1);
    const sent = previewMock().mock.calls[0][0] as Record<string, unknown>;
    expect(sent.token).toEqual(TOKEN);
    expect(sent).not.toHaveProperty('address');
    expect(screen.getByTestId('dexter-live-result')).toHaveTextContent(
      'EDITED',
    );
  });

  it('aborts the in-flight request and discards the stale response', async () => {
    const mutateAsync = vi.fn().mockResolvedValue(LOAD_OUTPUT);
    hookMock().mockReturnValue(idleHook(mutateAsync));
    let resolveFirst!: (value: unknown) => void;
    const firstGate = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    previewMock()
      .mockImplementationOnce(() => firstGate)
      .mockImplementationOnce(() =>
        Promise.resolve({
          text: '*SECOND*',
          truncated: false,
          parseMode: 'MarkdownV2',
          placeholdersUsed: [],
          unknown: [],
        }),
      );
    renderEditor();
    loadAddress();
    await act(async () => {});

    fireEvent.change(screen.getByTestId('dexter-live-editor'), {
      target: { value: 'first' },
    });
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    expect(previewMock()).toHaveBeenCalledTimes(1);
    const firstSignal = previewMock().mock.calls[0][1] as AbortSignal;

    fireEvent.change(screen.getByTestId('dexter-live-editor'), {
      target: { value: 'second' },
    });
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    await act(async () => {});

    expect(firstSignal.aborted).toBe(true);
    expect(previewMock()).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('dexter-live-result')).toHaveTextContent(
      'SECOND',
    );

    await act(async () => {
      resolveFirst({
        text: '*FIRST*',
        truncated: false,
        parseMode: 'MarkdownV2',
        placeholdersUsed: [],
        unknown: [],
      });
    });
    await act(async () => {});
    expect(screen.getByTestId('dexter-live-result')).toHaveTextContent(
      'SECOND',
    );
    expect(screen.getByTestId('dexter-live-result')).not.toHaveTextContent(
      'FIRST',
    );
  });

  it('invalidates the snapshot when address or command changes', async () => {
    const mutateAsync = vi.fn().mockResolvedValue(LOAD_OUTPUT);
    hookMock().mockReturnValue(idleHook(mutateAsync));
    renderEditor();
    loadAddress();
    await act(async () => {});

    fireEvent.change(screen.getByTestId('dexter-live-address'), {
      target: { value: 'So2222' },
    });
    expect(screen.getByTestId('dexter-live-stale')).toBeTruthy();

    fireEvent.change(screen.getByTestId('dexter-live-editor'), {
      target: { value: 'typed while stale' },
    });
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    await act(async () => {});
    expect(previewMock()).not.toHaveBeenCalled();
  });

  it('shows the unresolved state when the address does not resolve', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({
      error: 'Token not found',
      address: 'So9999',
    });
    hookMock().mockReturnValue(idleHook(mutateAsync));
    renderEditor();

    fireEvent.change(screen.getByTestId('dexter-live-address'), {
      target: { value: 'So9999' },
    });
    fireEvent.click(screen.getByTestId('dexter-live-load'));
    await act(async () => {});

    expect(screen.getByTestId('dexter-live-unresolved')).toHaveTextContent(
      'Token not found',
    );

    fireEvent.change(screen.getByTestId('dexter-live-editor'), {
      target: { value: 'typed with no snapshot' },
    });
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    await act(async () => {});
    expect(previewMock()).not.toHaveBeenCalled();
  });

  it('badges a stale replay with its age on the live result', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({
      ...LOAD_OUTPUT,
      token: {
        ...TOKEN,
        stale: true,
        staleAsOf: '2026-10-06T12:00:00.000Z',
        staleAgeMs: 50 * 60 * 60 * 1000,
      },
    });
    hookMock().mockReturnValue(idleHook(mutateAsync));
    renderEditor();
    loadAddress();
    await act(async () => {});

    const result = screen.getByTestId('dexter-live-result');
    expect(result).toHaveTextContent('BONK');
    const badge = screen.getByTestId('dexter-live-stale-data');
    expect(badge).toHaveTextContent('Stale data from 2d ago');
  });

  it('shows no stale badge on a fresh live result', async () => {
    const mutateAsync = vi.fn().mockResolvedValue(LOAD_OUTPUT);
    hookMock().mockReturnValue(idleHook(mutateAsync));
    renderEditor();
    loadAddress();
    await act(async () => {});

    expect(screen.getByTestId('dexter-live-result')).toBeInTheDocument();
    expect(screen.queryByTestId('dexter-live-stale-data')).toBeNull();
  });

  it('shows the pending copy when the address resolves to a pending shell', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({
      error: 'Token pending — retry shortly',
      address: 'So9999',
      pending: true,
    });
    hookMock().mockReturnValue(idleHook(mutateAsync));
    renderEditor();

    fireEvent.change(screen.getByTestId('dexter-live-address'), {
      target: { value: 'So9999' },
    });
    fireEvent.click(screen.getByTestId('dexter-live-load'));
    await act(async () => {});

    const unresolved = screen.getByTestId('dexter-live-unresolved');
    expect(unresolved).toHaveTextContent('pending for So9999');
    expect(unresolved).toHaveTextContent('retry shortly');
    expect(unresolved).not.toHaveTextContent('Token not found');
  });

  it('lists all templates grouped by command, hides Command while linked, and syncs placeholders without version text', () => {
    hookMock().mockReturnValue(idleHook(vi.fn()));
    renderEditor();

    expect(dexter.useDexterTemplates).toHaveBeenCalledWith();
    expect(
      (screen.getByTestId('dexter-live-command') as HTMLSelectElement).value,
    ).toBe('ca');
    const picker = screen.getByTestId('dexter-live-template-picker');
    const bareGroup = picker.querySelector('optgroup[label="bare"]');
    expect(bareGroup).not.toBeNull();
    expect(bareGroup).toHaveTextContent('RickBurpBot (active)');
    expect(bareGroup).not.toHaveTextContent('v30');

    pickTemplate('tpl-bare-1');
    expect(screen.queryByTestId('dexter-live-command')).toBeNull();
    expect(dexter.usePlaceholders).toHaveBeenLastCalledWith('bare');
    expect(screen.getByTestId('dexter-live-ph-palette')).toHaveTextContent(
      'Placeholders (bare)',
    );
    expect(screen.getByTestId('dexter-live-linked-command')).toHaveTextContent(
      'bare',
    );
    expect(
      (screen.getByTestId('dexter-live-editor') as HTMLTextAreaElement).value,
    ).toBe('{{symbol}} bare');
    expect(screen.getByTestId('dexter-live-editing')).toHaveTextContent(
      'Editing RickBurpBot',
    );
    expect(screen.getByTestId('dexter-live-editing')).not.toHaveTextContent(
      '(v',
    );
  });

  it('confirms before discarding unsaved draft changes when switching templates', () => {
    hookMock().mockReturnValue(idleHook(vi.fn()));
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    renderEditor();

    pickTemplate('tpl-ca-1');
    fireEvent.change(screen.getByTestId('dexter-live-editor'), {
      target: { value: 'unsaved change' },
    });
    expect(screen.getByTestId('dexter-live-editing')).toHaveTextContent(
      'Unsaved',
    );

    pickTemplate('tpl-bare-1');
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(
      (screen.getByTestId('dexter-live-editor') as HTMLTextAreaElement).value,
    ).toBe('unsaved change');
    expect(screen.getByTestId('dexter-live-editing')).toHaveTextContent(
      'Editing full-dexter-v1',
    );

    confirmSpy.mockReturnValueOnce(true);
    pickTemplate('tpl-bare-1');
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    expect(
      (screen.getByTestId('dexter-live-editor') as HTMLTextAreaElement).value,
    ).toBe('{{symbol}} bare');
    expect(screen.getByTestId('dexter-live-editing')).toHaveTextContent(
      'Editing RickBurpBot',
    );
  });

  it('hides Command while linked, restores it on Detach keeping body, and allows saving to another command', () => {
    hookMock().mockReturnValue(idleHook(vi.fn()));
    renderEditor();

    pickTemplate('tpl-bare-1');
    expect(screen.queryByTestId('dexter-live-command')).toBeNull();

    // Cross-command save-as-new still works directly from the modal while linked.
    fireEvent.click(screen.getByTestId('dexter-live-save'));
    fireEvent.click(screen.getByTestId('dexter-live-save-mode-create'));
    fireEvent.change(screen.getByTestId('dexter-live-save-command'), {
      target: { value: 'ca' },
    });
    expect(
      (screen.getByTestId('dexter-live-save-command') as HTMLSelectElement)
        .value,
    ).toBe('ca');
    fireEvent.click(screen.getByTestId('dexter-live-save-cancel'));

    // Detach restores Command pre-set to 'bare' while keeping body text.
    fireEvent.click(screen.getByTestId('dexter-live-detach'));
    expect(
      (screen.getByTestId('dexter-live-editor') as HTMLTextAreaElement).value,
    ).toBe('{{symbol}} bare');
    expect(
      (screen.getByTestId('dexter-live-command') as HTMLSelectElement).value,
    ).toBe('bare');

    fireEvent.change(screen.getByTestId('dexter-live-command'), {
      target: { value: 'ca' },
    });
    expect(dexter.usePlaceholders).toHaveBeenLastCalledWith('ca');

    fireEvent.click(screen.getByTestId('dexter-live-save'));
    expect(
      (screen.getByTestId('dexter-live-save-mode-create') as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(
      (screen.getByTestId('dexter-live-save-command') as HTMLSelectElement)
        .value,
    ).toBe('ca');
  });

  it('filters placeholders, inserts chip at textarea cursor, and warns on unknown keys', () => {
    hookMock().mockReturnValue(idleHook(vi.fn()));
    renderEditor();

    fireEvent.change(screen.getByTestId('dexter-live-ph-filter'), {
      target: { value: 'fdv' },
    });
    expect(
      screen.queryByTestId('dexter-live-ph-chip-symbol'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId('dexter-live-ph-chip-fdvUsd'),
    ).toBeInTheDocument();

    const editor = screen.getByTestId(
      'dexter-live-editor',
    ) as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: 'FDV:  end' } });
    editor.setSelectionRange(5, 5);
    fireEvent.click(screen.getByTestId('dexter-live-ph-chip-fdvUsd'));
    expect(editor.value).toBe('FDV: {{fdvUsd}} end');

    fireEvent.change(editor, { target: { value: 'bad {{notReal}} key' } });
    expect(
      screen.getByTestId('dexter-live-unknown-placeholders'),
    ).toHaveTextContent('{{notReal}}');
  });

  it('saves a free draft as a new template via the modal and links the result', async () => {
    hookMock().mockReturnValue(idleHook(vi.fn()));
    const created = { ...TPL_CA, id: 'tpl-ca-9', name: 'live-saved-v1' };
    const createMutate = vi.fn(
      (
        _body: unknown,
        opts?: { onSuccess?: (view: typeof created) => void },
      ) => {
        opts?.onSuccess?.(created);
      },
    );
    vi.mocked(dexter.useCreateTemplate).mockReturnValue(
      idleMutation({
        mutate: createMutate,
      }) as unknown as ReturnType<typeof dexter.useCreateTemplate>,
    );
    renderEditor();

    expect(screen.queryByTestId('dexter-live-editing')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('dexter-live-save'));
    expect(
      (screen.getByTestId('dexter-live-save-mode-create') as HTMLInputElement)
        .checked,
    ).toBe(true);
    fireEvent.change(screen.getByTestId('dexter-live-save-name'), {
      target: { value: 'live-saved-v1' },
    });
    fireEvent.click(screen.getByTestId('dexter-live-save-confirm'));

    expect(createMutate).toHaveBeenCalledTimes(1);
    expect(createMutate.mock.calls[0][0]).toEqual({
      command: 'ca',
      name: 'live-saved-v1',
      bodyMarkdown: expect.any(String),
    });
    expect(
      vi.mocked(dexter.useUpdateTemplate).mock.results[0]?.value.mutate,
    ).not.toHaveBeenCalled();
  });

  it('opens modal in overwrite mode with active warning and updates selected target', () => {
    hookMock().mockReturnValue(idleHook(vi.fn()));
    const updateMutate = vi.fn();
    vi.mocked(dexter.useUpdateTemplate).mockReturnValue(
      idleMutation({
        mutate: updateMutate,
      }) as unknown as ReturnType<typeof dexter.useUpdateTemplate>,
    );
    renderEditor();

    pickTemplate('tpl-ca-1');
    fireEvent.change(screen.getByTestId('dexter-live-editor'), {
      target: { value: 'edited body {{symbol}}' },
    });
    fireEvent.click(screen.getByTestId('dexter-live-save'));

    expect(
      (
        screen.getByTestId(
          'dexter-live-save-mode-overwrite',
        ) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(
      screen.getByTestId('dexter-live-save-active-warning'),
    ).toHaveTextContent('currently active for "ca"');

    // Can switch target to another same-command template (inactive hides warning).
    fireEvent.change(screen.getByTestId('dexter-live-save-overwrite-target'), {
      target: { value: 'tpl-ca-2' },
    });
    expect(screen.queryByTestId('dexter-live-save-active-warning')).toBeNull();

    fireEvent.click(screen.getByTestId('dexter-live-save-confirm'));
    expect(updateMutate).toHaveBeenCalledTimes(1);
    expect(updateMutate.mock.calls[0][0]).toEqual({
      id: 'tpl-ca-2',
      body: { bodyMarkdown: 'edited body {{symbol}}' },
    });
    expect(
      vi.mocked(dexter.useCreateTemplate).mock.results[0]?.value.mutate,
    ).not.toHaveBeenCalled();
  });

  it('detaches back to a free draft while keeping text — next save opens create mode', () => {
    hookMock().mockReturnValue(idleHook(vi.fn()));
    renderEditor();

    pickTemplate('tpl-ca-1');
    expect(screen.getByTestId('dexter-live-editing')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('dexter-live-detach'));
    expect(screen.queryByTestId('dexter-live-editing')).not.toBeInTheDocument();
    expect(
      (screen.getByTestId('dexter-live-template-picker') as HTMLSelectElement)
        .value,
    ).toBe('');
    expect(
      (screen.getByTestId('dexter-live-editor') as HTMLTextAreaElement).value,
    ).toBe('*{{symbol}}* | {{name}}');

    fireEvent.click(screen.getByTestId('dexter-live-save'));
    expect(
      (screen.getByTestId('dexter-live-save-mode-create') as HTMLInputElement)
        .checked,
    ).toBe(true);
  });

  it('shows local duplicate hint and disables confirm, and surfaces backend 409 error', () => {
    hookMock().mockReturnValue(idleHook(vi.fn()));
    const body = JSON.stringify({
      message: {
        error: 'A template with name dup-v1 already exists for command ca',
      },
      statusCode: 409,
    });
    vi.mocked(dexter.useCreateTemplate).mockReturnValue(
      idleMutation({
        isError: true,
        error: new HttpError(409, body, 'POST → 409'),
      }) as unknown as ReturnType<typeof dexter.useCreateTemplate>,
    );
    renderEditor();

    fireEvent.click(screen.getByTestId('dexter-live-save'));
    expect(screen.getByTestId('dexter-live-save-error')).toHaveTextContent(
      'already exists',
    );

    fireEvent.change(screen.getByTestId('dexter-live-save-name'), {
      target: { value: 'full-dexter-v1' },
    });
    expect(screen.getByTestId('dexter-live-save-dup-hint')).toHaveTextContent(
      'already exists for "ca"',
    );
    expect(screen.getByTestId('dexter-live-save-confirm')).toBeDisabled();
  });

  it('chains create -> activate and retries only activate when activation fails', () => {
    hookMock().mockReturnValue(idleHook(vi.fn()));
    const created = {
      ...TPL_CA,
      id: 'tpl-ca-new',
      name: 'new-active-v1',
      isActive: false,
    };
    const createMutate = vi.fn(
      (
        _body: unknown,
        opts?: { onSuccess?: (view: typeof created) => void },
      ) => {
        opts?.onSuccess?.(created);
      },
    );
    let activateAttempts = 0;
    const activateMutate = vi.fn(
      (
        _id: string,
        opts?: {
          onSuccess?: (view: typeof created) => void;
        },
      ) => {
        activateAttempts += 1;
        if (activateAttempts === 2) {
          opts?.onSuccess?.({ ...created, isActive: true });
        }
      },
    );
    vi.mocked(dexter.useCreateTemplate).mockReturnValue(
      idleMutation({
        mutate: createMutate,
      }) as unknown as ReturnType<typeof dexter.useCreateTemplate>,
    );
    vi.mocked(dexter.useActivateTemplate).mockReturnValue(
      idleMutation({
        mutate: activateMutate,
      }) as unknown as ReturnType<typeof dexter.useActivateTemplate>,
    );
    renderEditor();

    fireEvent.click(screen.getByTestId('dexter-live-save'));
    fireEvent.change(screen.getByTestId('dexter-live-save-name'), {
      target: { value: 'new-active-v1' },
    });
    fireEvent.click(screen.getByTestId('dexter-live-save-activate'));
    fireEvent.click(screen.getByTestId('dexter-live-save-confirm'));

    expect(createMutate).toHaveBeenCalledTimes(1);
    expect(activateMutate).toHaveBeenCalledTimes(1);
    expect(activateMutate).toHaveBeenCalledWith(
      'tpl-ca-new',
      expect.any(Object),
    );
    // First activate attempt did not call onSuccess → modal stays open for safe retry.
    expect(screen.getByTestId('dexter-live-save-confirm')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('dexter-live-save-confirm'));
    expect(createMutate).toHaveBeenCalledTimes(1);
    expect(activateMutate).toHaveBeenCalledTimes(2);
    expect(
      screen.queryByTestId('dexter-live-save-confirm'),
    ).not.toBeInTheDocument();
  });
});
