/** Turns the raw results into tables. Every number is the median of the rounds, with the lowest and highest. */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

import type { Change } from './changes.js';

interface Phase {
  rate: number;
  achieved: number;
  dropped: number;
  p50: number;
  p95: number;
  p99: number;
  /** The share of answers that were wrong or an error. */
  wrong: number;
}

interface RequestResult {
  contender: string;
  size: number;
  round: number;
  instances: number;
  wrong: number;
  failed: number;
  memory: Record<string, number>;
  phases: Record<string, Phase>;
}

/** The limit for the "highest rate" tables. */
const LIMIT_MS = 50;

const read = <T>(directory: string): T[] =>
  existsSync(directory)
    ? readdirSync(directory)
        .filter((file) => file.endsWith('.json'))
        .map((file) => JSON.parse(readFileSync(`${directory}/${file}`, 'utf8')))
    : [];

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function groupBy<T>(list: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of list) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
}

const ms = (value: number) => value.toFixed(value < 10 ? 2 : 1);
function spread(values: number[]): string {
  if (!values.length) return '';
  const text = ms(median(values));
  return values.length > 1 ? `${text} (${ms(Math.min(...values))} to ${ms(Math.max(...values))})` : text;
}

function table(header: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}

/** The highest step at which nearly every request was sent and answered in time, with every lower step passing too. */
export function highestRate({ phases }: Pick<RequestResult, 'phases'>): number {
  let best = 0;
  const steps = Object.entries(phases)
    .filter(([name]) => name.startsWith('step_'))
    .map(([, phase]) => phase)
    .sort((a, b) => a.rate - b.rate);
  for (const step of steps) {
    if (step.p99 > LIMIT_MS || step.achieved < step.rate * 0.98 || step.wrong > 0.01) break;
    best = step.rate;
  }
  return best;
}

function requestTables(title: string, results: RequestResult[]): string {
  const groups = [...groupBy(results, (r) => r.contender)];
  const phase = (runs: RequestResult[], name: string, value: 'p50' | 'p95' | 'p99') =>
    spread(runs.flatMap((run) => (run.phases[name] ? [run.phases[name][value]] : [])));
  groups.sort(([, a], [, b]) => median(a.map((r) => r.phases.mixed.p95)) - median(b.map((r) => r.phases.mixed.p95)));
  return [
    `## ${title}`,
    '### One check, ms per request',
    table(
      ['Contender', 'p50', 'p95', 'p99', `Highest rate with p99 under ${LIMIT_MS} ms`, 'Errors'],
      groups.map(([name, runs]) => [
        name,
        phase(runs, 'mixed', 'p50'),
        phase(runs, 'mixed', 'p95'),
        phase(runs, 'mixed', 'p99'),
        String(median(runs.map(highestRate))),
        String(runs.reduce((sum, run) => sum + run.failed, 0)),
      ]),
    ),
    '### By depth, and a page of 50, p95 in ms',
    table(
      ['Contender', '1 folder', '3 folders', '10 folders', 'Page of 50'],
      groups.map(([name, runs]) => [
        name,
        ...['depth_1', 'depth_3', 'depth_10', 'page'].map((p) => phase(runs, p, 'p95')),
      ]),
    ),
    '### Memory after the run, MiB',
    table(
      ['Contender', 'App', 'Engine'],
      groups.map(([name, runs]) => [
        name,
        String(median(runs.map((run) => run.memory['app-1']))),
        Object.keys(runs[0].memory)
          .filter((service) => !service.startsWith('app-') && service !== 'postgres')
          .map((service) => `${service} ${median(runs.map((run) => run.memory[service]))}`)
          .join(', '),
      ]),
    ),
  ].join('\n\n');
}

function matrix(
  title: string,
  results: RequestResult[],
  column: (result: RequestResult) => number,
  cell: (runs: RequestResult[]) => string,
): string {
  const columns = [...new Set(results.map(column))].sort((a, b) => a - b);
  return [
    `### ${title}`,
    table(
      ['Contender', ...columns.map((c) => c.toLocaleString('en'))],
      [...groupBy(results, (r) => r.contender)].map(([name, runs]) => [
        name,
        ...columns.map((c) => {
          const matching = runs.filter((run) => column(run) === c);
          return matching.length ? cell(matching) : '';
        }),
      ]),
    ),
  ].join('\n\n');
}

interface SyncTiming {
  command: string;
  mode: string;
  p50: number;
  p95: number;
  p99: number;
}

interface FaultResult {
  fault: string;
  writers: number;
  mode: string;
  rows: number;
  missing: number;
  leftOver: number;
  seconds: number;
}

function syncTables(results: (SyncTiming | FaultResult)[]): string {
  const timings = results.filter((r): r is SyncTiming => 'command' in r);
  const faults = results.filter((r): r is FaultResult => 'fault' in r);
  return [
    '## Sync',
    '### Time per save, and until a new grant works, ms',
    table(
      ['Test', 'Mode', 'p50', 'p95', 'p99'],
      [...groupBy(timings, (r) => `${r.command}|${r.mode}`)].map(([key, runs]) => [
        ...key.split('|'),
        spread(runs.map((r) => r.p50)),
        spread(runs.map((r) => r.p95)),
        spread(runs.map((r) => r.p99)),
      ]),
    ),
    '### After a failure, all rounds together',
    table(
      ['Failure', 'Apps', 'Mode', 'Rows', 'Grants missing', 'Revoked but still working', 'Longest time to match, s'],
      [...groupBy(faults, (r) => `${r.fault}|${r.writers}|${r.mode}`)].map(([key, runs]) => {
        const sum = (value: (r: FaultResult) => number) => runs.reduce((total, r) => total + value(r), 0);
        const matched = runs.every((r) => !r.missing && !r.leftOver);
        return [
          ...key.split('|'),
          String(sum((r) => r.rows)),
          String(sum((r) => r.missing)),
          String(sum((r) => r.leftOver)),
          matched ? Math.max(...runs.map((r) => r.seconds)).toFixed(1) : 'never',
        ];
      }),
    ),
  ].join('\n\n');
}

interface ChangesResult {
  contender: string;
  size: number;
  instances: number;
  failed: number;
  before: { p95: number };
  during: { p95: number; p99: number; wrong: number };
  changes: Change[];
}

function changesTables(results: ChangesResult[]): string {
  const percentile = (values: number[], share: number) =>
    [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))];
  const groups = [...groupBy(results, (r) => r.contender)];
  const outdated = (kind: Change['kind']) =>
    table(
      ['Contender', 'Changes', 'Followed by an outdated answer', 'p50', 'p95', 'Longest', 'Never right'],
      groups.map(([name, runs]) => {
        const changes = runs.flatMap((run) => run.changes.filter((change) => change.kind === kind));
        const times = changes.map((change) => change.outdated);
        const share = changes.filter((change) => change.outdated > 0).length / changes.length;
        return [
          name,
          String(changes.length),
          `${(share * 100).toFixed(0)}%`,
          ms(percentile(times, 0.5)),
          ms(percentile(times, 0.95)),
          ms(Math.max(...times)),
          String(changes.filter((change) => change.never).length),
        ];
      }),
    );
  return [
    `## Changes, ${results[0].size.toLocaleString('en')} relationships and ${results[0].instances} app instances`,
    '### How long a user still gets in after losing access, ms',
    outdated('revoke'),
    '### How long a user is still kept out after getting access, ms',
    outdated('grant'),
    '### Time per change, and p95 of other requests, ms',
    table(
      ['Contender', 'Change p50', 'Change p95', 'Requests before', 'Requests during', 'Wrong', 'Errors'],
      groups.map(([name, runs]) => {
        const took = runs.flatMap((run) => run.changes.map((change) => change.took));
        return [
          name,
          ms(percentile(took, 0.5)),
          ms(percentile(took, 0.95)),
          spread(runs.map((run) => run.before.p95)),
          spread(runs.map((run) => run.during.p95)),
          String(runs.reduce((sum, run) => sum + run.during.wrong, 0)),
          String(runs.reduce((sum, run) => sum + run.failed, 0)),
        ];
      }),
    ),
  ].join('\n\n');
}

export function writeReport(directory: string): string {
  const requests = read<RequestResult>(`${directory}/requests`);
  const instances = read<RequestResult>(`${directory}/instances`);
  const sizes = read<RequestResult>(`${directory}/sizes`);
  const sync = read<SyncTiming | FaultResult>(`${directory}/sync`);
  const parts = ['# Benchmark results'];
  if (requests.length)
    parts.push(requestTables(`Requests, ${requests[0].size.toLocaleString('en')} relationships`, requests));
  if (sizes.length || instances.length) parts.push('## Scale');
  if (sizes.length)
    parts.push(
      matrix(
        'p95 per check in ms, by number of relationships',
        sizes,
        (r) => r.size,
        (runs) => spread(runs.map((r) => r.phases.mixed.p95)),
      ),
      matrix(
        'App memory in MiB, by number of relationships',
        sizes,
        (r) => r.size,
        (runs) => String(median(runs.map((r) => r.memory['app-1']))),
      ),
    );
  if (instances.length)
    parts.push(
      matrix(
        `Highest rate with p99 under ${LIMIT_MS} ms, by app instances`,
        instances,
        (r) => r.instances,
        (runs) => String(median(runs.map(highestRate))),
      ),
    );
  const changes = read<ChangesResult>(`${directory}/changes`);
  for (const [, runs] of groupBy(changes, (r) => `${r.size}-${r.instances}`)) parts.push(changesTables(runs));
  if (sync.length) parts.push(syncTables(sync));
  const file = `${directory}/report.md`;
  writeFileSync(file, parts.join('\n\n') + '\n');
  return file;
}
