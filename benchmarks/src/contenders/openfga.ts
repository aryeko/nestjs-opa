import type { OnModuleInit } from '@nestjs/common';
import { OpenFgaClient } from '@openfga/sdk';
import type { Engine } from '../engine.js';
import { openfgaUrl } from '../env.js';

export const OPENFGA_STORE = 'bench';

export class OpenFgaEngine implements Engine, OnModuleInit {
  protected client!: OpenFgaClient;

  async onModuleInit() {
    const { stores } = await new OpenFgaClient({ apiUrl: openfgaUrl }).listStores({ name: OPENFGA_STORE });
    const storeId = stores[0].id;
    const { authorization_model } = await new OpenFgaClient({
      apiUrl: openfgaUrl,
      storeId,
    }).readLatestAuthorizationModel();
    // Naming the model saves a database read per check.
    this.client = new OpenFgaClient({ apiUrl: openfgaUrl, storeId, authorizationModelId: authorization_model!.id });
  }

  async check(user: string, document: string) {
    const { allowed } = await this.client.check({
      user: `user:${user}`,
      relation: 'view',
      object: `document:${document}`,
    });
    return allowed === true;
  }

  async checkMany(user: string, documents: string[]) {
    const { result } = await this.client.batchCheck({
      checks: documents.map((document) => ({
        user: `user:${user}`,
        relation: 'view',
        object: `document:${document}`,
        correlationId: document,
      })),
    });
    // A check that failed inside the batch is reported as not allowed, with an error.
    const failed = result.find((item) => item.error);
    if (failed) throw new Error(`OpenFGA: ${failed.error!.message}`);
    const allowed = new Map(result.map((item) => [item.correlationId, item.allowed]));
    return documents.map((document) => allowed.get(document) === true);
  }
}
