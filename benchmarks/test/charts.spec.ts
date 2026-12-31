import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { arrange, charts, draw } from '../src/charts.js';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

it.each(charts(read('RESULTS.md')))('charts/$file matches RESULTS.md (if not, run `pnpm charts`)', (chart) => {
  for (const theme of ['light', 'dark'] as const)
    expect(read(`charts/${chart.file}-${theme}.svg`)).toBe(draw(chart, theme));
});

it('has the groups and medals in RESULTS.md in the right places', () => {
  const spaces = (text: string) => text.replace(/ +/g, ' ').replace(/-+/g, '-');
  expect(spaces(arrange(read('RESULTS.md')))).toBe(spaces(read('RESULTS.md')));
});

it('gives medals within a group, the same one to equal numbers, and none to a group of one', () => {
  const lines = arrange(read('RESULTS.md')).split('\n');
  const rows = lines.slice(lines.indexOf('### Highest rate with p99 under 50 ms, by app instances'));
  const row = (name: string) => rows.find((line) => line.startsWith(`| ${name} |`));
  expect(row('permify')).toBe('| permify | 8000 🥇 | 12000 🥇 | 16000 🥇 |');
  expect(row('sql')).toBe('| sql | 8000 🥇 | 16000 🥇 | 16000 🥇 |');
  expect(row('casbin')).toBe('| casbin | 8000 | 16000 | 16000 |');
  const requests = lines.slice(lines.indexOf('### One check, ms per request'));
  expect(requests.find((line) => line.startsWith('| none |'))).not.toMatch(/🥇|🥈|🥉/u);
});

it('adds up the failures in the sync table', () => {
  const [sync] = charts(read('RESULTS.md'));
  expect(sync.bars.map(({ value }) => value)).toEqual([4830, 0, 20, 0]);
});
