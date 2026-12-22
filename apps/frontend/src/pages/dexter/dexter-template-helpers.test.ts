// @vitest-environment jsdom
import '@/test/setup';

import { describe, expect, it } from 'vitest';

import {
  extractBodyPlaceholders,
  formatStaleAge,
  groupTemplatesByCommand,
  insertTextAtSelection,
} from './dexter-template-helpers';

/**
 * Stale-age copy (dexter plan todo 19b1): the disclosure badge
 * renders a human age from `staleAgeMs`, with `staleAsOf`/fallback
 * copy when the age is unusable — never a raw number, always
 * English (dexter page convention).
 */
describe('formatStaleAge (stale disclosure copy)', () => {
  it('renders sub-minute ages as just now', () => {
    expect(formatStaleAge(0)).toBe('just now');
    expect(formatStaleAge(59_999)).toBe('just now');
  });

  it('renders minutes / hours / days rungs', () => {
    expect(formatStaleAge(5 * 60_000)).toBe('5m ago');
    expect(formatStaleAge(3 * 3_600_000)).toBe('3h ago');
    expect(formatStaleAge(47 * 3_600_000)).toBe('47h ago');
    expect(formatStaleAge(50 * 3_600_000)).toBe('2d ago');
  });

  it('clamps negative ages to just now', () => {
    expect(formatStaleAge(-5)).toBe('just now');
  });

  it('falls back to the as-of date, then to generic copy', () => {
    expect(formatStaleAge(null, '2026-10-06T12:00:00.000Z')).toBe(
      'on 2026-10-06',
    );
    expect(formatStaleAge(undefined, null)).toBe('some time ago');
    expect(formatStaleAge(Number.NaN)).toBe('some time ago');
  });
});

describe('extractBodyPlaceholders', () => {
  it('extracts unique placeholder keys in first-seen order', () => {
    expect(
      extractBodyPlaceholders('*{{symbol}}* {{fdvUsd}} {{symbol}} {{name}}'),
    ).toEqual(['symbol', 'fdvUsd', 'name']);
  });

  it('returns empty array when no placeholders are present', () => {
    expect(extractBodyPlaceholders('')).toEqual([]);
    expect(extractBodyPlaceholders('plain text with {single}')).toEqual([]);
  });
});

describe('insertTextAtSelection', () => {
  it('inserts at cursor when selectionStart equals selectionEnd', () => {
    expect(insertTextAtSelection('hello world', '{{symbol}}', 6, 6)).toEqual({
      nextText: 'hello {{symbol}}world',
      nextCursor: 16,
    });
  });

  it('replaces selected range when selectionStart < selectionEnd', () => {
    expect(insertTextAtSelection('hello world', '{{name}}', 6, 11)).toEqual({
      nextText: 'hello {{name}}',
      nextCursor: 14,
    });
  });

  it('clamps out-of-range and negative indices and handles reversed ranges', () => {
    expect(insertTextAtSelection('abc', 'X', -5, -2)).toEqual({
      nextText: 'Xabc',
      nextCursor: 1,
    });
    expect(insertTextAtSelection('abc', 'X', 99, 120)).toEqual({
      nextText: 'abcX',
      nextCursor: 4,
    });
    expect(insertTextAtSelection('abcdef', 'X', 4, 2)).toEqual({
      nextText: 'abXef',
      nextCursor: 3,
    });
  });

  it('appends at end when selection indices are null or undefined', () => {
    expect(insertTextAtSelection('abc', '{{fdvUsd}}', null, null)).toEqual({
      nextText: 'abc{{fdvUsd}}',
      nextCursor: 13,
    });
    expect(
      insertTextAtSelection('abc', '{{fdvUsd}}', undefined, undefined),
    ).toEqual({
      nextText: 'abc{{fdvUsd}}',
      nextCursor: 13,
    });
  });
});

describe('groupTemplatesByCommand', () => {
  it('groups in DEXTER_COMMANDS order, omits empty commands, and appends unknown commands', () => {
    const items = [
      { command: 'bare', name: 'RickBurpBot' },
      { command: 'custom', name: 'CustomOne' },
      { command: 'ca', name: 'full-dexter-v1' },
      { command: 'c', name: 'chart-v1' },
      { command: 'ca', name: 'compact-rick-v1' },
    ];
    expect(groupTemplatesByCommand(items)).toEqual([
      {
        command: 'ca',
        items: [
          { command: 'ca', name: 'full-dexter-v1' },
          { command: 'ca', name: 'compact-rick-v1' },
        ],
      },
      { command: 'c', items: [{ command: 'c', name: 'chart-v1' }] },
      { command: 'bare', items: [{ command: 'bare', name: 'RickBurpBot' }] },
      { command: 'custom', items: [{ command: 'custom', name: 'CustomOne' }] },
    ]);
  });

  it('returns empty array for empty input', () => {
    expect(groupTemplatesByCommand([])).toEqual([]);
  });
});
