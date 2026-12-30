import { describe, expect, it } from 'vitest';
import { Dataset, DEPTHS, PAGE_SIZE } from '../src/dataset.js';

const data = new Dataset(10_000);
const relationships = [...data.relationships()];

/** Works out the answer from the relationships alone, to check the shortcut in Dataset. */
function canView(user: number, document: number): boolean {
  const groups = new Set(relationships.flatMap((r) => (r.type === 'member' && r.user === user ? [r.group] : [])));
  let folder: number | undefined;
  for (const r of relationships) {
    if (r.type === 'document-viewer' && r.document === document && r.user === user) return true;
    if (r.type === 'document-parent' && r.document === document) folder = r.folder;
  }
  while (folder !== undefined) {
    let parent: number | undefined;
    for (const r of relationships) {
      if (r.type === 'folder-viewer' && r.folder === folder && (r.user === user || groups.has(r.group!))) return true;
      if (r.type === 'folder-parent' && r.folder === folder) parent = r.parent;
    }
    folder = parent;
  }
  return false;
}

describe('Dataset', () => {
  it('has about as many relationships as asked, without duplicates', () => {
    expect(relationships.length).toBeGreaterThan(9_500);
    expect(relationships.length).toBeLessThan(10_500);
    expect(new Set(relationships.map((r) => JSON.stringify(r))).size).toBe(relationships.length);
  });

  it('is the same every time', () => {
    expect([...new Dataset(10_000).relationships()]).toEqual(relationships);
  });

  it.each(DEPTHS)('has right answers for depth %i, 80%% of them allowed', (depth) => {
    const questions = data.questions(depth, 200);
    expect(questions.filter((q) => q.allowed)).toHaveLength(160);
    for (const { user, document, allowed } of questions) expect(canView(user, document)).toBe(allowed);
  });

  it('has right answers for pages, with some documents allowed and some not', () => {
    for (const { user, documents, allowed } of data.pages(5)) {
      expect(new Set(documents).size).toBe(PAGE_SIZE);
      expect(documents.filter((document) => canView(user, document))).toEqual(allowed);
      expect(allowed.length).toBeGreaterThan(0);
      expect(allowed.length).toBeLessThan(PAGE_SIZE);
    }
  });
});
