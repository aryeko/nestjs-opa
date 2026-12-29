import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { type Input, OPAClient } from '@open-policy-agent/opa';
import { OPA_OPTIONS, type OpaOptions } from './opa.options.js';

export type { OpaOptions } from './opa.options.js';

/** Asks a stock OPA server for decisions. Inject it into your policy classes. */
@Injectable()
export class OpaService {
  private readonly logger = new Logger(OpaService.name);
  private readonly client: OPAClient;
  private readonly policyPath: string;

  constructor(@Inject(OPA_OPTIONS) { url, headers, timeoutMs = 1000, policyPath = 'authz/result' }: OpaOptions) {
    this.client = new OPAClient(url, { headers, sdk: { timeoutMs } });
    this.policyPath = policyPath;
  }

  /**
   * Whether the rule at `policyPath` allows `input`, which must be JSON. Throws
   * `ServiceUnavailableException` (503) if OPA can't answer or has no such rule.
   */
  async allows(input: Input, policyPath = this.policyPath): Promise<boolean> {
    try {
      const result = await this.client.evaluate<Input, { allow?: unknown } | undefined>(policyPath, input);
      if (result === undefined) throw new Error('the rule is undefined; is the policy loaded?');
      return result?.allow === true;
    } catch (error) {
      this.logger.error(`OPA decision ${policyPath} failed: ${(error as Error).message}`);
      throw new ServiceUnavailableException('Authorization is unavailable', { cause: error });
    }
  }
}
