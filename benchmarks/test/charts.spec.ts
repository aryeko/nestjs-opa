import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { charts, draw, withMedals } from '../src/charts.js';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

it.each(charts(read('RESULTS.md')))('charts/$file matches RESULTS.md (if not, run `pnpm charts`)', (chart) => {
  for (const theme of ['light', 'dark'] as const)
    expect(read(`charts/${chart.file}-${theme}.svg`)).toBe(draw(chart, theme));
});

it('has the medals in RESULTS.md in the right places', () => {
  const spaces = (text: string) => text.replace(/ +/g, ' ').replace(/-+/g, '-');
  expect(spaces(withMedals(read('RESULTS.md')))).toBe(spaces(read('RESULTS.md')));
});

it('gives equal numbers the same medal, and none to `none`', () => {
  const rows = withMedals(read('RESULTS.md')).split('\n');
  const from = rows.indexOf('### Highest rate with p99 under 50 ms, by app instances');
  const firstPlaces = rows.slice(from).filter((row) => row.includes('16000 🥇'));
  expect(firstPlaces.map((row) => row.split('|')[1].trim())).toEqual(['casbin', 'permify', 'sql']);
  expect(rows.filter((row) => row.startsWith('| none')).join()).not.toMatch(/🥇|🥈|🥉/u);
});

it('adds up the failures in the sync table', () => {
  const [sync] = charts(read('RESULTS.md'));
  expect(sync.bars.map(({ value }) => value)).toEqual([4830, 0, 20, 0]);
});
