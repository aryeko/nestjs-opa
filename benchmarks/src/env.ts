/** Where the services are. The defaults are the names in docker-compose.yml. */
const env = process.env;

export const databaseUrl = env.DATABASE_URL ?? 'postgres://postgres:bench@postgres:5432/app';
export const spicedb = {
  endpoint: env.SPICEDB_ENDPOINT ?? 'spicedb:50051',
  token: 'bench-token',
  insecure: true,
  // The load tests push every engine past its limit, so slow answers must count as slow, not as errors.
  timeoutMs: 10_000,
};
export const openfgaUrl = env.OPENFGA_URL ?? 'http://openfga:8080';
export const permifyEndpoint = env.PERMIFY_ENDPOINT ?? 'permify:3478';
export const cerbosEndpoint = env.CERBOS_ENDPOINT ?? 'cerbos:3593';
export const opaUrl = env.OPA_URL ?? 'http://opa:8181';
export const redisUrl = env.REDIS_URL ?? 'redis://redis:6379';
/** Connections to Postgres, for the app and for each engine. */
export const POOL_SIZE = 20;
