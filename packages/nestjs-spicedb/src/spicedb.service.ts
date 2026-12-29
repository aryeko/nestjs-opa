import { deadlineInterceptor, v1 } from '@authzed/authzed-node';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { SPICEDB_OPTIONS, type SpiceDbOptions } from './spicedb.options.js';

export type { SpiceDbOptions } from './spicedb.options.js';

export interface PermissionCheck {
  resource: { type: string; id: string };
  permission: string;
  subject: { type: string; id: string };
  /** Values for caveats, such as the current time. Must be JSON, so convert dates to strings. */
  context?: Record<string, unknown>;
}

// Leaves out `*`, which SpiceDB reserves for "every subject".
const VALID_ID = /^[a-zA-Z0-9/_|\-=+]{1,1024}$/;

/** Checks permissions with SpiceDB. Inject it into your policy classes. */
@Injectable()
export class SpiceDbService implements OnModuleDestroy {
  private readonly logger = new Logger(SpiceDbService.name);
  private readonly client: v1.ZedClientInterface;

  constructor(@Inject(SPICEDB_OPTIONS) private readonly options: SpiceDbOptions) {
    this.client = v1.NewClient(
      options.token,
      options.endpoint,
      options.insecure ? v1.ClientSecurity.INSECURE_PLAINTEXT_CREDENTIALS : v1.ClientSecurity.SECURE,
      undefined,
      { interceptors: [deadlineInterceptor(options.timeoutMs ?? 1000)] },
    );
  }

  onModuleDestroy() {
    this.client.close();
  }

  /** Throws `ServiceUnavailableException` (503) if SpiceDB can't answer. */
  async check(check: PermissionCheck): Promise<boolean> {
    return (await this.checkAll([check]))[0];
  }

  /** Runs several checks in one request. Results are in the order of `checks`. */
  async checkAll(checks: PermissionCheck[]): Promise<boolean[]> {
    // Ids often come straight from the URL. One that SpiceDB can't store has no grants.
    const valid = checks.filter(c => VALID_ID.test(c.resource.id) && VALID_ID.test(c.subject.id));
    if (!valid.length) return checks.map(() => false);
    try {
      const allowed = await this.send(valid);
      return checks.map(check => allowed.get(check) ?? false);
    } catch (error) {
      this.logger.error(`SpiceDB check failed: ${(error as Error).message}`);
      throw new ServiceUnavailableException('Authorization is unavailable', { cause: error });
    }
  }

  private async send(checks: PermissionCheck[]): Promise<Map<PermissionCheck, boolean>> {
    const { pairs } = await this.client.promises.checkBulkPermissions(
      v1.CheckBulkPermissionsRequest.create({
        consistency: {
          requirement: this.options.fullyConsistent
            ? { oneofKind: 'fullyConsistent', fullyConsistent: true }
            : { oneofKind: 'minimizeLatency', minimizeLatency: true },
        },
        items: checks.map(({ resource, permission, subject, context = {} }) => ({
          resource: { objectType: resource.type, objectId: resource.id },
          permission,
          subject: { object: { objectType: subject.type, objectId: subject.id }, optionalRelation: '' },
          context: v1.createStructFromObject(context as Parameters<typeof v1.createStructFromObject>[0]),
        })),
      }),
    );

    return new Map(
      checks.map((check, i) => {
        const { request, response } = pairs[i] ?? {};
        if (
          request?.resource?.objectType !== check.resource.type ||
          request.resource.objectId !== check.resource.id ||
          request.permission !== check.permission ||
          request.subject?.object?.objectType !== check.subject.type ||
          request.subject.object.objectId !== check.subject.id
        ) {
          throw new Error('results do not match the requested checks');
        }
        if (response?.oneofKind !== 'item') {
          const reason = response?.oneofKind === 'error' ? response.error.message : 'no result returned';
          throw new Error(`${check.resource.type}#${check.permission}: ${reason}`);
        }
        // A caveat with missing context is CONDITIONAL_PERMISSION, which counts as not allowed.
        const { HAS_PERMISSION } = v1.CheckPermissionResponse_Permissionship;
        return [check, response.item.permissionship === HAS_PERMISSION];
      }),
    );
  }
}
