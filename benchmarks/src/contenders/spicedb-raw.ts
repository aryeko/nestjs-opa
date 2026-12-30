import { deadlineInterceptor, v1 } from '@authzed/authzed-node';
import type { OnModuleDestroy } from '@nestjs/common';
import type { Engine } from '../engine.js';
import { spicedb } from '../env.js';

const { HAS_PERMISSION } = v1.CheckPermissionResponse_Permissionship;
const consistency = { requirement: { oneofKind: 'minimizeLatency' as const, minimizeLatency: true } };
const viewOf = (user: string, document: string) => ({
  resource: { objectType: 'document', objectId: document },
  permission: 'view',
  subject: { object: { objectType: 'user', objectId: user }, optionalRelation: '' },
});

/** SpiceDB's own client, without nestjs-spicedb. The difference between the two is what our package costs. */
export class SpiceDbRawEngine implements Engine, OnModuleDestroy {
  protected readonly client = v1.NewClient(
    spicedb.token,
    spicedb.endpoint,
    v1.ClientSecurity.INSECURE_PLAINTEXT_CREDENTIALS,
    undefined,
    { interceptors: [deadlineInterceptor(spicedb.timeoutMs)] },
  );

  async check(user: string, document: string) {
    const { permissionship } = await this.client.promises.checkPermission(
      v1.CheckPermissionRequest.create({ consistency, ...viewOf(user, document) }),
    );
    return permissionship === HAS_PERMISSION;
  }

  async checkMany(user: string, documents: string[]) {
    const { pairs } = await this.client.promises.checkBulkPermissions(
      v1.CheckBulkPermissionsRequest.create({ consistency, items: documents.map((id) => viewOf(user, id)) }),
    );
    return pairs.map(
      ({ response }) => response.oneofKind === 'item' && response.item.permissionship === HAS_PERMISSION,
    );
  }

  onModuleDestroy() {
    this.client.close();
  }
}

/** The same, but with a bulk request for a single check, as nestjs-spicedb sends it. */
export class SpiceDbRawBulkEngine extends SpiceDbRawEngine {
  override async check(user: string, document: string) {
    return (await this.checkMany(user, [document]))[0];
  }
}
