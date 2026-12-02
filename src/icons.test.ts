import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { quotedWords } from '../scripts/icons.mjs';

/** Planda serves its own icon font with only the icons it uses (scripts/icons.mjs). */
describe('the icon font', () => {
  it('has every icon the code uses (if not, run node scripts/icons.mjs)', () => {
    const lines = (path: string) => new Set(readFileSync(path, 'utf8').split('\n').filter(Boolean));
    const every = lines('scripts/material-symbols.txt');
    const inFont = lines('public/fonts/icons.txt');
    const used = [...(quotedWords(['src', 'public']) as Set<string>)].filter((w) => every.has(w));
    expect(used.filter((w) => !inFont.has(w))).toEqual([]);
  });
});
