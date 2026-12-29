import {
  Column,
  DeleteDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryColumn,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { AuthzTuplable, AuthzTuple } from '../src/index.js';

@Entity()
export class Membership implements AuthzTuplable {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  homeId!: string;

  @Column()
  userId!: string;

  @Column()
  role!: string;

  @Column({ type: 'varchar', nullable: true })
  until!: string | null;

  @Column({ default: '' })
  note!: string;

  @DeleteDateColumn()
  deletedAt!: Date | null;

  authzTuples(): AuthzTuple[] {
    return [
      {
        object: `home:${this.homeId}`,
        relation: this.role,
        subject: `user:${this.userId}`,
        ...(this.until && { caveat: { name: 'before', context: { until: this.until } } }),
      },
    ];
  }
}

@Entity()
export class Badge implements AuthzTuplable {
  @PrimaryColumn()
  userId!: string;

  authzTuples = (): AuthzTuple[] => [{ object: 'home:a', relation: 'resident', subject: `user:${this.userId}` }];
}

@Entity()
export class Note {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  text!: string;
}

@Entity()
export class Home {
  @PrimaryColumn()
  id!: string;

  @OneToMany(() => Device, (device) => device.home, { cascade: true })
  devices!: Device[];

  constructor(id: string) {
    this.id = id;
  }
}

@Entity()
export class Device implements AuthzTuplable {
  @PrimaryColumn()
  id!: string;

  @Column()
  homeId!: string;

  @ManyToOne(() => Home, (home) => home.devices)
  @JoinColumn({ name: 'homeId' })
  home?: Home;

  constructor(id: string, home?: Home) {
    this.id = id;
    if (home) this.home = home;
  }

  authzTuples(): AuthzTuple[] {
    return [{ object: `device:${this.id}`, relation: 'home', subject: `home:${this.homeId}` }];
  }
}
