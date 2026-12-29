import { deadlineInterceptor, v1 } from '@authzed/authzed-node';
import type { ObjectRef } from './tuple.js';

export interface Relationship {
  resource: ObjectRef;
  relation: string;
  subject: ObjectRef & { relation?: string };
  caveat?: { name: string; context?: Record<string, unknown> };
  operation: 'insert' | 'delete';
}

/** SpiceDB refused the change itself, for example because the schema lacks the relation. */
export class RelationshipRejectedError extends Error {}

export interface SpiceDbClient {
  /**
   * Applies all changes or none. Repeating a change must be harmless. Throws
   * `RelationshipRejectedError` if retrying the same batch cannot help, and any
   * other error if SpiceDB could not be reached.
   */
  writeRelationships(relationships: Relationship[]): Promise<void>;
  close?(): void;
}

export interface SpiceDbConnection {
  endpoint: string;
  token: string;
  /** Connect without TLS. For local development only. */
  insecure?: boolean;
  /** Defaults to 5000. */
  timeoutMs?: number;
}

// gRPC codes INVALID_ARGUMENT, FAILED_PRECONDITION and OUT_OF_RANGE
const REJECTED = new Set([3, 9, 11]);

export class AuthzedClient implements SpiceDbClient {
  private readonly client: v1.ZedClientInterface;

  constructor({ endpoint, token, insecure, timeoutMs = 5000 }: SpiceDbConnection) {
    this.client = v1.NewClient(
      token,
      endpoint,
      insecure ? v1.ClientSecurity.INSECURE_PLAINTEXT_CREDENTIALS : v1.ClientSecurity.SECURE,
      undefined,
      { interceptors: [deadlineInterceptor(timeoutMs)] },
    );
  }

  close() {
    this.client.close();
  }

  async writeRelationships(relationships: Relationship[]): Promise<void> {
    const { TOUCH, DELETE } = v1.RelationshipUpdate_Operation;
    const request = v1.WriteRelationshipsRequest.create({
      updates: relationships.map(({ resource, relation, subject, caveat, operation }) => ({
        // TOUCH creates or replaces, so a repeated write succeeds.
        operation: operation === 'delete' ? DELETE : TOUCH,
        relationship: {
          resource: { objectType: resource.type, objectId: resource.id },
          relation,
          subject: {
            object: { objectType: subject.type, objectId: subject.id },
            optionalRelation: subject.relation ?? '',
          },
          optionalCaveat:
            caveat && operation === 'insert'
              ? {
                  caveatName: caveat.name,
                  context: v1.createStructFromObject(
                    (caveat.context ?? {}) as Parameters<typeof v1.createStructFromObject>[0],
                  ),
                }
              : undefined,
        },
      })),
    });
    try {
      await this.client.promises.writeRelationships(request);
    } catch (err) {
      const { code, message } = err as { code?: number; message: string };
      if (code !== undefined && REJECTED.has(code)) throw new RelationshipRejectedError(message);
      throw err;
    }
  }
}
