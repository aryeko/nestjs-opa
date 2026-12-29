import { Policy } from '@nestjs/authorization';
import { DataSource, In } from 'typeorm';
import { Device, DeviceGroup, Home, Share, type ShareRelation, UserGroupMember } from '../database/entities.js';
import type { User } from '../user.js';

const hasRole = (user: User, ...roles: string[]) => user.roles.some((role) => roles.includes(role));

/** The rules in process. Routes name this class, whichever implementation is registered for it. */
@Policy()
export class HomePolicy {
  constructor(private readonly db: DataSource) {}

  readSecret(user: User | null): boolean | Promise<boolean> {
    return !!user && hasRole(user, 'owner');
  }

  async streamCamera(user: User | null, id: string): Promise<boolean> {
    if (!user || !hasRole(user, 'owner', 'guest')) return false;
    return this.canUse(user, 'camera', id, 'camera_viewer');
  }

  async toggleLight(user: User | null, id: string): Promise<boolean> {
    if (!user || !hasRole(user, 'owner', 'operator')) return false;
    return this.canUse(user, 'light', id, 'operator');
  }

  async shareGroup(user: User | null, id: string): Promise<boolean> {
    if (!user || !hasRole(user, 'owner')) return false;
    return (await this.locate(id))?.ownerId === user.id;
  }

  /** Whether the user owns the home, or the relation was shared for a group above the device. */
  private async canUse(user: User, kind: Device['kind'], id: string, relation: ShareRelation): Promise<boolean> {
    const device = await this.db.manager.findOneBy(Device, { id, kind });
    const place = device && (await this.locate(device.groupId));
    if (!place) return false;
    if (place.ownerId === user.id) return true;

    const memberships = await this.db.manager.findBy(UserGroupMember, { userId: user.id });
    const target = { deviceGroupId: In(place.groupIds), relation };
    const shares = await this.db.manager.findBy(Share, [
      { ...target, userId: user.id },
      { ...target, userGroupId: In(memberships.map((m) => m.userGroupId)) },
    ]);
    const now = new Date().toISOString();
    return shares.some(({ start, end }) => !start || !end || (start <= now && now <= end));
  }

  /** The group with every group above it, and the owner of their home. */
  private async locate(groupId: string): Promise<{ groupIds: string[]; ownerId?: string } | undefined> {
    const groupIds: string[] = [];
    let homeId: string | undefined;
    for (let id: string | null = groupId; id && !groupIds.includes(id);) {
      const group: DeviceGroup | null = await this.db.manager.findOneBy(DeviceGroup, { id });
      if (!group) return undefined;
      groupIds.push(id);
      homeId = group.homeId;
      id = group.parentId;
    }
    const home = await this.db.manager.findOneBy(Home, { id: homeId });
    return { groupIds, ownerId: home?.ownerId };
  }
}
