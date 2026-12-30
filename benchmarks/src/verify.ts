/** Asks a running app every question before anything is timed. One wrong answer fails the run. */
import { readFileSync } from 'node:fs';
import { DEPTHS } from './dataset.js';

const target = process.env.TARGET ?? 'http://app-1:3000';
const read = (name: string) => JSON.parse(readFileSync(new URL(`../.data/${name}.json`, import.meta.url), 'utf8'));
const wrong: string[] = [];
let retried = 0;

/** An engine may stumble while it starts. An error is not a wrong answer, so it gets two more tries. */
async function get(path: string, user: number) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`${target}${path}`, { headers: { 'x-user': String(user) } });
    if (response.status < 500 || attempt === 3) return response;
    await response.arrayBuffer();
    retried++;
  }
}

async function ask<T>(questions: T[], concurrency: number, check: (question: T) => Promise<string | undefined>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < questions.length) {
        const problem = await check(questions[next++]);
        if (problem) wrong.push(problem);
      }
    }),
  );
}

for (const depth of DEPTHS)
  await ask<[number, number, boolean]>(read(`depth-${depth}`).slice(0, 3500), 32, async ([user, document, allowed]) => {
    const response = await get(`/documents/${document}`, user);
    await response.arrayBuffer();
    if (response.status !== (allowed ? 200 : 403))
      return `user ${user}, document ${document}: got ${response.status}, expected ${allowed ? 200 : 403}`;
  });
await ask<[number, string, string[]]>(read('pages').slice(0, 300), 2, async ([user, documents, allowed]) => {
  const response = await get(`/documents?ids=${documents}`, user);
  const visible = await response.json();
  if (!response.ok) return `user ${user}, a page: got ${response.status}`;
  if (String(visible) !== String(allowed)) return `user ${user}, a page: got ${visible}, expected ${allowed}`;
});

if (wrong.length) {
  console.error(`${wrong.length} wrong answers, such as:\n${wrong.slice(0, 5).join('\n')}`);
  process.exit(1);
}
console.log(`10,500 checks and 300 pages answered correctly${retried ? `, after ${retried} errors` : ''}`);
