/** Keeps one results folder to one version of the code and one machine. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

/** Names the code that is running: the commit, and a hash of any uncommitted changes to the repository. */
export function codeVersion(directory: string): { commit: string; uncommitted: string } {
  const git = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync('git', args, {
      cwd: directory,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (status !== 0) throw new Error(`git ${args[0]} failed: ${stderr}`);
    return stdout;
  };
  const changes = git('status', '--porcelain') + git('diff', 'HEAD');
  return {
    commit: git('rev-parse', 'HEAD').trim(),
    uncommitted: changes && createHash('sha256').update(changes).digest('hex').slice(0, 12),
  };
}

/**
 * Writes `machine.json`. An interrupted run continues with the results it
 * already has, so this refuses to continue when they came from something else.
 */
export function claimResults(directory: string, manifest: Record<string, unknown>) {
  const file = `${directory}/machine.json`;
  const hasResults = readdirSync(directory, { withFileTypes: true }).some(
    (entry) => entry.isDirectory() && readdirSync(`${directory}/${entry.name}`).length > 0,
  );
  if (hasResults) {
    const earlier = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    const changed = [...new Set([...Object.keys(earlier), ...Object.keys(manifest)])].filter(
      (key) => !isDeepStrictEqual(earlier[key], manifest[key]),
    );
    if (changed.length)
      throw new Error(
        `${directory} has results from a different setup (changed: ${changed.join(', ')}). ` +
          'Move or delete that folder to start again, or go back to the earlier setup to continue.',
      );
  }
  writeFileSync(file, JSON.stringify(manifest, null, 2));
}
