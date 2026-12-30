import type { Engine } from '../engine.js';
import { Database } from './database.js';

const ONE = `
  WITH RECURSIVE above AS (
    SELECT folder_id AS id FROM document WHERE id = $2
    UNION
    SELECT folder.parent_id FROM folder JOIN above ON folder.id = above.id WHERE folder.parent_id IS NOT NULL
  )
  SELECT EXISTS (SELECT FROM document_viewer WHERE document_id = $2 AND user_id = $1)
    OR EXISTS (
      SELECT FROM folder_viewer v JOIN above ON v.folder_id = above.id
      WHERE v.user_id = $1 OR v.group_id IN (SELECT group_id FROM membership WHERE user_id = $1)
    ) AS allowed`;

const MANY = `
  WITH RECURSIVE above AS (
    SELECT id AS document_id, folder_id AS id FROM document WHERE id = ANY($2::int[])
    UNION
    SELECT above.document_id, folder.parent_id
    FROM folder JOIN above ON folder.id = above.id WHERE folder.parent_id IS NOT NULL
  )
  SELECT document_id FROM document_viewer WHERE document_id = ANY($2::int[]) AND user_id = $1
  UNION
  SELECT above.document_id FROM folder_viewer v JOIN above ON v.folder_id = above.id
  WHERE v.user_id = $1 OR v.group_id IN (SELECT group_id FROM membership WHERE user_id = $1)`;

/** One hand-written query on the app's own tables. */
export class SqlEngine extends Database implements Engine {
  async check(user: string, document: string) {
    const [row] = await this.rows<{ allowed: boolean }>('one', ONE, [user, document]);
    return row.allowed;
  }

  async checkMany(user: string, documents: string[]) {
    const rows = await this.rows<{ document_id: number }>('many', MANY, [user, documents]);
    const allowed = new Set(rows.map((row) => String(row.document_id)));
    return documents.map((document) => allowed.has(document));
  }
}
