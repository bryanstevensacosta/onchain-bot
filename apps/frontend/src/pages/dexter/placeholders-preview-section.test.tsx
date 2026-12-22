// @vitest-environment jsdom
import '@/test/setup';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/entities/dexter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/entities/dexter')>();
  return {
    ...actual,
    usePlaceholdersPreview: vi.fn(),
    useDisplayMaps: vi.fn(),
    useCreateDisplayMap: vi.fn(),
    useUpdateDisplayMap: vi.fn(),
    useDeleteDisplayMap: vi.fn(),
  };
});

import * as dexter from '@/entities/dexter';
import { PlaceholdersPreviewSection } from './placeholders-preview-section';

const SNAPSHOT = {
  address: '2o1wthqgEbeLr3Lxv4LtBYHtFTbMK4TmSr9U5RsPpump',
  chain: 'solana',
  symbol: 'CHALE',
  name: 'Chale',
  launchpadId: 'pump-fun',
  timeframe: null,
  updatedAt: '2026-12-21T06:00:00.000Z',
};

const PLACEHOLDERS_WITH_SNAPSHOT = [
  {
    key: 'headerIcon',
    type: 'derived',
    nullable: true,
    example: '[💊](https://example.com)',
    description: 'Header icon link',
    previewValue:
      '[💊](https://pump.fun/coin/2o1wthqgEbeLr3Lxv4LtBYHtFTbMK4TmSr9U5RsPpump)',
    displayMapKeys: ['launchpad', 'launchpadName', 'chain'],
  },
  {
    key: 'fdvUsd',
    type: 'money',
    nullable: true,
    example: '95B',
    previewValue: '23\\.3K',
    displayMapKeys: [],
  },
  {
    key: 'staleBadge',
    type: 'derived',
    nullable: true,
    example: '`[5m]`',
    previewValue: '',
    displayMapKeys: [],
  },
];

const DISPLAY_MAPS = [
  {
    id: 'dm-chain-sol',
    placeholderKey: 'chain',
    matchValue: 'solana',
    display: '🟣',
    createdAt: '2026-10-01T00:00:00.000Z',
  },
  {
    id: 'dm-lp-pump',
    placeholderKey: 'launchpad',
    matchValue: 'pump-fun',
    display: '💊',
    createdAt: '2026-10-01T00:00:00.000Z',
  },
  {
    id: 'dm-lp-bonk',
    placeholderKey: 'launchpad',
    matchValue: 'bonk-fun',
    display: '🐶',
    createdAt: '2026-10-01T00:00:00.000Z',
  },
];

function idleMutation() {
  return {
    mutate: vi.fn(),
    isPending: false,
    isError: false,
    error: null,
    reset: vi.fn(),
  };
}

function mockDefaults(
  snapshot: typeof SNAPSHOT | null = SNAPSHOT,
  placeholders: ReadonlyArray<dexter.PlaceholderPreviewInfo> = PLACEHOLDERS_WITH_SNAPSHOT,
) {
  vi.mocked(dexter.usePlaceholdersPreview).mockReturnValue({
    data: { command: 'ca', snapshot, placeholders },
    isPending: false,
    isError: false,
  } as unknown as ReturnType<typeof dexter.usePlaceholdersPreview>);
  vi.mocked(dexter.useDisplayMaps).mockReturnValue({
    data: DISPLAY_MAPS,
    isPending: false,
    isError: false,
  } as unknown as ReturnType<typeof dexter.useDisplayMaps>);
  vi.mocked(dexter.useCreateDisplayMap).mockReturnValue(
    idleMutation() as unknown as ReturnType<typeof dexter.useCreateDisplayMap>,
  );
  vi.mocked(dexter.useUpdateDisplayMap).mockReturnValue(
    idleMutation() as unknown as ReturnType<typeof dexter.useUpdateDisplayMap>,
  );
  vi.mocked(dexter.useDeleteDisplayMap).mockReturnValue(
    idleMutation() as unknown as ReturnType<typeof dexter.useDeleteDisplayMap>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PlaceholdersPreviewSection', () => {
  it('renders Telegram view via parseMarkdownV2 (zero duplicate dexter-markdown-render testids), Raw view, and explicit empty marker', () => {
    mockDefaults();
    render(<PlaceholdersPreviewSection />);

    expect(
      screen.getByTestId('dexter-placeholders-snapshot-banner'),
    ).toHaveTextContent('$CHALE');
    expect(screen.queryAllByTestId('dexter-markdown-render')).toHaveLength(0);

    // Telegram view unescapes MarkdownV2 and turns links into anchors.
    expect(
      screen.getByTestId('dexter-placeholder-row-fdvUsd'),
    ).toHaveTextContent('23.3K');
    const headerRow = screen.getByTestId('dexter-placeholder-row-headerIcon');
    expect(headerRow.querySelector('a')).toHaveAttribute(
      'href',
      'https://pump.fun/coin/2o1wthqgEbeLr3Lxv4LtBYHtFTbMK4TmSr9U5RsPpump',
    );

    // Silent '' renders explicit empty copy rather than static example.
    const staleRow = screen.getByTestId('dexter-placeholder-row-staleBadge');
    expect(staleRow).toHaveTextContent('— (empty for $CHALE)');
    expect(staleRow).not.toHaveTextContent('`[5m]`');

    // Toggle to Raw view shows exact escaped MarkdownV2.
    fireEvent.click(screen.getByTestId('dexter-placeholders-view-raw'));
    expect(
      screen.getByTestId('dexter-placeholder-row-fdvUsd'),
    ).toHaveTextContent('23\\.3K');
    expect(
      screen.getByTestId('dexter-placeholder-row-headerIcon'),
    ).toHaveTextContent('[💊](https://pump.fun/coin/');
  });

  it('falls back to static examples with banner guidance when snapshot is null', () => {
    mockDefaults(
      null,
      PLACEHOLDERS_WITH_SNAPSHOT.map((p) => ({ ...p, previewValue: null })),
    );
    render(<PlaceholdersPreviewSection />);

    expect(
      screen.getByTestId('dexter-placeholders-snapshot-banner'),
    ).toHaveTextContent('No snapshot saved yet');
    expect(
      screen.getByTestId('dexter-placeholder-row-fdvUsd'),
    ).toHaveTextContent('95B');
    expect(
      screen.getByTestId('dexter-placeholders-mode-non-empty'),
    ).toBeDisabled();
  });

  it('supports Non-empty and Mapped filter pills, cross-filters Display Maps via chip, and highlights active snapshot rows', () => {
    mockDefaults();
    render(<PlaceholdersPreviewSection />);

    // Active snapshot highlights matching chain & launchpad rows.
    expect(
      screen.getByTestId('dexter-display-active-dm-chain-sol'),
    ).toHaveTextContent('in snapshot');
    expect(
      screen.getByTestId('dexter-display-active-dm-lp-pump'),
    ).toHaveTextContent('in snapshot');
    expect(screen.queryByTestId('dexter-display-active-dm-lp-bonk')).toBeNull();

    // Non-empty hides staleBadge.
    fireEvent.click(screen.getByTestId('dexter-placeholders-mode-non-empty'));
    expect(
      screen.queryByTestId('dexter-placeholder-row-staleBadge'),
    ).toBeNull();
    expect(
      screen.getByTestId('dexter-placeholder-row-fdvUsd'),
    ).toBeInTheDocument();

    // Mapped keeps only headerIcon.
    fireEvent.click(screen.getByTestId('dexter-placeholders-mode-mapped'));
    expect(
      screen.getByTestId('dexter-placeholder-row-headerIcon'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('dexter-placeholder-row-fdvUsd')).toBeNull();

    // Clicking launchpad chip filters Display Maps panel right pane.
    fireEvent.click(
      screen.getByTestId('dexter-placeholder-map-chip-headerIcon-launchpad'),
    );
    expect(screen.queryByTestId('dexter-display-row-dm-chain-sol')).toBeNull();
    expect(
      screen.getByTestId('dexter-display-row-dm-lp-pump'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('dexter-display-row-dm-lp-bonk'),
    ).toBeInTheDocument();

    // Free-text client-side search filters by matchValue without API error.
    fireEvent.change(screen.getByTestId('dexter-display-filter'), {
      target: { value: 'bonk' },
    });
    expect(screen.queryByTestId('dexter-display-row-dm-lp-pump')).toBeNull();
    expect(
      screen.getByTestId('dexter-display-row-dm-lp-bonk'),
    ).toBeInTheDocument();

    // Create modal preselects currently filtered dimension ('launchpad').
    fireEvent.click(screen.getByTestId('dexter-display-create'));
    expect(
      (screen.getByTestId('dexter-display-form-key') as HTMLSelectElement)
        .value,
    ).toBe('launchpad');
  });

  it('degrades cleanly on API errors and non-array stub responses', () => {
    vi.mocked(dexter.usePlaceholdersPreview).mockReturnValue({
      data: undefined,
      isPending: false,
      isError: true,
    } as unknown as ReturnType<typeof dexter.usePlaceholdersPreview>);
    vi.mocked(dexter.useDisplayMaps).mockReturnValue({
      data: {},
      isPending: false,
      isError: false,
    } as unknown as ReturnType<typeof dexter.useDisplayMaps>);
    vi.mocked(dexter.useCreateDisplayMap).mockReturnValue(
      idleMutation() as unknown as ReturnType<
        typeof dexter.useCreateDisplayMap
      >,
    );
    vi.mocked(dexter.useUpdateDisplayMap).mockReturnValue(
      idleMutation() as unknown as ReturnType<
        typeof dexter.useUpdateDisplayMap
      >,
    );
    vi.mocked(dexter.useDeleteDisplayMap).mockReturnValue(
      idleMutation() as unknown as ReturnType<
        typeof dexter.useDeleteDisplayMap
      >,
    );

    render(<PlaceholdersPreviewSection />);
    expect(screen.getByTestId('dexter-placeholders-empty')).toBeInTheDocument();
    expect(screen.getByTestId('dexter-display-empty')).toBeInTheDocument();
  });
});
