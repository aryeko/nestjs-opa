import type { AuthzTuplable } from 'nestjs-spicedb-sync';
import { Column, Entity, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';

@Entity()
export class Document implements AuthzTuplable {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column()
  title!: string;

  @Column()
  ownerId!: string;

  authzTuples() {
    return [{ object: `document:${this.id}`, relation: 'owner', subject: `user:${this.ownerId}` }];
  }
}

@Entity()
export class DocumentViewer implements AuthzTuplable {
  @PrimaryColumn('uuid')
  documentId!: string;

  @PrimaryColumn()
  userId!: string;

  authzTuples() {
    return [{ object: `document:${this.documentId}`, relation: 'viewer', subject: `user:${this.userId}` }];
  }
}
