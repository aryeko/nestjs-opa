/** `pnpm charts` groups the tables of RESULTS.md, marks the best three in each group, and draws SVG files from them for GitHub's light and dark themes. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { argv } from 'node:process';
import { fileURLToPath } from 'node:url';

interface Bar {
  name: string;
  value: number;
  /** The number as the table has it, so that 2.30 stays 2.30. */
  label?: string;
  ours: boolean;
  /** Set on the first bar of a group. */
  heading?: string;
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

/** The setups that only the test with changing permissions has, or that matter only there. */
const changingNames: Record<string, string> = {
  ...names,
  'nestjs-spicedb-fresh': 'nestjs-spicedb, fullyConsistent',
  'casbin-messages': 'Casbin, message per change',
  'casbin-reload': 'Casbin, full reload',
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

/** Contenders only compete with others that work the same way, because each way suits different apps. */
const groups: Record<string, string[]> = {
  'Permission servers': [
    'openfga',
    'openfga-cached',
    'permify',
    'permify-cached',
    'spicedb-raw',
    'spicedb-raw-bulk',
    'nestjs-spicedb',
    'nestjs-spicedb-fresh',
    'nestjs-spicedb-opa',
  ],
  'The app’s own database': ['sql', 'cerbos', 'casl'],
  'A copy in each app’s memory': ['casbin', 'casbin-messages', 'casbin-reload'],
};

/** The tables by contender, with what is best in each column after the name. Columns without a rule get no medals. */
const contenderTables: Record<string, ('low' | 'high')[]> = {
  'One check, ms per request': ['low', 'low', 'low', 'high'],
  'By depth, and a page of 50, p95 in ms': ['low', 'low', 'low', 'low'],
  'Memory after the run, MiB': [],
  'p95 per check in ms, by number of relationships': ['low', 'low', 'low'],
  'App memory in MiB, by number of relationships': [],
  'Highest rate with p99 under 50 ms, by app instances': ['high', 'high', 'high'],
  'How long a user still gets in after losing access, ms': [],
  'How long a user is still kept out after getting access, ms': [],
  'Time per change, and p95 of other requests, ms': [],
};
const MEDALS = ['🥇', '🥈', '🥉'];

/** Marks the best three of each column within a group. Equal numbers share a place. */
function withMedals(rows: string[][], columns: ('low' | 'high')[]): string[][] {
  if (rows.length < 2) return rows;
  return rows.map((row) =>
    row.map((cell, c) => {
      const best = columns[c - 1];
      if (!best) return cell;
      const own = parseFloat(cell);
      const ahead = rows.filter((other) =>
        best === 'low' ? parseFloat(other[c]) < own : parseFloat(other[c]) > own,
      ).length;
      return MEDALS[ahead] ? `${cell} ${MEDALS[ahead]}` : cell;
    }),
  );
}

/** Groups the tables by contender and gives the medals. Takes a new report as well as tables that already have them. */
export function arrange(markdown: string): string {
  const lines = markdown.split('\n').map((line) => (line.startsWith('|') ? line.replace(/ *(🥇|🥈|🥉)/gu, '') : line));
  for (const [heading, columns] of Object.entries(contenderTables)) {
    const all = table(lines.join('\n'), heading);
    const first = lines.findIndex((line, i) => i > lines.indexOf(`### ${heading}`) && line.startsWith('|')) + 2;
    const rows = all.filter(([name]) => !name.startsWith('**'));
    const grouped = Object.entries(groups).flatMap(([group, members]) => [
      [`**${group}**`, ...rows[0].slice(1).map(() => '')],
      ...withMedals(
        rows.filter(([name]) => members.includes(name)),
        columns,
      ),
    ]);
    const baseline = rows.filter(([name]) => name === 'none');
    if (baseline.length + grouped.length - Object.keys(groups).length !== rows.length)
      throw new Error(`"${heading}" has a contender without a group`);
    lines.splice(first, all.length, ...[...baseline, ...grouped].map((row) => `| ${row.join(' | ')} |`));
  }
  return lines.join('\n');
}

function contenderBars(rows: string[][], column: number, labels: Record<string, string>): Bar[] {
  return rows
    .filter(([id]) => labels[id])
    .map((row) => ({
      name: labels[row[0]],
      value: parseFloat(row[column]),
      label: decimals(row[column]),
      ours: ['nestjs-spicedb', 'nestjs-spicedb-fresh'].includes(row[0]),
    }));
}

function groupedBars(rows: string[][], column: number, order: (a: Bar, b: Bar) => number, labels = names): Bar[] {
  return Object.entries(groups).flatMap(([heading, members]) =>
    contenderBars(
      rows.filter(([id]) => members.includes(id)),
      column,
      labels,
    )
      .sort(order)
      .map((bar, i) => (i === 0 ? { ...bar, heading } : bar)),
  );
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
  const outdated = (rows: string[][]): Bar[] =>
    groupedBars(rows, 5, quickest, changingNames).map((bar) => ({
      ...bar,
      label: undefined,
      value: Math.round(bar.value),
    }));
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
      bars: groupedBars(table(markdown, 'One check, ms per request'), 2, quickest),
    },
    {
      file: 'page',
      title: 'A page of 50 takes less than half the time of OpenFGA or Permify',
      subtitle: 'p95 in ms for one request that checks 50 documents, with 1,000,000 relationships. Lower is better.',
      bars: groupedBars(table(markdown, 'By depth, and a page of 50, p95 in ms'), 4, quickest),
    },
    {
      file: 'rate',
      title: 'One SpiceDB server handles fewer requests than OpenFGA or Permify',
      subtitle: 'Highest requests per second with p99 under 50 ms, 4 app instances. 16,000 is the most we asked for.',
      bars: groupedBars(
        table(markdown, 'Highest rate with p99 under 50 ms, by app instances'),
        3,
        (a, b) => b.value - a.value,
      ),
    },
    {
      file: 'changes',
      title: 'How long a user still gets in after losing access',
      subtitle: 'Longest time in ms, with 1,000,000 relationships and 4 app instances. Lower is better.',
      bars: outdated(table(markdown, 'How long a user still gets in after losing access, ms')),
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
  let bottom = first;
  const rows = bars.map(({ name, value, ours, heading, label = value.toLocaleString('en') }, i) => {
    if (heading) bottom += i ? step + 8 : step;
    const y = bottom;
    bottom += step;
    const width = (value / peak) * longest;
    const r = Math.min(4, width);
    const shape = `M${left} ${y}h${(width - r).toFixed(1)}a${r} ${r} 0 0 1 ${r} ${r}v${20 - 2 * r}a${r} ${r} 0 0 1 -${r} ${r}h-${(width - r).toFixed(1)}z`;
    const weight = ours ? ' font-weight="600"' : '';
    return [
      ...(heading
        ? [`  <text x="10" y="${y - 12}" font-weight="600" fill="${color.text}">${escape(heading)}</text>`]
        : []),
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
  const results = arrange(readFileSync(new URL('RESULTS.md', root), 'utf8'));
  writeFileSync(new URL('RESULTS.md', root), results);
  for (const chart of charts(results))
    for (const theme of ['light', 'dark'] as const)
      writeFileSync(new URL(`charts/${chart.file}-${theme}.svg`, root), draw(chart, theme));
}
