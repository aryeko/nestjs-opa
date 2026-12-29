import { DynamicModule, Module } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthzedClient, type SpiceDbClient, type SpiceDbConnection } from './spicedb.client.js';
import { AuthzOutboxSubscriber } from './subscribers/authz.subscriber.js';
import { SpiceDbSyncService, type SyncOptions } from './sync.service.js';

export interface SpiceDbSyncModuleOptions extends SyncOptions {
  spicedb: SpiceDbConnection | SpiceDbClient;
}

/**
 * Records relationship changes from the app's default TypeORM DataSource and
 * syncs them to SpiceDB. Add `AuthzOutbox` to the DataSource's entities.
 */
@Module({})
export class SpiceDbSyncModule {
  static forRoot({ spicedb, ...options }: SpiceDbSyncModuleOptions): DynamicModule {
    return {
      module: SpiceDbSyncModule,
      providers: [
        {
          provide: SpiceDbSyncService,
          inject: [DataSource],
          useFactory: (dataSource: DataSource) => {
            if (!dataSource.subscribers.some((s) => s instanceof AuthzOutboxSubscriber)) {
              dataSource.subscribers.push(new AuthzOutboxSubscriber());
            }
            const client = 'writeRelationships' in spicedb ? spicedb : new AuthzedClient(spicedb);
            return new SpiceDbSyncService(dataSource, client, options);
          },
        },
      ],
      exports: [SpiceDbSyncService],
    };
  }
}
