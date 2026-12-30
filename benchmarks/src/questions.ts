import { mkdirSync, writeFileSync } from 'node:fs';
import { Dataset, DEPTHS } from './dataset.js';

/** Writes the questions that k6 and the correctness check ask, with the right answers. */
export function writeQuestions(directory: string, size: number) {
  const data = new Dataset(size);
  mkdirSync(directory, { recursive: true });
  const write = (name: string, value: unknown) => writeFileSync(`${directory}/${name}.json`, JSON.stringify(value));
  for (const depth of DEPTHS)
    write(
      `depth-${depth}`,
      data.questions(depth, 5000).map(({ user, document, allowed }) => [user, document, allowed]),
    );
  write(
    'pages',
    data.pages(1000).map(({ user, documents, allowed }) => [user, documents.join(','), allowed.map(String)]),
  );
}
