import { promises as fs } from 'fs';
import path from 'path';
import { parseArgs } from 'util';

async function main() {
  const root = path.resolve(import.meta.dirname, '..', '..');
  const dist = path.join(root, 'dist', 'bundle');
  const revision = process.env.BUNDLE_REVISION || 'dev';

  await fs.rm(dist, { recursive: true, force: true });
  await fs.mkdir(dist, { recursive: true });

  // copy policy files
  await fs.cp(path.join(root, 'policy'), dist, { recursive: true });

  // OPA bundles only load files named data.json, at the path of their directory
  const { data } = parseArgs({ options: { data: { type: 'string' } } }).values;
  if (data) await fs.cp(path.resolve(data), dist, { recursive: true });

  const manifest = { revision };
  await fs.writeFile(path.join(dist, '.manifest'), JSON.stringify(manifest, null, 2));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
