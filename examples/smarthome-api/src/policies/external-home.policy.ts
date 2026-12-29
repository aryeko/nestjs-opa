import { OpaService } from '@arye/nestjs-opa-adapter';
import { SpiceDbService } from '@arye/nestjs-spicedb-adapter';
import { Injectable } from '@nestjs/common';
import type { User } from '../user.js';
import type { HomePolicy } from './home.policy.js';

/** SpiceDB answers who is related to what, and OPA makes the final decision with that answer. */
@Injectable()
export class ExternalHomePolicy implements Pick<HomePolicy, keyof HomePolicy> {
  constructor(
    private readonly spicedb: SpiceDbService,
    private readonly opa: OpaService,
  ) {}

  readSecret(user: User | null) {
    return this.decide(user, 'secret.read');
  }

  streamCamera(user: User | null, id: string) {
    return this.decide(user, 'camera.stream', { type: 'device_camera', id, permission: 'view_camera' });
  }

  toggleLight(user: User | null, id: string) {
    return this.decide(user, 'light.toggle', { type: 'device_light', id, permission: 'manage' });
  }

  shareGroup(user: User | null, id: string) {
    return this.decide(user, 'group.share', { type: 'device_group', id, permission: 'manage' });
  }

  private async decide(
    user: User | null,
    action: string,
    resource?: { type: string; id: string; permission: string },
  ): Promise<boolean> {
    if (!user) return false;
    const relationships = [];
    if (resource) {
      const { type, id, permission } = resource;
      const allowed = await this.spicedb.check({
        resource: { type, id },
        permission,
        subject: { type: 'user', id: user.id },
        context: { now: new Date().toISOString() },
      });
      relationships.push({ resourceType: type, resourceId: id, permission, allowed });
    }
    return this.opa.allows({
      subject: { type: 'user', id: user.id, roles: user.roles },
      action,
      relationships,
    });
  }
}
