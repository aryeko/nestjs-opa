import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { claimResults } from '../src/manifest.js';

const manifest = { commit: 'a', cpus: 18, layout: { CPUS_ENGINE: '8-11' } };
let directory: string;
const saved = () => JSON.parse(readFileSync(join(directory, 'machine.json'), 'utf8'));

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'bench-'));
});
afterEach(() => rmSync(directory, { recursive: true }));

function addResult() {
  mkdirSync(join(directory, 'sync'));
  writeFileSync(join(directory, 'sync/save-none-1.json'), '{}');
}

it('continues a run with the same code and machine', () => {
  claimResults(directory, manifest);
  addResult();
  claimResults(directory, structuredClone(manifest));
  expect(saved()).toEqual(manifest);
});

it('refuses to add to results from other code or another machine, and keeps their manifest', () => {
  claimResults(directory, manifest);
  addResult();
  expect(() => claimResults(directory, { ...manifest, commit: 'b' })).toThrow('changed: commit');
  expect(() => claimResults(directory, { ...manifest, layout: { CPUS_ENGINE: '2' } })).toThrow('changed: layout');
  expect(saved()).toEqual(manifest);
});

it('refuses results that do not say where they came from', () => {
  addResult();
  expect(() => claimResults(directory, manifest)).toThrow('different setup');
});

it('starts again when there are no results yet', () => {
  claimResults(directory, manifest);
  claimResults(directory, { ...manifest, commit: 'b' });
  expect(saved().commit).toBe('b');
});
