import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { charts, draw } from '../src/charts.js';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

it.each(charts(read('RESULTS.md')))('charts/$file matches RESULTS.md (if not, run `pnpm charts`)', (chart) => {
  for (const theme of ['light', 'dark'] as const)
    expect(read(`charts/${chart.file}-${theme}.svg`)).toBe(draw(chart, theme));
});

it('adds up the failures in the sync table', () => {
  const [sync] = charts(read('RESULTS.md'));
  expect(sync.bars.map(({ value }) => value)).toEqual([4830, 0, 20, 0]);
});
