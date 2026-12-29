import type { DataSource } from 'typeorm';
import { Device, DeviceGroup, Home, Share, UserGroupMember } from './entities.js';

/**
 * Demo data. Inserted before the SpiceDB writer is attached, so it stands for
 * the rows that an app already has when it adopts SpiceDB.
 */
export async function seed(db: DataSource): Promise<void> {
  if (await db.manager.count(Home)) return;
  await db.transaction(async (manager) => {
    await manager.insert(Home, [
      { id: 'a', ownerId: 'dad' },
      { id: 'b', ownerId: 'neighbor' },
    ]);
    await manager.insert(DeviceGroup, [
      { id: 'parents', homeId: 'a' },
      { id: 'kids', homeId: 'a' },
      { id: 'kids_room', homeId: 'a', parentId: 'kids' },
      { id: 'hall_b', homeId: 'b' },
    ]);
    await manager.insert(Device, [
      { id: 'parents_cam', kind: 'camera', groupId: 'parents' },
      { id: 'kids_cam', kind: 'camera', groupId: 'kids_room' },
      { id: 'neighbor_cam', kind: 'camera', groupId: 'hall_b' },
      { id: 'parents_light', kind: 'light', groupId: 'parents' },
      { id: 'kids_light', kind: 'light', groupId: 'kids_room' },
    ]);
    await manager.insert(UserGroupMember, { userGroupId: 'grandparents', userId: 'grandma' });
    const viewer = { deviceGroupId: 'kids', relation: 'camera_viewer' as const };
    await manager.insert(Share, [
      { deviceGroupId: 'kids', relation: 'operator', userGroupId: 'grandparents' },
      { ...viewer, userId: 'babysitter', start: '2026-01-01T00:00:00.000Z', end: '2099-01-01T00:00:00.000Z' },
      { ...viewer, userId: 'former_babysitter', start: '2024-01-01T00:00:00.000Z', end: '2025-01-01T00:00:00.000Z' },
    ]);
  });
}
