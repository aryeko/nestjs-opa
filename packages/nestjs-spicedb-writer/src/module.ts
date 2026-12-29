import { DynamicModule, Module } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuthzedClient, type SpiceDbClient, type SpiceDbConnection } from './spicedb.client.js';
import { AuthzOutboxSubscriber } from './subscribers/authz.subscriber.js';
import { SpiceDbWriterService, type WriterOptions } from './writer.service.js';

export interface SpiceDbWriterModuleOptions extends WriterOptions {
  spicedb: SpiceDbConnection | SpiceDbClient;
}

/**
 * Records relationship changes from the app's default TypeORM DataSource and
 * syncs them to SpiceDB. Add `AuthzOutbox` to the DataSource's entities.
 */
@Module({})
export class SpiceDbWriterModule {
  static forRoot({ spicedb, ...options }: SpiceDbWriterModuleOptions): DynamicModule {
    return {
      module: SpiceDbWriterModule,
      providers: [
        {
          provide: SpiceDbWriterService,
          inject: [DataSource],
          useFactory: (dataSource: DataSource) => {
            if (!dataSource.subscribers.some(s => s instanceof AuthzOutboxSubscriber)) {
              dataSource.subscribers.push(new AuthzOutboxSubscriber());
            }
            const client = 'writeRelationships' in spicedb ? spicedb : new AuthzedClient(spicedb);
            return new SpiceDbWriterService(dataSource, client, options);
          },
        },
      ],
      exports: [SpiceDbWriterService],
    };
  }
}
