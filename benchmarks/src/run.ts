/**
 * Runs the benchmark: `pnpm bench <requests|scale|changes|sync|report|open|down> [--quick]`.
 * Needs Docker. Everything it creates belongs to the compose project `nestjs-spicedb-bench`.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { changingContenders } from './contenders/changing.js';
import { contenders } from './contenders/index.js';
import type { Change } from './changes.js';
import { random } from './dataset.js';
import { cpuLayout } from './layout.js';
import { claimResults, codeVersion } from './manifest.js';
import { writeQuestions } from './questions.js';
import { writeReport } from './report.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const dataDirectory = `${root}.data`;
const resultsDirectory = `${dataDirectory}/results${process.argv.includes('--quick') ? '-quick' : ''}`;
const quick = process.argv.includes('--quick');
const project = 'nestjs-spicedb-bench';

const ENGINES = [
  ...new Set(
    [...Object.values(contenders), ...Object.values(changingContenders)].flatMap((contender) => contender.services),
  ),
];
const APPS = ['app-1', 'app-2', 'app-3', 'app-4'];
const MONITORING = ['prometheus', 'grafana', 'postgres-exporter', 'monitor'];

const requestSettings = quick
  ? {
      RATE: 100,
      WARMUP_SECONDS: 5,
      MIXED_SECONDS: 10,
      DEPTH_SECONDS: 5,
      PAGE_RATE: 5,
      PAGE_SECONDS: 6,
      STEP_SECONDS: 3,
    }
  : {
      RATE: 200,
      WARMUP_SECONDS: 20,
      MIXED_SECONDS: 60,
      DEPTH_SECONDS: 15,
      PAGE_RATE: 20,
      PAGE_SECONDS: 15,
      STEP_SECONDS: 5,
    };
const STEPS = quick ? [500, 1000, 2000] : [500, 1000, 2000, 3000, 4000, 5000, 6000, 8000];

const execute = promisify(execFile);
const environment: NodeJS.ProcessEnv = { ...process.env };

async function docker(args: string[], env: Record<string, string> = {}): Promise<string> {
  try {
    const { stdout } = await execute('docker', args, {
      cwd: root,
      env: { ...environment, ...env },
      maxBuffer: 64 * 1024 * 1024,
    });
    return stdout;
  } catch (error) {
    const { stdout, stderr } = error as { stdout: string; stderr: string };
    throw new Error(`docker ${args.join(' ')} failed:\n${stdout}\n${stderr}`, { cause: error });
  }
}
const compose = (args: string[], env?: Record<string, string>) => docker(['compose', ...args], env);
const tool = (args: string[], env: Record<string, string> = {}, service = 'tools') =>
  compose([
    'run',
    '--rm',
    '-T',
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    service,
    'node',
    ...args,
  ]);
const postgres = (database: string, sql: string) =>
  compose(['exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-q', '-v', 'ON_ERROR_STOP=1', database, '-c', sql]);

function log(message: string) {
  console.log(`${new Date().toISOString().slice(11, 19)} ${message}`);
}

const databases = ['app', 'spicedb', 'openfga', 'permify'];
const loadedFile = `${dataDirectory}/loaded.json`;

/** Fills every store with a dataset of this size, unless this version of the code already did. */
async function prepare(size: number) {
  await compose(['up', '-d', ...MONITORING]);
  const wanted = JSON.stringify({ size, ...codeVersion(root) });
  if (existsSync(loadedFile) && readFileSync(loadedFile, 'utf8') === wanted) return;
  rmSync(loadedFile, { force: true });
  log(`loading ${size.toLocaleString('en')} relationships into every store`);
  await compose(['rm', '-sfv', ...ENGINES, ...APPS, 'monitor', 'postgres-exporter', 'postgres']);
  await compose(['rm', '-sfv', 'spicedb-migrate', 'openfga-migrate']);
  await docker(['volume', 'rm', '-f', `${project}_postgres`]);
  await compose(['up', '-d', '--wait', 'postgres', 'spicedb', 'openfga', 'permify']);
  for (const target of ['app', 'spicedb', 'openfga', 'permify']) {
    const output = await tool([`--max-old-space-size=8192`, 'dist/load.js', target, String(size)]);
    log(output.trim());
  }
  for (const database of databases) await postgres(database, 'VACUUM (ANALYZE)');
  await postgres('postgres', 'CHECKPOINT');
  writeQuestions(dataDirectory, size);
  await compose(['up', '-d', ...MONITORING]);
  writeFileSync(loadedFile, wanted);
}

/** Starts one contender from cold, with nothing else running but Postgres and the monitoring. */
async function startContender(name: string, instances: number, changing = false): Promise<string[]> {
  const { services } = (changing ? changingContenders : contenders)[name];
  const apps = APPS.slice(0, instances);
  await compose(['rm', '-sf', ...ENGINES, ...APPS]);
  if (services.length) await compose(['up', '-d', '--wait', ...services]);
  await compose(['up', '-d', '--wait', ...apps], { CONTENDER: name, CHANGING: changing ? '1' : '0' });
  return apps;
}

async function verify(name: string) {
  if (name === 'none') return;
  await startContender(name, 1);
  log(`${name}: ${(await tool(['dist/verify.js'])).trim()}`);
}

/** Memory in MiB, by service. */
async function memory(services: string[]): Promise<Record<string, number>> {
  const units: Record<string, number> = { B: 1 / 1024 / 1024, KiB: 1 / 1024, MiB: 1, GiB: 1024 };
  const names = services.map((service) => `${project}-${service}-1`);
  const lines = (await docker(['stats', '--no-stream', '--format', '{{.Name}} {{.MemUsage}}', ...names]))
    .trim()
    .split('\n');
  return Object.fromEntries(
    lines.map((line) => {
      const [, service, amount, unit] = /^\S*bench-(\S+)-1 ([\d.]+)(\w+)/.exec(line)!;
      return [service, Math.round(Number(amount) * units[unit])];
    }),
  );
}

interface Run {
  test: string;
  contender: string;
  size: number;
  round: number;
  instances: number;
  steps: number[];
  settings?: Partial<typeof requestSettings>;
}

async function measure({ test, contender, size, round, instances, steps, settings }: Run) {
  const name = `${test}/${size}-${instances}-${contender}-${round}.json`;
  if (existsSync(`${resultsDirectory}/${name}`)) return; // from an earlier, interrupted run
  const apps = await startContender(contender, instances);
  mkdirSync(`${resultsDirectory}/${test}`, { recursive: true });
  const variables = {
    ...requestSettings,
    ...settings,
    STEPS: steps.join(','),
    CONTENDER: contender,
    SIZE: size,
    ROUND: round,
    TARGETS: apps.map((app) => `http://${app}:3000`).join(','),
    OUTPUT: 'k6.json',
  };
  const flags = Object.entries(variables).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
  await compose([
    'run',
    '--rm',
    '-T',
    'k6',
    'run',
    '--quiet',
    '--no-color',
    '-o',
    'experimental-prometheus-rw',
    ...flags,
    '/scripts/requests.js',
  ]);
  const result = JSON.parse(readFileSync(`${dataDirectory}/k6.json`, 'utf8'));
  const usage = await memory([...apps, ...contenders[contender].services, 'postgres']);
  writeFileSync(
    `${resultsDirectory}/${name}`,
    JSON.stringify({ contender, size, round, instances, memory: usage, ...result }, null, 2),
  );
  const { mixed } = result.phases;
  log(
    `${contender}, round ${round}${instances > 1 ? `, ${instances} instances` : ''}: ` +
      `p50 ${mixed.p50.toFixed(2)} ms, p95 ${mixed.p95.toFixed(2)} ms, p99 ${mixed.p99.toFixed(2)} ms` +
      (result.wrong ? `, ${(result.wrong * 100).toFixed(2)}% wrong or failed` : ''),
  );
}

/** A different order each round, so that no contender always runs first or after the same other one. */
function shuffled<T>(list: T[], seed: number): T[] {
  const next = random(seed);
  return list
    .map((item) => ({ item, order: next() }))
    .sort((a, b) => a.order - b.order)
    .map(({ item }) => item);
}

function only(names: string[]): string[] {
  const option = process.argv.find((arg) => arg.startsWith('--only='))?.slice('--only='.length);
  return option ? names.filter((name) => option.split(',').includes(name)) : names;
}

function sizesOption(): number[] | undefined {
  const option = process.argv.find((arg) => arg.startsWith('--sizes='))?.slice('--sizes='.length);
  return option?.split(',').map(Number);
}

async function requests() {
  const size = quick ? 10_000 : 1_000_000;
  const names = only(Object.keys(contenders));
  await prepare(size);
  for (const name of names) await verify(name);
  for (let round = 1; round <= (quick ? 1 : 5); round++)
    for (const contender of shuffled(names, round))
      await measure({ test: 'requests', contender, size, round, instances: 1, steps: STEPS });
}

async function scale() {
  const rounds = quick ? 1 : 3;
  const names = only(['sql', 'casl', 'casbin', 'cerbos', 'openfga', 'openfga-cached', 'permify', 'nestjs-spicedb']);
  // Each size needs a full reload, so the biggest comes last and the data for more instances first.
  const instances = quick ? [2] : [1, 2, 4];
  const middle = quick ? 10_000 : 1_000_000;
  await prepare(middle);
  for (let round = 1; round <= rounds; round++)
    for (const count of instances)
      for (const contender of shuffled(names, round))
        await measure({
          test: 'instances',
          contender,
          size: middle,
          round,
          instances: count,
          steps: count === 1 ? STEPS : [...STEPS, ...(quick ? [] : [10_000, 12_000, 16_000])],
          settings: { MIXED_SECONDS: 10, DEPTH_SECONDS: 0, PAGE_SECONDS: 0 },
        });
  const sizes = sizesOption() ?? (quick ? [100_000] : [10_000, 100_000, 1_000_000]);
  for (const size of sizes) {
    await prepare(size);
    for (const name of names) await verify(name);
    for (let round = 1; round <= rounds; round++)
      for (const contender of shuffled(names, round))
        await measure({
          test: 'sizes',
          contender,
          size,
          round,
          instances: 1,
          steps: [],
          settings: { MIXED_SECONDS: quick ? 5 : 30, PAGE_SECONDS: 0, DEPTH_SECONDS: quick ? 0 : 10 },
        });
  }
}

function resultIn(output: string) {
  const line = output.split('\n').find((candidate) => candidate.startsWith('RESULT '));
  if (!line) throw new Error(`No result in:\n${output}`);
  return JSON.parse(line.slice('RESULT '.length));
}

/** Documents are shared and unshared while every instance serves requests. */
async function changes() {
  const size = sizesOption()?.[0] ?? (quick ? 10_000 : 1_000_000);
  const instances = quick ? 2 : 4;
  const names = only(Object.keys(changingContenders));
  await prepare(size);
  // If this is interrupted, a share may stay behind. The next run then loads everything again.
  const loaded = readFileSync(loadedFile, 'utf8');
  rmSync(loadedFile);
  await tool(['dist/changes.js', 'setup']);
  mkdirSync(`${resultsDirectory}/changes`, { recursive: true });
  for (let round = 1; round <= (quick ? 1 : 3); round++)
    for (const contender of shuffled(names, round)) {
      const file = `${resultsDirectory}/changes/${size}-${instances}-${contender}-${round}.json`;
      if (existsSync(file)) continue;
      const apps = await startContender(contender, instances, true);
      const result = resultIn(
        await tool(
          ['dist/changes.js', 'run'],
          {
            TARGETS: apps.map((app) => `http://${app}:3000`).join(','),
            SIZE: String(size),
            ROUND: String(round),
            RATE: quick ? '100' : '200',
            VISITORS: quick ? '10' : '20',
            WARMUP_SECONDS: quick ? '3' : '20',
            QUIET_SECONDS: quick ? '5' : '20',
            SECONDS: quick ? '1' : '120',
          },
          'visitors',
        ),
      );
      writeFileSync(file, JSON.stringify({ contender, size, round, instances, ...result }, null, 2));
      const revokes = (result.changes as Change[]).filter((change) => change.kind === 'revoke');
      log(
        `${contender}, round ${round}: after ${revokes.length} revokes, the user still got in for up to ` +
          `${Math.max(...revokes.map((change) => change.outdated)).toFixed(0)} ms; others' p95 ` +
          `${result.before.p95.toFixed(2)} ms before and ${result.during.p95.toFixed(2)} ms during` +
          (result.failed || result.during.wrong ? `, ${result.failed} failed, ${result.during.wrong} wrong` : ''),
      );
    }
  writeFileSync(loadedFile, loaded);
}

type Fault = 'none' | 'spicedb down' | 'app killed';

async function sync() {
  mkdirSync(`${resultsDirectory}/sync`, { recursive: true });
  const save = (name: string, value: object) =>
    writeFileSync(`${resultsDirectory}/sync/${name}.json`, JSON.stringify(value, null, 2));
  const done = (name: string) => existsSync(`${resultsDirectory}/sync/${name}.json`);

  await compose(['up', '-d', ...MONITORING]);
  await compose(['rm', '-sf', ...ENGINES, ...APPS]);
  await compose(['up', '-d', '--wait', 'postgres', 'spicedb']);

  for (let round = 1; round <= (quick ? 1 : 5); round++)
    for (const [command, mode] of shuffled(
      [
        ['save', 'none'],
        ['save', 'after-commit'],
        ['save', 'outbox'],
        ['visible', 'after-commit'],
        ['visible', 'outbox'],
      ],
      round,
    )) {
      const name = `${command}-${mode}-${round}`;
      if (done(name)) continue;
      await tool(['dist/sync.js', 'setup']);
      const result = resultIn(await tool(['dist/sync.js', command, mode]));
      save(name, { command, mode, round, ...result });
      log(`${command}, ${mode}, round ${round}: p50 ${result.p50.toFixed(2)} ms, p95 ${result.p95.toFixed(2)} ms`);
    }

  const faults: Fault[] = ['none', 'spicedb down', 'app killed'];
  for (let round = 1; round <= (quick ? 1 : 3); round++)
    for (const fault of faults)
      for (const writers of [1, 3])
        for (const mode of ['after-commit', 'outbox']) {
          const name = `fault-${fault.replace(' ', '-')}-${writers}-${mode}-${round}`;
          if (done(name)) continue;
          const result = { fault, writers, mode, round, ...(await withFault(fault, writers, mode)) };
          save(name, result);
          log(
            `${fault}, ${writers} app(s), ${mode}, round ${round}: ${result.missing} grants missing, ` +
              `${result.leftOver} revoked grants still working, out of ${result.rows} rows (${result.seconds.toFixed(1)} s)`,
          );
        }

  async function withFault(fault: Fault, writers: number, mode: string) {
    await tool(['dist/sync.js', 'setup']);
    const names = Array.from({ length: writers }, (_, i) => `${project}-writer-${i + 1}`);
    await docker(['rm', '-f', ...names]);
    const outageSeconds = quick ? 8 : 30;
    const until = Date.now() + (outageSeconds + 25) * 1000;
    for (const name of names)
      await compose([
        'run',
        '-d',
        '--name',
        name,
        '-e',
        `UNTIL=${until}`,
        'tools',
        'node',
        'dist/sync.js',
        'churn',
        mode,
      ]);
    await sleep(8000);
    if (fault === 'spicedb down') {
      await compose(['kill', 'spicedb']);
      await sleep(outageSeconds * 1000);
      await compose(['up', '-d', '--wait', 'spicedb']);
    }
    if (fault === 'app killed')
      for (let kill = 0; kill < 5; kill++) {
        const victim = names[kill % names.length];
        await docker(['kill', victim]);
        await docker(['start', victim]);
        await sleep(3000);
      }
    await sleep(Math.max(0, until - Date.now()) + 1000);
    const result = resultIn(await tool(['dist/sync.js', 'compare'], { PATIENCE_SECONDS: '60' }));
    const logs = await Promise.all(names.map((name) => docker(['logs', name])));
    const errors = logs.flatMap((text) =>
      text
        .split('\n')
        .filter((line) => line.startsWith('RESULT '))
        .map((line) => JSON.parse(line.slice(7))),
    );
    const unexpected = logs.join('\n').match(/^\w*Error: .*$/gm);
    if (unexpected) log(`${unexpected.length} unexpected errors in the apps, such as: ${unexpected[0]}`);
    await docker(['rm', '-f', ...names]);
    return { ...result, churn: errors };
  }
}

async function main() {
  const command = process.argv[2];
  const info = JSON.parse(await docker(['info', '--format', '{{json .}}']));
  Object.assign(environment, cpuLayout(info.NCPU, info.MemTotal));
  mkdirSync(resultsDirectory, { recursive: true });
  const machine = {
    cpus: info.NCPU,
    memoryGb: Math.round(info.MemTotal / 1024 ** 3),
    architecture: info.Architecture,
    system: info.OperatingSystem,
    quick,
    layout: cpuLayout(info.NCPU, info.MemTotal),
    ...codeVersion(root),
  };
  const commands: Record<string, () => Promise<void>> = {
    requests,
    scale,
    changes,
    sync,
    async report() {},
    async open() {
      await compose(['up', '-d', 'prometheus', 'grafana']);
      log(`Grafana is at http://localhost:${process.env.GRAFANA_PORT ?? 3300}`);
    },
    async down() {
      await compose(['--profile', '*', 'down', '-v', '--remove-orphans']);
      rmSync(loadedFile, { force: true });
    },
  };
  if (!commands[command]) throw new Error(`Use one of: ${Object.keys(commands).join(', ')}`);
  if (['requests', 'scale', 'changes', 'sync'].includes(command)) claimResults(resultsDirectory, machine);
  await commands[command]();
  if (command !== 'down' && command !== 'open') log(`report: ${writeReport(resultsDirectory)}`);
}

await main();
