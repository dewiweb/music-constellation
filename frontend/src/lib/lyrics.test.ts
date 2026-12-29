import { describe, expect, it } from 'vitest';

import { activeLyricIndex, parseLyrics } from './lyrics';

describe('parseLyrics', () => {
  it('parses and sorts synchronized LRC lines', () => {
    const lines = parseLyrics('[00:12.50] second\n[00:01.00] first\n[00:12.50] same time');
    expect(lines).toEqual([
      { timeSeconds: 1, text: 'first' },
      { timeSeconds: 12.5, text: 'second' },
      { timeSeconds: 12.5, text: 'same time' },
    ]);
  });

  it('keeps unsynchronized lyrics as plain text', () => {
    expect(parseLyrics('hello\n\nworld')).toEqual([
      { timeSeconds: null, text: 'hello' },
      { timeSeconds: null, text: 'world' },
    ]);
  });

  it('splits several timestamped segments stored on one line', () => {
    expect(parseLyrics('[00:10.50] first part [00:12.75] second part')).toEqual([
      { timeSeconds: 10.5, text: 'first part' },
      { timeSeconds: 12.75, text: 'second part' },
    ]);
  });

  it('removes inline word timestamps while keeping lyric text', () => {
    expect(parseLyrics('[00:09.00] <00:09.00>Oh, <00:09.78>yes')).toEqual([
      { timeSeconds: 9, text: 'Oh, yes' },
    ]);
  });

  it('finds the active synchronized line', () => {
    const lines = parseLyrics('[00:01.00] first\n[00:05.00] second');
    expect(activeLyricIndex(lines, 0.5)).toBe(-1);
    expect(activeLyricIndex(lines, 1.2)).toBe(0);
    expect(activeLyricIndex(lines, 6)).toBe(1);
  });
});
