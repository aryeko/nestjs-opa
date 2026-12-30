import { GRPC } from '@cerbos/grpc';
import type { Engine } from '../engine.js';
import { cerbosEndpoint } from '../env.js';
import { Database } from './database.js';

const SUBJECTS = `SELECT 'group:' || group_id AS subject FROM membership WHERE user_id = $1`;

/** Each document with everyone who may view it or a folder above it. */
const VIEWERS = `
  WITH RECURSIVE above AS (
    SELECT id AS document_id, folder_id AS id FROM document WHERE id = ANY($1::int[])
    UNION ALL
    SELECT above.document_id, folder.parent_id
    FROM folder JOIN above ON folder.id = above.id WHERE folder.parent_id IS NOT NULL
  )
  SELECT above.document_id, coalesce('group:' || v.group_id, 'user:' || v.user_id) AS viewer
  FROM above JOIN folder_viewer v ON v.folder_id = above.id
  UNION ALL
  SELECT document_id, 'user:' || user_id FROM document_viewer WHERE document_id = ANY($1::int[])`;

/** Cerbos keeps no relationships, so the app loads them and sends them with each check. */
export class CerbosEngine extends Database implements Engine {
  private readonly client = new GRPC(cerbosEndpoint, { tls: false });

  async check(user: string, document: string) {
    return (await this.checkMany(user, [document]))[0];
  }

  async checkMany(user: string, documents: string[]) {
    const [groups, rows] = await Promise.all([
      this.rows<{ subject: string }>('subjects', SUBJECTS, [user]),
      this.rows<{ document_id: number; viewer: string }>('viewers', VIEWERS, [documents]),
    ]);
    const viewers = new Map<string, string[]>(documents.map((id) => [id, []]));
    for (const row of rows) viewers.get(String(row.document_id))?.push(row.viewer);
    const response = await this.client.checkResources({
      principal: { id: user, roles: ['user'], attr: { subjects: [`user:${user}`, ...groups.map((g) => g.subject)] } },
      resources: documents.map((id) => ({
        resource: { kind: 'document', id, attr: { viewers: viewers.get(id)! } },
        actions: ['view'],
      })),
    });
    return documents.map((id) => response.isAllowed({ resource: { kind: 'document', id }, action: 'view' }) === true);
  }

  override async onModuleDestroy() {
    this.client.close();
    await super.onModuleDestroy();
  }
}
