import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export type AuthzOperation = 'insert' | 'delete';

/** A pending relationship change. Written in the same transaction as the data it describes. */
@Entity('authz_outbox')
@Index(['processedAt', 'failedAt', 'id'])
export class AuthzOutbox {
  /** Increasing, so that changes reach SpiceDB in the order they were made. */
  @PrimaryGeneratedColumn('increment')
  id!: number;

  @Column()
  object!: string; // e.g., 'device:123'

  @Column()
  relation!: string;

  @Column()
  subject!: string; // e.g., 'user:456' or 'user_group:7#member'

  @Column({ type: 'varchar', nullable: true })
  caveatName!: string | null;

  @Column({ type: 'simple-json', nullable: true })
  caveatContext!: Record<string, unknown> | null;

  @Column({ type: 'varchar', default: 'insert' })
  operation!: AuthzOperation;

  @CreateDateColumn()
  createdAt!: Date;

  @Column({ type: Date, nullable: true })
  processedAt!: Date | null;

  /** How often SpiceDB rejected this change. Outages do not count. */
  @Column({ default: 0 })
  retryCount!: number;

  /** Set when the writer gives up on a rejected change. Clear it to try again. */
  @Column({ type: Date, nullable: true })
  failedAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  lastError!: string | null;
}
