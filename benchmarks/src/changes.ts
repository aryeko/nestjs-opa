/**
 * Permissions change while several app instances serve requests. How long does an
 * instance still give the old answer?
 *
 *   setup   adds the outbox table to the app's database
 *   run     shares and unshares documents, and prints the result
 *
 * Users keep opening a document on every instance, before and after it is shared
 * with them or taken away. An answer is outdated when its request was sent after
 * the change was confirmed. Meanwhile other users send requests at a fixed rate.
 */
import { readFileSync } from 'node:fs';
import { Agent, request } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createOutbox } from './contenders/changing.js';
import { Dataset, DEPTHS, random } from './dataset.js';

const env = process.env;

/** One answer: when it was asked, in ms after the change was confirmed, and whether it let the user in. */
export interface Answer {
  sent: number;
  allowed: boolean;
}

/** How long after the change an answer was still outdated, in ms. 0 if none was. */
export function outdatedFor(answers: Answer[], allowedNow: boolean): number {
  return Math.max(0, ...answers.filter((a) => a.sent >= 0 && a.allowed !== allowedNow).map((a) => a.sent));
}

export interface Change {
  kind: 'grant' | 'revoke';
  /** How long the change itself took. */
  took: number;
  /** For the slowest instance. */
  outdated: number;
  /** Whether an instance was still wrong when we stopped waiting. */
  never: boolean;
}

/** Longer than any cache here keeps an answer, so an instance that was right for this long stays right. */
const QUIET_MS = 12_000;
const GIVE_UP_MS = 60_000;
const SLOW_MS = 200;

let failed = 0;

/** Not fetch, which gives up after 10 seconds: a full reload can keep an instance busy for longer. */
const agent = new Agent({ keepAlive: true, maxSockets: 200 });
function send(method: string, url: string, user: number): Promise<number> {
  return new Promise((resolve, reject) => {
    request(url, { method, agent, headers: { 'x-user': String(user) } }, (response) => {
      response.resume();
      response.on('end', () => resolve(response.statusCode!));
      response.on('error', reject);
    })
      .on('error', reject)
      .end();
  });
}

async function ask(target: string, user: number, document: number): Promise<boolean | undefined> {
  try {
    const status = await send('GET', `${target}/documents/${document}`, user);
    if (status === 200) return true;
    if (status === 403) return false;
  } catch {
    // counted below
  }
  failed++;
  return undefined;
}

/** One user who keeps opening one document on every instance. */
class Visitor {
  private answers: Answer[] = [];
  private confirmedAt = Infinity;
  private expected = false;
  /** When the last outdated answer was asked for. */
  private lastOutdated = 0;
  /** Per instance, when its last answer was asked for. */
  private readonly lastAnswered = new Map<string, number>();
  private stopped = false;
  private changing = false;
  private readonly loops: Promise<void>[];

  constructor(
    private readonly targets: string[],
    private readonly user: number,
    private readonly document: number,
  ) {
    this.loops = targets.map((target) => this.visit(target));
  }

  private async visit(target: string) {
    while (!this.stopped) {
      const sentAt = performance.now();
      const allowed = await ask(target, this.user, this.document);
      if (allowed !== undefined && sentAt >= this.confirmedAt) {
        this.answers.push({ sent: sentAt - this.confirmedAt, allowed });
        if (allowed !== this.expected) this.lastOutdated = Math.max(this.lastOutdated, sentAt);
        this.lastAnswered.set(target, sentAt);
      }
      // Without a break around a change, and still often while an answer is outdated.
      const since = performance.now() - this.confirmedAt;
      const often = this.changing || (since >= 0 && since < 500);
      await sleep(often ? 5 : performance.now() - this.lastOutdated < 1000 ? 50 : SLOW_MS);
    }
  }

  async change(kind: Change['kind'], instance: number): Promise<Change> {
    this.confirmedAt = Infinity;
    this.answers = [];
    this.expected = kind === 'grant';
    this.changing = true;
    await sleep(SLOW_MS + 50);
    const start = performance.now();
    const url = `${this.targets[instance]}/documents/${this.document}/viewers/${this.user}`;
    const status = await send(kind === 'grant' ? 'POST' : 'DELETE', url, this.user);
    if (status >= 300) throw new Error(`${kind} failed with ${status}`);
    this.confirmedAt = performance.now();
    this.lastOutdated = this.confirmedAt;
    this.changing = false;
    while (
      // A busy instance may still owe an answer, so what counts is what it has answered.
      Math.min(...this.targets.map((target) => this.lastAnswered.get(target) ?? 0)) - this.lastOutdated < QUIET_MS &&
      this.lastOutdated - this.confirmedAt < GIVE_UP_MS
    ) {
      if (performance.now() - this.confirmedAt > 5 * GIVE_UP_MS) break; // an instance hardly answers
      await sleep(100);
    }
    const outdated = outdatedFor(this.answers, this.expected);
    const waited = performance.now() - this.confirmedAt;
    return {
      kind,
      took: this.confirmedAt - start,
      outdated,
      never: outdated >= GIVE_UP_MS || waited > 5 * GIVE_UP_MS,
    };
  }

  async stop() {
    this.stopped = true;
    await Promise.all(this.loops);
  }
}

/** Other users, at a fixed rate. Times count from when a request was due, so waiting behind a slow one counts too. */
async function others(targets: string[], rate: number, until: () => boolean) {
  const questions = DEPTHS.flatMap(
    (depth) =>
      JSON.parse(readFileSync(new URL(`../.data/depth-${depth}.json`, import.meta.url), 'utf8')) as [
        number,
        number,
        boolean,
      ][],
  );
  const next = random(rate);
  const pick = <T>(list: T[]) => list[Math.floor(next() * list.length)];
  const times: number[] = [];
  const pending = new Set<Promise<void>>();
  let wrong = 0;
  const start = performance.now();
  for (let i = 0; !until(); i++) {
    const due = start + (i * 1000) / rate;
    if (due > performance.now()) await sleep(due - performance.now());
    const [user, document, expected] = pick(questions);
    const answered = ask(pick(targets), user, document).then((allowed) => {
      times.push(performance.now() - due);
      if (allowed !== undefined && allowed !== expected) wrong++;
      pending.delete(answered);
    });
    pending.add(answered);
  }
  await Promise.all(pending);
  times.sort((a, b) => a - b);
  const at = (share: number) => times[Math.min(times.length - 1, Math.floor(times.length * share))];
  return { requests: times.length, wrong, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
}

async function run() {
  const targets = env.TARGETS!.split(',');
  const seconds = Number(env.SECONDS);
  const rate = Number(env.RATE);
  const next = random(Number(env.ROUND));
  const dataset = new Dataset(Number(env.SIZE));

  const warmUp = performance.now() + Number(env.WARMUP_SECONDS) * 1000;
  await others(targets, rate, () => performance.now() > warmUp);
  const quiet = performance.now() + Number(env.QUIET_SECONDS) * 1000;
  const before = await others(targets, rate, () => performance.now() > quiet);

  const changes: Change[] = [];
  const end = performance.now() + seconds * 1000;
  let working = true;
  const during = others(targets, rate, () => !working);
  const chosen = new Set<string>();
  await Promise.all(
    Array.from({ length: Number(env.VISITORS) }, async () => {
      let user: number, document: number;
      do {
        user = Math.floor(next() * dataset.users);
        document = Math.floor(next() * dataset.documents);
      } while (dataset.canView(user, document) || chosen.has(`${user} ${document}`));
      chosen.add(`${user} ${document}`);
      const visitor = new Visitor(targets, user, document);
      // Every pair of changes ends without access, so the data stays as it was.
      do {
        await sleep(1000 + next() * 9000);
        changes.push(await visitor.change('grant', Math.floor(next() * targets.length)));
        await sleep(next() * 5000);
        changes.push(await visitor.change('revoke', Math.floor(next() * targets.length)));
      } while (performance.now() < end);
      await visitor.stop();
    }),
  ).finally(() => (working = false));
  console.log(`RESULT ${JSON.stringify({ before, during: await during, failed, changes })}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === 'setup') await createOutbox();
  else await run();
  process.exit(0);
}
