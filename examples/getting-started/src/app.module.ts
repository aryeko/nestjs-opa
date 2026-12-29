import { AuthorizationModule } from '@nestjs/authorization';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SpiceDbModule } from 'nestjs-spicedb';
import { AuthzOutbox, SpiceDbSyncModule } from 'nestjs-spicedb-sync';
import { DocumentPolicy } from './document.policy.js';
import { DocumentsController } from './documents.controller.js';
import { Document, DocumentViewer } from './documents.entity.js';

const spicedb = { endpoint: 'localhost:50051', token: 'dev-token', insecure: true };

@Module({
  imports: [
    AuthorizationModule.forRoot(),
    TypeOrmModule.forRoot({
      type: 'postgres',
      url: 'postgres://postgres:postgres@localhost:5432/postgres',
      entities: [Document, DocumentViewer, AuthzOutbox],
      synchronize: true, // use migrations in a real app
    }),
    SpiceDbModule.forRoot(spicedb),
    SpiceDbSyncModule.forRoot({ spicedb }),
  ],
  controllers: [DocumentsController],
  providers: [DocumentPolicy],
})
export class AppModule {}
