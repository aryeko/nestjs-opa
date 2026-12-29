import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const blocks = [...read('../../../docs/getting-started.md').matchAll(/^`([\w./-]+)`:\n\n```\w+\n(.*?)^```$/gms)];

it('finds the files in the guide', () => expect(blocks).toHaveLength(7));

it.each(blocks.map(([, file, code]) => [file, code]))('shows %s as it is in this app', (file, code) => {
  expect(code).toBe(read(`../${file}`));
});
