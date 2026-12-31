import type { OnModuleInit } from '@nestjs/common';
import { type Adapter, DefaultRoleManager, Enforcer, newModelFromString } from 'casbin';
import type { Engine } from '../engine.js';
import { Database } from './database.js';

/**
 * One graph from documents, through folders and groups, to users. Casbin's usual
 * model has a policy line per share, and casbin 5 tries those one by one, which
 * takes far longer with this much data. This is the fastest model we found.
 */
const MODEL = `
[request_definition]
r = sub, obj

[policy_definition]
p = sub, obj

[role_definition]
g = _, _

[policy_effect]
e = some(where (p.eft == allow))

[matchers]
m = g(r.obj, r.sub)
`;

const EDGES = `
  SELECT 'group:' || group_id AS a, 'user:' || user_id AS b FROM membership
  UNION ALL SELECT 'folder:' || id, 'folder:' || parent_id FROM folder WHERE parent_id IS NOT NULL
  UNION ALL SELECT 'document:' || id, 'folder:' || folder_id FROM document
  UNION ALL SELECT 'folder:' || folder_id, coalesce('group:' || group_id, 'user:' || user_id) FROM folder_viewer
  UNION ALL SELECT 'document:' || document_id, 'user:' || user_id FROM document_viewer`;

/** A document, 10 folders, a group and a user, with room to spare. Casbin allows 10 levels by default. */
const MAX_LEVELS = 20;

/** Keeps every relationship in this app instance's memory. */
export class CasbinEngine extends Database implements Engine, OnModuleInit {
  protected enforcer!: Enforcer;
  protected roles!: DefaultRoleManager;

  async onModuleInit() {
    await this.load();
  }

  /** Loads everything, and only then replaces what the checks use. */
  protected async load() {
    const edges = (await this.pool.query<{ a: string; b: string }>(EDGES)).rows;
    const roles = new DefaultRoleManager(MAX_LEVELS);
    const readOnly = () => Promise.reject(new Error('read only'));
    const adapter: Adapter = {
      async loadPolicy() {
        for (const { a, b } of edges) await roles.addLink(a, b);
      },
      savePolicy: readOnly,
      addPolicy: readOnly,
      removePolicy: readOnly,
      removeFilteredPolicy: readOnly,
    };
    const enforcer = new Enforcer();
    await enforcer.initWithModelAndAdapter(newModelFromString(MODEL));
    enforcer.enableAutoBuildRoleLinks(false);
    enforcer.setRoleManager(roles);
    enforcer.setAdapter(adapter);
    await adapter.loadPolicy(enforcer.getModel());
    enforcer.getModel().model.get('g')!.get('g')!.rm = roles;
    this.enforcer = enforcer;
    this.roles = roles;
  }

  check(user: string, document: string) {
    return this.enforcer.enforce(`user:${user}`, `document:${document}`);
  }

  checkMany(user: string, documents: string[]) {
    return this.enforcer.batchEnforce(documents.map((document) => [`user:${user}`, `document:${document}`]));
  }
}
