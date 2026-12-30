/** `node dist/load.js <app|spicedb|openfga|permify> <size>` fills one store with the dataset. */
import { v1 } from '@authzed/authzed-node';
import { ClientWriteRequestOnDuplicateWrites, OpenFgaClient } from '@openfga/sdk';
import { grpc } from '@permify/permify-node';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { OPENFGA_STORE } from './contenders/openfga.js';
import { PERMIFY_TENANT } from './contenders/permify.js';
import { Dataset, type Relationship } from './dataset.js';
import { databaseUrl, openfgaUrl, permifyEndpoint, spicedb } from './env.js';

const schema = (file: string) => readFileSync(new URL(`../schemas/${file}`, import.meta.url), 'utf8');

/** A relationship the way the relationship engines name it. */
function toTuple(r: Relationship) {
  const user = (id: number) => ({ type: 'user', id: String(id), relation: '' });
  const members = (id: number) => ({ type: 'group', id: String(id), relation: 'member' });
  switch (r.type) {
    case 'member':
      return { type: 'group', id: String(r.group), relation: 'member', subject: user(r.user) };
    case 'folder-parent':
      return { type: 'folder', id: String(r.folder), relation: 'parent', subject: folder(r.parent) };
    case 'document-parent':
      return { type: 'document', id: String(r.document), relation: 'parent', subject: folder(r.folder) };
    case 'folder-viewer':
      return {
        type: 'folder',
        id: String(r.folder),
        relation: 'viewer',
        subject: r.group === undefined ? user(r.user!) : members(r.group),
      };
    case 'document-viewer':
      return { type: 'document', id: String(r.document), relation: 'viewer', subject: user(r.user) };
  }
  function folder(id: number) {
    return { type: 'folder', id: String(id), relation: '' };
  }
}
type Tuple = ReturnType<typeof toTuple>;

function* batches(data: Dataset, size: number): Generator<Tuple[]> {
  let batch: Tuple[] = [];
  for (const relationship of data.relationships()) {
    batch.push(toTuple(relationship));
    if (batch.length === size) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length) yield batch;
}

/** Runs `write` for every batch, a few at a time. */
async function inParallel(data: Dataset, size: number, write: (batch: Tuple[]) => Promise<unknown>) {
  const source = batches(data, size);
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let next = source.next(); !next.done; next = source.next()) await write(next.value);
    }),
  );
}

const loaders: Record<string, (data: Dataset) => Promise<void>> = {
  async app(data) {
    const client = new pg.Client(databaseUrl);
    await client.connect();
    await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await client.query(schema('app.sql'));
    const tables: Record<string, { columns: string; rows: (number | null)[][] }> = {
      membership: { columns: 'user_id, group_id', rows: [] },
      folder: { columns: 'id, parent_id', rows: [] },
      document: { columns: 'id, folder_id', rows: [] },
      folder_viewer: { columns: 'folder_id, user_id, group_id', rows: [] },
      document_viewer: { columns: 'document_id, user_id', rows: [] },
    };
    const flush = async (name: string) => {
      const { columns, rows } = tables[name];
      if (!rows.length) return;
      const arrays = rows[0].map((_, i) => rows.map((row) => row[i]));
      const params = arrays.map((_, i) => `$${i + 1}::int[]`).join(', ');
      await client.query(`INSERT INTO ${name} (${columns}) SELECT * FROM unnest(${params})`, arrays);
      tables[name].rows = [];
    };
    const add = async (name: string, ...row: (number | null)[]) => {
      tables[name].rows.push(row);
      if (tables[name].rows.length === 20_000) await flush(name);
    };
    const parents = new Map<number, number>();
    for (const r of data.relationships()) {
      if (r.type === 'member') await add('membership', r.user, r.group);
      else if (r.type === 'folder-parent') parents.set(r.folder, r.parent);
      else if (r.type === 'folder-viewer') await add('folder_viewer', r.folder, r.user ?? null, r.group ?? null);
      else if (r.type === 'document-parent') await add('document', r.document, r.folder);
      else await add('document_viewer', r.document, r.user);
    }
    for (let folder = 0; folder < data.folders; folder++) await add('folder', folder, parents.get(folder) ?? null);
    for (const name of Object.keys(tables)) await flush(name);
    await client.query(`
      CREATE INDEX ON folder_viewer (folder_id);
      CREATE INDEX ON folder_viewer (user_id);
      CREATE INDEX ON folder_viewer (group_id);`);
    await client.end();
  },

  async spicedb(data) {
    const client = v1.NewClient(spicedb.token, spicedb.endpoint, v1.ClientSecurity.INSECURE_PLAINTEXT_CREDENTIALS);
    await client.promises.writeSchema(v1.WriteSchemaRequest.create({ schema: schema('spicedb.zed') }));
    await new Promise<void>((resolve, reject) => {
      const stream = client.importBulkRelationships((error) => (error ? reject(error) : resolve()));
      void (async () => {
        for (const batch of batches(data, 1000)) {
          const relationships = batch.map(({ type, id, relation, subject }) => ({
            resource: { objectType: type, objectId: id },
            relation,
            subject: {
              object: { objectType: subject.type, objectId: subject.id },
              optionalRelation: subject.relation,
            },
          }));
          if (!stream.write(v1.ImportBulkRelationshipsRequest.create({ relationships })))
            await new Promise((drained) => stream.once('drain', drained));
        }
        stream.end();
      })().catch(reject);
    });
    client.close();
  },

  async openfga(data) {
    const { id: storeId } = await new OpenFgaClient({ apiUrl: openfgaUrl }).createStore({ name: OPENFGA_STORE });
    const setup = new OpenFgaClient({ apiUrl: openfgaUrl, storeId });
    const { authorization_model_id } = await setup.writeAuthorizationModel(JSON.parse(schema('openfga.json')));
    const client = new OpenFgaClient({ apiUrl: openfgaUrl, storeId, authorizationModelId: authorization_model_id });
    await inParallel(data, 1000, (batch) =>
      client.writeTuples(
        batch.map(({ type, id, relation, subject }) => ({
          user: `${subject.type}:${subject.id}${subject.relation && `#${subject.relation}`}`,
          relation,
          object: `${type}:${id}`,
        })),
        // A write that times out may have worked, and the client tries it again.
        { conflict: { onDuplicateWrites: ClientWriteRequestOnDuplicateWrites.Ignore } },
      ),
    );
  },

  async permify(data) {
    const client = grpc.newClient({ endpoint: permifyEndpoint, cert: null, pk: null, certChain: null, insecure: true });
    await client.schema.write({ tenantId: PERMIFY_TENANT, schema: schema('permify.perm') });
    const write = (batch: Tuple[]) =>
      client.data.write({
        tenantId: PERMIFY_TENANT,
        metadata: { schemaVersion: '' },
        tuples: batch.map(({ type, id, relation, subject }) => ({ entity: { type, id }, relation, subject })),
        attributes: [],
      });
    await inParallel(data, 1000, write);
    // Checks read the snapshot of the last write, which misses writes that ran at the same time. So write once more.
    await write([
      { type: 'group', id: 'loaded', relation: 'member', subject: { type: 'user', id: 'nobody', relation: '' } },
    ]);
  },
};

const [target, size] = process.argv.slice(2);
const started = Date.now();
await loaders[target](new Dataset(Number(size)));
console.log(`${target}: loaded in ${((Date.now() - started) / 1000).toFixed(1)} s`);
process.exit();
