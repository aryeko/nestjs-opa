/** What each contender implements. The routes, the policy and the timing around it are shared. */
export interface Engine {
  check(user: string, document: string): Promise<boolean>;
  /** Uses the contender's own way to answer many checks at once. Results are in the order of `documents`. */
  checkMany(user: string, documents: string[]): Promise<boolean[]>;
}

/** For the test in which permissions change. Both answer once the app would tell the user that it is done. */
export interface ChangingEngine extends Engine {
  grant(user: string, document: string): Promise<void>;
  revoke(user: string, document: string): Promise<void>;
}

export const ENGINE = Symbol('ENGINE');
