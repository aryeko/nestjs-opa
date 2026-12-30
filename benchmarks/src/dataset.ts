/**
 * Documents in nested folders, shared with users and groups. The same size
 * always gives the same data, so every contender and every run gets the same.
 */
export const DEPTHS = [1, 3, 10] as const;
export type Depth = (typeof DEPTHS)[number];
export const PAGE_SIZE = 50;

export const GROUPS_PER_USER = 3;
const NONE = -1;

/** mulberry32: small, fast and seeded. */
export function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Relationship =
  | { type: 'member'; group: number; user: number }
  | { type: 'folder-parent'; folder: number; parent: number }
  | { type: 'document-parent'; document: number; folder: number }
  | { type: 'folder-viewer'; folder: number; group?: number; user?: number }
  | { type: 'document-viewer'; document: number; user: number };

export interface Question {
  user: number;
  document: number;
  allowed: boolean;
}

export interface PageQuestion {
  user: number;
  documents: number[];
  allowed: number[];
}

export class Dataset {
  readonly users: number;
  readonly groups: number;
  readonly trees: number;
  readonly folders: number;
  readonly documents: number;

  /** Row i holds the groups of user i. */
  private readonly userGroups: Int32Array;
  private readonly folderParent: Int32Array;
  private readonly folderGroupA: Int32Array;
  private readonly folderGroupB: Int32Array;
  private readonly folderUser: Int32Array;
  private readonly treeLeaf: Int32Array;
  private readonly documentUser: Int32Array;

  /** `size` is roughly the number of relationships. */
  constructor(readonly size: number) {
    const next = random(size);
    const pick = (n: number) => Math.floor(next() * n);
    const unit = size / 100;
    this.users = unit * 10;
    this.groups = unit;
    this.trees = unit * 2;
    this.documents = unit * 40;

    this.userGroups = new Int32Array(this.users * GROUPS_PER_USER);
    for (let user = 0; user < this.users; user++) {
      const chosen = new Set<number>();
      while (chosen.size < GROUPS_PER_USER) chosen.add(pick(this.groups));
      this.userGroups.set([...chosen], user * GROUPS_PER_USER);
    }

    this.treeLeaf = new Int32Array(this.trees);
    let folders = 0;
    for (let tree = 0; tree < this.trees; tree++) {
      folders += this.depthOfTree(tree);
      this.treeLeaf[tree] = folders - 1;
    }
    this.folders = folders;
    this.folderParent = new Int32Array(folders).fill(NONE);
    this.folderGroupA = new Int32Array(folders).fill(NONE);
    this.folderGroupB = new Int32Array(folders).fill(NONE);
    this.folderUser = new Int32Array(folders).fill(NONE);
    for (let tree = 0; tree < this.trees; tree++) {
      const root = this.root(tree);
      this.folderGroupA[root] = pick(this.groups);
      this.folderGroupB[root] = (this.folderGroupA[root] + 1 + pick(this.groups - 1)) % this.groups;
      this.folderUser[root] = pick(this.users);
      for (let folder = root + 1; folder <= this.treeLeaf[tree]; folder++) {
        this.folderParent[folder] = folder - 1;
        if (next() < 0.5) this.folderGroupA[folder] = pick(this.groups);
      }
    }

    this.documentUser = new Int32Array(this.documents).fill(NONE);
    for (let document = 0; document < this.documents; document++) {
      if (next() < 0.3) this.documentUser[document] = pick(this.users);
    }
  }

  private depthOfTree(tree: number): Depth {
    return DEPTHS[tree % DEPTHS.length];
  }

  private root(tree: number) {
    return this.treeLeaf[tree] - this.depthOfTree(tree) + 1;
  }

  private treeOf(document: number) {
    return document % this.trees;
  }

  private groupsOf(user: number) {
    return this.userGroups.subarray(user * GROUPS_PER_USER, (user + 1) * GROUPS_PER_USER);
  }

  *relationships(): Generator<Relationship> {
    for (let user = 0; user < this.users; user++)
      for (const group of this.groupsOf(user)) yield { type: 'member', group, user };
    for (let folder = 0; folder < this.folders; folder++) {
      if (this.folderParent[folder] !== NONE)
        yield { type: 'folder-parent', folder, parent: this.folderParent[folder] };
      for (const group of [this.folderGroupA[folder], this.folderGroupB[folder]])
        if (group !== NONE) yield { type: 'folder-viewer', folder, group };
      if (this.folderUser[folder] !== NONE) yield { type: 'folder-viewer', folder, user: this.folderUser[folder] };
    }
    for (let document = 0; document < this.documents; document++) {
      yield { type: 'document-parent', document, folder: this.treeLeaf[this.treeOf(document)] };
      if (this.documentUser[document] !== NONE)
        yield { type: 'document-viewer', document, user: this.documentUser[document] };
    }
  }

  /** The right answer, worked out without any contender. */
  canView(user: number, document: number): boolean {
    if (this.documentUser[document] === user) return true;
    const groups = this.groupsOf(user);
    for (let folder = this.treeLeaf[this.treeOf(document)]; folder !== NONE; folder = this.folderParent[folder]) {
      if (this.folderUser[folder] === user) return true;
      if (groups.includes(this.folderGroupA[folder]) || groups.includes(this.folderGroupB[folder])) return true;
    }
    return false;
  }

  /** 80% allowed, through a grant on the top folder. A few documents get most of the questions. */
  questions(depth: Depth, count: number): Question[] {
    const next = random(depth);
    const members = this.membersByGroup();
    const questions: Question[] = [];
    while (questions.length < count) {
      const document = this.popularDocument(next(), depth);
      const root = this.root(this.treeOf(document));
      const candidates = members[(next() < 0.5 ? this.folderGroupA : this.folderGroupB)[root]];
      const wanted = questions.length % 5 !== 4;
      let user = candidates?.length ? candidates[Math.floor(next() * candidates.length)] : this.folderUser[root];
      if (!wanted)
        do user = Math.floor(next() * this.users);
        while (this.canView(user, document));
      questions.push({ user, document, allowed: wanted });
    }
    return questions;
  }

  /** Pages of 50 documents, of which the user can see about half. */
  pages(count: number): PageQuestion[] {
    const next = random(PAGE_SIZE);
    const treesOfGroup: number[][] = Array.from({ length: this.groups }, () => []);
    for (let tree = 0; tree < this.trees; tree++) {
      treesOfGroup[this.folderGroupA[this.root(tree)]].push(tree);
      treesOfGroup[this.folderGroupB[this.root(tree)]].push(tree);
    }
    const perTree = this.documents / this.trees;
    const pages: PageQuestion[] = [];
    while (pages.length < count) {
      const user = Math.floor(next() * this.users);
      const trees = [...this.groupsOf(user)].flatMap((group) => treesOfGroup[group]);
      if (trees.length < 2) continue;
      const documents = new Set<number>();
      while (documents.size < PAGE_SIZE) {
        const tree = documents.size % 2 ? Math.floor(next() * this.trees) : trees[Math.floor(next() * trees.length)];
        documents.add(tree + this.trees * Math.floor(next() * perTree));
      }
      pages.push({ user, documents: [...documents], allowed: [...documents].filter((d) => this.canView(user, d)) });
    }
    return pages;
  }

  /** Zipf-like: document rank r is asked for about 1/r as often as the first. */
  private popularDocument(u: number, depth: Depth): number {
    const group = Math.floor(this.trees / DEPTHS.length);
    const rank = Math.floor((this.documents / DEPTHS.length) ** u) - 1;
    const tree = (rank % group) * DEPTHS.length + DEPTHS.indexOf(depth);
    return tree + this.trees * (Math.floor(rank / group) % (this.documents / this.trees));
  }

  private membersByGroup(): number[][] {
    const members: number[][] = Array.from({ length: this.groups }, () => []);
    for (let user = 0; user < this.users; user++) for (const group of this.groupsOf(user)) members[group].push(user);
    return members;
  }
}
