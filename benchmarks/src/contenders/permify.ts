import { grpc } from '@permify/permify-node';
import type { Engine } from '../engine.js';
import { permifyEndpoint } from '../env.js';

export const PERMIFY_TENANT = 't1';
const { CHECK_RESULT_ALLOWED } = grpc.base.CheckResult;
const metadata = { schemaVersion: '', snapToken: '', depth: 50 };

export class PermifyEngine implements Engine {
  protected readonly client = grpc.newClient({
    endpoint: permifyEndpoint,
    cert: null,
    pk: null,
    certChain: null,
    insecure: true,
  });

  async check(user: string, document: string) {
    const { can } = await this.client.permission.check({
      tenantId: PERMIFY_TENANT,
      metadata,
      entity: { type: 'document', id: document },
      permission: 'view',
      subject: { type: 'user', id: user },
    });
    return can === CHECK_RESULT_ALLOWED;
  }

  async checkMany(user: string, documents: string[]) {
    const { results } = await this.client.permission.bulkCheck({
      tenantId: PERMIFY_TENANT,
      metadata,
      items: documents.map((id) => ({
        entity: { type: 'document', id },
        permission: 'view',
        subject: { type: 'user', id: user },
      })),
    });
    return results.map(({ can }) => can === CHECK_RESULT_ALLOWED);
  }
}
