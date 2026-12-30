import { AbilityBuilder, createMongoAbility, subject } from '@casl/ability';
import type { Engine } from '../engine.js';
import { Database } from './database.js';

const FOLDERS_OF_USER = `
  SELECT folder_id FROM folder_viewer
  WHERE user_id = $1 OR group_id IN (SELECT group_id FROM membership WHERE user_id = $1)`;

/** Each document with every folder above it, and the users it was shared with. */
const DOCUMENTS = `
  WITH RECURSIVE above AS (
    SELECT id AS document_id, folder_id AS id FROM document WHERE id = ANY($1::int[])
    UNION ALL
    SELECT above.document_id, folder.parent_id
    FROM folder JOIN above ON folder.id = above.id WHERE folder.parent_id IS NOT NULL
  )
  SELECT document_id AS id, array_agg(id) AS folders,
    ARRAY(SELECT user_id FROM document_viewer v WHERE v.document_id = above.document_id) AS viewers
  FROM above GROUP BY document_id`;

/** Builds the user's CASL ability from the database on each request, then tests the loaded documents. */
export class CaslEngine extends Database implements Engine {
  async check(user: string, document: string) {
    return (await this.checkMany(user, [document]))[0];
  }

  async checkMany(user: string, ids: string[]) {
    const [folders, documents] = await Promise.all([
      this.rows<{ folder_id: number }>('folders', FOLDERS_OF_USER, [user]),
      this.rows<{ id: number; folders: number[]; viewers: number[] }>('documents', DOCUMENTS, [ids]),
    ]);
    const { can, build } = new AbilityBuilder(createMongoAbility);
    can('view', 'Document', { folders: { $in: folders.map((row) => row.folder_id) } });
    can('view', 'Document', { viewers: Number(user) });
    const ability = build();
    const byId = new Map(documents.map((document) => [String(document.id), document]));
    return ids.map((id) => {
      const document = byId.get(id);
      return !!document && ability.can('view', subject('Document', document));
    });
  }
}
