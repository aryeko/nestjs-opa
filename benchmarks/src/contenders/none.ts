import type { Engine } from '../engine.js';

/** Lets everyone in. Shows what the route costs without authorization. */
export class NoneEngine implements Engine {
  async check() {
    return true;
  }

  async checkMany(_user: string, documents: string[]) {
    return documents.map(() => true);
  }
}
