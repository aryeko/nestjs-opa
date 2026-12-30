/** What each contender implements. The routes, the policy and the timing around it are shared. */
export interface Engine {
  check(user: string, document: string): Promise<boolean>;
  /** Uses the contender's own way to answer many checks at once. Results are in the order of `documents`. */
  checkMany(user: string, documents: string[]): Promise<boolean[]>;
}

export const ENGINE = Symbol('ENGINE');
