/** `pnpm charts` marks the best three in the tables of RESULTS.md, and draws SVG files from them for GitHub's light and dark themes. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { argv } from 'node:process';
import { fileURLToPath } from 'node:url';

interface Bar {
  name: string;
  value: number;
  /** The number as the table has it, so that 2.30 stays 2.30. */
  label?: string;
  ours: boolean;
}

export interface Chart {
  file: string;
  title: string;
  subtitle: string;
  bars: Bar[];
}

const names: Record<string, string> = {
  casbin: 'Casbin',
  sql: 'Hand-written SQL',
  cerbos: 'Cerbos',
  openfga: 'OpenFGA',
  'openfga-cached': 'OpenFGA, cached',
  permify: 'Permify',
  'permify-cached': 'Permify, bigger cache',
  casl: 'CASL',
  'spicedb-raw': 'SpiceDB client',
  'nestjs-spicedb': 'nestjs-spicedb',
  'nestjs-spicedb-opa': 'nestjs-spicedb + OPA',
};

/** The rows of the first table under a heading. */
function table(markdown: string, heading: string): string[][] {
  const lines = markdown.split('\n');
  const start = lines.indexOf(`### ${heading}`);
  if (start < 0) throw new Error(`RESULTS.md has no "${heading}"`);
  const from = lines.findIndex((line, i) => i > start && line.startsWith('|'));
  const length = lines.slice(from).findIndex((line) => !line.startsWith('|'));
  return lines.slice(from + 2, length < 0 ? undefined : from + length).map((line) =>
    line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim()),
  );
}

const decimals = (cell: string) => /^\d+\.\d+/.exec(cell)?.[0];

/** The tables to rank, with what is best in each column after the name. */
const ranked: Record<string, ('low' | 'high')[]> = {
  'One check, ms per request': ['low', 'low', 'low', 'high'],
  'By depth, and a page of 50, p95 in ms': ['low', 'low', 'low', 'low'],
  'p95 per check in ms, by number of relationships': ['low', 'low', 'low'],
  'Highest rate with p99 under 50 ms, by app instances': ['high', 'high', 'high'],
};
const MEDALS = ['🥇', '🥈', '🥉'];

/** Marks the best three of each column. Equal numbers share a place, and `none` doesn't compete. */
export function withMedals(markdown: string): string {
  const lines = markdown.split('\n').map((line) => (line.startsWith('|') ? line.replace(/ *(🥇|🥈|🥉)/gu, '') : line));
  for (const [heading, columns] of Object.entries(ranked)) {
    const rows = table(lines.join('\n'), heading);
    const first = lines.findIndex((line, i) => i > lines.indexOf(`### ${heading}`) && line.startsWith('|')) + 2;
    const competing = rows.filter(([name]) => name !== 'none');
    rows.forEach((row, i) => {
      if (!competing.includes(row)) return;
      const cells = columns.map((best, c) => {
        const own = parseFloat(row[c + 1]);
        const ahead = competing.filter((other) => {
          const value = parseFloat(other[c + 1]);
          return best === 'low' ? value < own : value > own;
        });
        return [row[c + 1], MEDALS[ahead.length]].filter(Boolean).join(' ');
      });
      lines[first + i] = `| ${[row[0], ...cells, ...row.slice(columns.length + 1)].join(' | ')} |`;
    });
  }
  return lines.join('\n');
}

function contenderBars(rows: string[][], column: number): Bar[] {
  return rows
    .filter(([id]) => names[id])
    .map((row) => ({
      name: names[row[0]],
      value: parseFloat(row[column]),
      label: decimals(row[column]),
      ours: row[0] === 'nestjs-spicedb',
    }));
}

export function charts(markdown: string): Chart[] {
  const failures = table(markdown, 'After a failure, all rounds together');
  const wrong = (failure: string, mode: string) =>
    failures
      .filter((row) => row[0] === failure && row[2] === mode)
      .reduce((sum, row) => sum + Number(row[4]) + Number(row[5]), 0);
  const failureBars = (failure: string, label: string): Bar[] => [
    { name: `${label}: write after commit`, value: wrong(failure, 'after-commit'), ours: false },
    { name: `${label}: nestjs-spicedb-sync`, value: wrong(failure, 'outbox'), ours: true },
  ];
  const quickest = (a: Bar, b: Bar) => a.value - b.value;
  return [
    {
      file: 'sync',
      title: 'nestjs-spicedb-sync lost no changes when something failed',
      subtitle: 'Wrong permissions left in SpiceDB, in 6 runs of each failure. Lower is better.',
      bars: [...failureBars('spicedb down', 'SpiceDB down'), ...failureBars('app killed', 'App killed')],
    },
    {
      file: 'check',
      title: 'One check costs the same as with SpiceDB’s own client',
      subtitle: 'p95 in ms, with 1,000,000 relationships. Lower is better.',
      bars: contenderBars(table(markdown, 'One check, ms per request'), 2).sort(quickest),
    },
    {
      file: 'page',
      title: 'A page of 50 takes less than half the time of OpenFGA or Permify',
      subtitle: 'p95 in ms for one request that checks 50 documents, with 1,000,000 relationships. Lower is better.',
      bars: contenderBars(table(markdown, 'By depth, and a page of 50, p95 in ms'), 4).sort(quickest),
    },
    {
      file: 'rate',
      title: 'One SpiceDB server handles fewer requests than most others',
      subtitle: 'Highest requests per second with p99 under 50 ms, 4 app instances. 16,000 is the most we asked for.',
      bars: contenderBars(table(markdown, 'Highest rate with p99 under 50 ms, by app instances'), 3).sort(
        (a, b) => b.value - a.value,
      ),
    },
  ];
}

const themes = {
  light: { text: '#191919', quiet: '#59636e', axis: '#c8c8c8', ours: '#257de0', others: '#b4b8bd' },
  dark: { text: '#efefef', quiet: '#9198a1', axis: '#4a4f57', ours: '#338ced', others: '#5d646d' },
};
export type Theme = keyof typeof themes;

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export function draw({ title, subtitle, bars }: Chart, theme: Theme): string {
  const color = themes[theme];
  const left = 250;
  const longest = 420;
  const first = 72;
  const step = 30;
  const peak = Math.max(...bars.map(({ value }) => value));
  const bottom = first + bars.length * step;
  const rows = bars.map(({ name, value, ours, label = value.toLocaleString('en') }, i) => {
    const y = first + i * step;
    const width = (value / peak) * longest;
    const r = Math.min(4, width);
    const shape = `M${left} ${y}h${(width - r).toFixed(1)}a${r} ${r} 0 0 1 ${r} ${r}v${20 - 2 * r}a${r} ${r} 0 0 1 -${r} ${r}h-${(width - r).toFixed(1)}z`;
    const weight = ours ? ' font-weight="600"' : '';
    return [
      `  <text x="${left - 10}" y="${y + 15}" text-anchor="end" fill="${ours ? color.text : color.quiet}"${weight}>${escape(name)}</text>`,
      ...(value ? [`  <path d="${shape}" fill="${ours ? color.ours : color.others}"/>`] : []),
      `  <text x="${(left + width + 8).toFixed(1)}" y="${y + 15}" fill="${color.text}"${weight}>${label}</text>`,
    ].join('\n');
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 ${bottom + 8}" width="760" height="${bottom + 8}" role="img" aria-label="${escape(title)}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif" font-size="13">
  <text x="10" y="24" font-size="17" font-weight="600" fill="${color.text}">${escape(title)}</text>
  <text x="10" y="46" fill="${color.quiet}">${escape(subtitle)}</text>
${rows.join('\n')}
  <path d="M${left} ${first - 6}V${bottom - 4}" stroke="${color.axis}"/>
</svg>
`;
}

if (argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('../', import.meta.url);
  mkdirSync(new URL('charts', root), { recursive: true });
  const results = withMedals(readFileSync(new URL('RESULTS.md', root), 'utf8'));
  writeFileSync(new URL('RESULTS.md', root), results);
  for (const chart of charts(results))
    for (const theme of ['light', 'dark'] as const)
      writeFileSync(new URL(`charts/${chart.file}-${theme}.svg`, root), draw(chart, theme));
}
