/* global __ENV, open */
// Asks the app questions at a fixed rate, one phase after the other, then steps up the rate.
import { check } from 'k6';
import { SharedArray } from 'k6/data';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter, Rate, Trend } from 'k6/metrics';

const targets = __ENV.TARGETS.split(',');
const rate = Number(__ENV.RATE);
const seconds = (name) => Number(__ENV[name]);
const steps = __ENV.STEPS ? __ENV.STEPS.split(',').map(Number) : [];
const strict = __ENV.CONTENDER !== 'none'; // which lets everyone in

const read = (name) => new SharedArray(name, () => JSON.parse(open(`/data/${name}.json`)));
const depths = { 1: read('depth-1'), 3: read('depth-3'), 10: read('depth-10') };
const pages = read('pages');

const phases = [
  { name: 'warmup', rate, seconds: seconds('WARMUP_SECONDS') },
  { name: 'mixed', rate, seconds: seconds('MIXED_SECONDS') },
  { name: 'depth_1', rate, seconds: seconds('DEPTH_SECONDS'), depth: 1 },
  { name: 'depth_3', rate, seconds: seconds('DEPTH_SECONDS'), depth: 3 },
  { name: 'depth_10', rate, seconds: seconds('DEPTH_SECONDS'), depth: 10 },
  { name: 'page_warmup', rate: Number(__ENV.PAGE_RATE), seconds: seconds('PAGE_SECONDS') / 2, exec: 'page' },
  { name: 'page', rate: Number(__ENV.PAGE_RATE), seconds: seconds('PAGE_SECONDS'), exec: 'page' },
  ...steps.map((step) => ({ name: `step_${step}`, rate: step, seconds: seconds('STEP_SECONDS') })),
].filter((phase) => phase.seconds > 0);

const times = {};
const wrong = {};
const scenarios = {};
const thresholds = {};
let start = 0;
for (const phase of phases) {
  times[phase.name] = new Trend(`time_${phase.name}`, true);
  wrong[phase.name] = new Rate(`wrong_${phase.name}`);
  thresholds[`dropped_iterations{scenario:${phase.name}}`] = ['count>=0']; // makes k6 report it per phase
  scenarios[phase.name] = {
    executor: 'constant-arrival-rate',
    exec: phase.exec || 'one',
    rate: phase.rate,
    duration: `${phase.seconds}s`,
    startTime: `${start}s`,
    preAllocatedVUs: 100,
    maxVUs: 300,
    gracefulStop: '2s',
    env: { DEPTH: String(phase.depth || '') },
  };
  start += phase.seconds + 2;
}

export const options = {
  scenarios,
  thresholds,
  discardResponseBodies: true,
  summaryTrendStats: ['count', 'avg', 'p(50)', 'p(95)', 'p(99)', 'max'],
  systemTags: ['scenario', 'status'],
  tags: { contender: __ENV.CONTENDER, size: __ENV.SIZE, round: __ENV.ROUND, instances: String(targets.length) },
};

const allWrong = new Rate('wrong');
const failed = new Counter('failed');
const any = (list) => list[Math.floor(Math.random() * list.length)];

function finish(response, right) {
  times[exec.scenario.name].add(response.timings.duration);
  if (response.status >= 500 || response.status === 0) failed.add(1);
  wrong[exec.scenario.name].add(strict && !right);
  allWrong.add(strict && !right);
  check(response, { answered: (r) => r.status === 200 || r.status === 403 });
}

export function one() {
  const depth = __ENV.DEPTH || any(['1', '3', '10']);
  const [user, document, allowed] = any(depths[depth]);
  const url = `${any(targets)}/documents/${document}`;
  const response = http.get(url, { headers: { 'x-user': String(user) }, tags: { name: 'one' } });
  finish(response, response.status === (allowed ? 200 : 403));
}

export function page() {
  const [user, documents, allowed] = any(pages);
  const url = `${any(targets)}/documents?ids=${documents}`;
  const response = http.get(url, {
    headers: { 'x-user': String(user) },
    tags: { name: 'page' },
    responseType: 'text',
  });
  finish(response, response.status === 200 && response.body === JSON.stringify(allowed));
}

export function handleSummary({ metrics }) {
  const result = {
    wrong: metrics.wrong.values.rate,
    failed: metrics.failed ? metrics.failed.values.count : 0,
    phases: {},
  };
  for (const phase of phases) {
    const time = metrics[`time_${phase.name}`];
    if (!time) continue;
    const dropped = metrics[`dropped_iterations{scenario:${phase.name}}`];
    const { count, avg, max, 'p(50)': p50, 'p(95)': p95, 'p(99)': p99 } = time.values;
    result.phases[phase.name] = {
      rate: phase.rate,
      achieved: count / phase.seconds,
      dropped: dropped ? dropped.values.count : 0,
      avg,
      p50,
      p95,
      p99,
      max,
      wrong: metrics[`wrong_${phase.name}`].values.rate,
    };
  }
  return { [`/data/${__ENV.OUTPUT}`]: JSON.stringify(result, null, 2) };
}
