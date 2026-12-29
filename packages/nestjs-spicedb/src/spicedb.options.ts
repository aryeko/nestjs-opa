export const SPICEDB_OPTIONS = Symbol('SPICEDB_OPTIONS');

export interface SpiceDbOptions {
  endpoint: string;
  token: string;
  /** Connect without TLS. For local development only. */
  insecure?: boolean;
  /** Defaults to 1000. */
  timeoutMs?: number;
  /**
   * Always read the latest relationships. By default SpiceDB may answer from a
   * snapshot that is a few seconds old, so a revoked grant can linger briefly.
   */
  fullyConsistent?: boolean;
}
