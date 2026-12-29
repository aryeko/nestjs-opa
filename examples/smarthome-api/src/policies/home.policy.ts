import { Policy } from '@nestjs/authorization';
import type { User } from '../user.js';

// The demo data and rules of spicedb/ and policy-data/ in TypeScript. A real app would query its database.
interface Group {
  parent?: string;
  owner?: string;
  operators?: string[];
  cameraViewers?: Record<string, { start: string; end: string }>;
}

const groups: Record<string, Group> = {
  home_a: { owner: 'dad' },
  parents: { parent: 'home_a' },
  kids: {
    parent: 'home_a',
    operators: ['grandma'],
    cameraViewers: {
      babysitter: { start: '2026-01-01T00:00:00Z', end: '2099-01-01T00:00:00Z' },
      former_babysitter: { start: '2024-01-01T00:00:00Z', end: '2025-01-01T00:00:00Z' },
    },
  },
  kids_room: { parent: 'kids' },
  home_b: { owner: 'neighbor' },
  hall_b: { parent: 'home_b' },
};

const cameras = new Map([
  ['parents_cam', 'parents'],
  ['kids_cam', 'kids_room'],
  ['neighbor_cam', 'hall_b'],
]);

const lights = new Map([
  ['parents_light', 'parents'],
  ['kids_light', 'kids_room'],
]);

/** Whether the rule holds for the group or anything above it. */
function inherited(groupId: string | undefined, rule: (group: Group) => boolean): boolean {
  for (let group = groupId && groups[groupId]; group; group = group.parent && groups[group.parent]) {
    if (rule(group)) return true;
  }
  return false;
}

const hasRole = (user: User, ...roles: string[]) => user.roles.some(role => roles.includes(role));

/** The rules in process. Routes name this class, whichever implementation is registered for it. */
@Policy()
export class HomePolicy {
  readSecret(user: User | null): boolean | Promise<boolean> {
    return !!user && hasRole(user, 'owner');
  }

  streamCamera(user: User | null, id: string): boolean | Promise<boolean> {
    if (!user || !hasRole(user, 'owner', 'guest')) return false;
    return inherited(cameras.get(id), group => {
      const window = group.cameraViewers?.[user.id];
      const now = Date.now();
      return (
        group.owner === user.id ||
        (!!window && now >= Date.parse(window.start) && now <= Date.parse(window.end))
      );
    });
  }

  toggleLight(user: User | null, id: string): boolean | Promise<boolean> {
    if (!user || !hasRole(user, 'owner', 'operator')) return false;
    return inherited(
      lights.get(id),
      group => group.owner === user.id || !!group.operators?.includes(user.id),
    );
  }
}
