import type { AuthzTuplable, AuthzTuple } from '@arye/nestjs-spicedb-writer';
import { Column, Entity, PrimaryColumn, PrimaryGeneratedColumn, Unique } from 'typeorm';

@Entity()
export class Home implements AuthzTuplable {
  @PrimaryColumn()
  id!: string;

  @Column()
  ownerId!: string;

  authzTuples(): AuthzTuple[] {
    return [{ object: `home:${this.id}`, relation: 'owner', subject: `user:${this.ownerId}` }];
  }
}

/** A room or an area. Its parent is another group, or else its home. */
@Entity()
export class DeviceGroup implements AuthzTuplable {
  @PrimaryColumn()
  id!: string;

  @Column()
  homeId!: string;

  @Column({ type: 'varchar', nullable: true })
  parentId!: string | null;

  authzTuples(): AuthzTuple[] {
    const parent = this.parentId ? `device_group:${this.parentId}` : `home:${this.homeId}`;
    return [{ object: `device_group:${this.id}`, relation: 'parent', subject: parent }];
  }
}

@Entity()
export class Device implements AuthzTuplable {
  @PrimaryColumn()
  id!: string;

  @Column({ type: 'varchar' })
  kind!: 'camera' | 'light';

  @Column()
  groupId!: string;

  authzTuples(): AuthzTuple[] {
    return [
      { object: `device_${this.kind}:${this.id}`, relation: 'parent', subject: `device_group:${this.groupId}` },
    ];
  }
}

@Entity()
export class UserGroupMember implements AuthzTuplable {
  @PrimaryColumn()
  userGroupId!: string;

  @PrimaryColumn()
  userId!: string;

  authzTuples(): AuthzTuple[] {
    return [{ object: `user_group:${this.userGroupId}`, relation: 'member', subject: `user:${this.userId}` }];
  }
}

export const shareRelations = ['operator', 'camera_viewer'] as const;
export type ShareRelation = (typeof shareRelations)[number];

/** Gives a user, or a user group, access to a device group and everything below it. */
@Entity()
@Unique(['deviceGroupId', 'relation', 'userId'])
export class Share implements AuthzTuplable {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  deviceGroupId!: string;

  @Column({ type: 'varchar' })
  relation!: ShareRelation;

  @Column({ type: 'varchar', nullable: true })
  userId!: string | null;

  @Column({ type: 'varchar', nullable: true })
  userGroupId!: string | null;

  /** ISO time window. Only for camera viewers, and always both or neither. */
  @Column({ type: 'varchar', nullable: true })
  start!: string | null;

  @Column({ type: 'varchar', nullable: true })
  end!: string | null;

  authzTuples(): AuthzTuple[] {
    const { start, end } = this;
    return [
      {
        object: `device_group:${this.deviceGroupId}`,
        relation: this.relation,
        subject: this.userId ? `user:${this.userId}` : `user_group:${this.userGroupId}#member`,
        ...(start && end && { caveat: { name: 'within_time_window', context: { start, end } } }),
      },
    ];
  }
}
