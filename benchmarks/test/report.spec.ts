import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { cpuLayout } from '../src/layout.js';
import { highestRate, median, writeReport } from '../src/report.js';

const step = (rate: number, p99: number, achieved = rate) => ({
  rate,
  achieved,
  p99,
  dropped: 0,
  p50: 1,
  p95: 1,
  wrong: 0,
});

describe('highestRate', () => {
  it('stops at the first step that is too slow, also if a later one passes', () => {
    const phases = {
      mixed: step(200, 1),
      step_1000: step(1000, 9),
      step_500: step(500, 5),
      step_2000: step(2000, 80),
      step_3000: step(3000, 9),
    };
    expect(highestRate({ phases })).toBe(1000);
  });

  it('ignores errors at a higher step, but not at the step itself', () => {
    const phases = { step_500: step(500, 5), step_1000: { ...step(1000, 5), wrong: 0.5 } };
    expect(highestRate({ phases })).toBe(500);
  });

  it('does not count a step where requests could not be sent', () => {
    expect(highestRate({ phases: { step_500: step(500, 5, 400) } })).toBe(0);
  });
});

it('takes the median', () => {
  expect(median([3, 1, 2])).toBe(2);
  expect(median([4, 1, 2, 3])).toBe(2.5);
});

it('gives the app, the engine and Postgres separate cores', () => {
  for (const cpus of [4, 18]) {
    const { CPUS_LOAD, CPUS_APP_1, CPUS_ENGINE, CPUS_POSTGRES } = cpuLayout(cpus, 16 * 1024 ** 3);
    expect(new Set([CPUS_LOAD, CPUS_APP_1, CPUS_ENGINE, CPUS_POSTGRES]).size).toBe(4);
  }
});

it('does not mix changes measured with different amounts of data', () => {
  const directory = mkdtempSync(`${tmpdir()}/report-`);
  mkdirSync(`${directory}/changes`);
  for (const size of [10_000, 1_000_000]) {
    const change = { took: 1, outdated: size / 1000, never: false };
    const result = {
      contender: 'sql',
      size,
      instances: 2,
      failed: 0,
      before: { p95: 1 },
      during: { p95: 1, p99: 1, wrong: 0 },
      changes: [
        { kind: 'grant', ...change },
        { kind: 'revoke', ...change },
      ],
    };
    writeFileSync(`${directory}/changes/${size}.json`, JSON.stringify(result));
  }
  const [, small, large] = readFileSync(writeReport(directory), 'utf8').split('\n## Changes, ');
  expect(small).toMatch(/^10,000 relationships/);
  expect(small).toContain('| sql | 1 | 100% | 10.0 |');
  expect(large).toMatch(/^1,000,000 relationships/);
  expect(large).toContain('| sql | 1 | 100% | 1000.0 |');
});
