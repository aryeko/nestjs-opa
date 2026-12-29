export const OPA_OPTIONS = Symbol('OPA_OPTIONS');

export interface OpaOptions {
  url: string;
  headers?: Record<string, string>;
  /** Defaults to 1000. */
  timeoutMs?: number;
  /** Rule that returns `{ "allow": boolean }`. Defaults to `authz/result`. */
  policyPath?: string;
}
