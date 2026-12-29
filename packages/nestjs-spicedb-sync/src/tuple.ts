export interface AuthzTuple {
  /** `type:id` */
  object: string;
  relation: string;
  /** `type:id`, or `type:id#relation` for a set such as the members of a group */
  subject: string;
  /** Condition from the SpiceDB schema, such as a time window. `context` must be JSON. */
  caveat?: { name: string; context?: Record<string, unknown> };
}

export interface ObjectRef {
  type: string;
  id: string;
}

const TYPE = '[a-z][a-z0-9_]*(?:/[a-z][a-z0-9_]*)*';
const OBJECT = new RegExp(`^(${TYPE}):([a-zA-Z0-9/_|\\-=+]{1,1024})$`);
// A subject may also be a wildcard, such as user:*
const SUBJECT = new RegExp(`^(${TYPE}):([a-zA-Z0-9/_|\\-=+]{1,1024}|\\*)(?:#([a-z][a-z0-9_]*))?$`);
const RELATION = /^[a-z][a-z0-9_]*$/;

export function parseObject(value: string): ObjectRef {
  const match = OBJECT.exec(value);
  if (!match) throw new Error(`Invalid authorization object "${value}": expected type:id`);
  return { type: match[1], id: match[2] };
}

export function parseSubject(value: string): ObjectRef & { relation?: string } {
  const match = SUBJECT.exec(value);
  if (!match) throw new Error(`Invalid authorization subject "${value}": expected type:id or type:id#relation`);
  return { type: match[1], id: match[2], ...(match[3] && { relation: match[3] }) };
}

export function assertValidTuple({ object, relation, subject }: AuthzTuple): void {
  parseObject(object);
  parseSubject(subject);
  if (!RELATION.test(relation)) throw new Error(`Invalid authorization relation "${relation}"`);
}

/** Identifies a relationship. SpiceDB holds at most one per key, whatever its caveat. */
export function tupleKey({ object, relation, subject }: Pick<AuthzTuple, 'object' | 'relation' | 'subject'>): string {
  return `${object}#${relation}@${subject}`;
}
