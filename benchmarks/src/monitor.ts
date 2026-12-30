/** Reports to Prometheus what no other part reports: the containers' CPU and memory, and the sync's outbox. */
import { createServer, request } from 'node:http';
import pg from 'pg';
import { Counter, Gauge, register } from 'prom-client';
import { databaseUrl } from './env.js';

const PROJECT = 'nestjs-spicedb-bench';
const SERVICE_LABEL = 'com.docker.compose.service';

const cpu = new Counter({ name: 'bench_container_cpu_seconds_total', help: 'CPU time', labelNames: ['service', 'id'] });
const memory = new Gauge({
  name: 'bench_container_memory_bytes',
  help: 'Without file cache',
  labelNames: ['service', 'id'],
});
const pending = new Gauge({ name: 'bench_outbox_pending', help: 'Changes that SpiceDB does not have yet' });
const oldest = new Gauge({ name: 'bench_outbox_oldest_seconds', help: 'Age of the oldest of them' });

/** Reads from the Docker API. It never sends anything but GET. */
function docker<T>(path: string): Promise<T> {
  return new Promise((resolve, reject) => {
    request({ socketPath: '/var/run/docker.sock', path, method: 'GET' }, (response) => {
      let body = '';
      response.on('data', (chunk) => (body += chunk));
      response.on('end', () => (response.statusCode === 200 ? resolve(JSON.parse(body)) : reject(new Error(body))));
    })
      .on('error', reject)
      .end();
  });
}

interface Stats {
  cpu_stats: { cpu_usage: { total_usage: number } };
  memory_stats: { usage?: number; stats?: Record<string, number> };
}

async function readContainers() {
  const filters = encodeURIComponent(JSON.stringify({ label: [`com.docker.compose.project=${PROJECT}`] }));
  const containers = await docker<{ Id: string; Labels: Record<string, string> }[]>(
    `/containers/json?filters=${filters}`,
  );
  cpu.reset();
  memory.reset();
  await Promise.all(
    containers.map(async ({ Id, Labels }) => {
      const stats = await docker<Stats>(`/containers/${Id}/stats?stream=false&one-shot=true`).catch(() => undefined);
      if (!stats?.memory_stats.usage) return; // it just stopped
      const labels = { service: Labels[SERVICE_LABEL], id: Id.slice(0, 12) };
      const { usage, stats: detail = {} } = stats.memory_stats;
      cpu.inc(labels, stats.cpu_stats.cpu_usage.total_usage / 1e9);
      memory.set(labels, usage - (detail.inactive_file ?? detail.total_inactive_file ?? 0));
    }),
  );
}

const database = new pg.Pool({ connectionString: databaseUrl.replace(/\/app$/, '/sync'), max: 1 });
database.on('error', () => undefined); // Postgres is replaced when the dataset changes

async function readOutbox() {
  const { rows } = await database.query(
    `SELECT count(*)::int AS pending, coalesce(extract(epoch FROM now() - min("createdAt")), 0)::float AS age
     FROM authz_outbox WHERE "processedAt" IS NULL`,
  );
  pending.set(rows[0].pending);
  oldest.set(rows[0].age);
}

createServer(async (_, response) => {
  // The outbox table exists only during the sync tests.
  await Promise.all([readContainers().catch(console.error), readOutbox().catch(() => undefined)]);
  response.setHeader('content-type', register.contentType);
  response.end(await register.metrics());
}).listen(3000);
