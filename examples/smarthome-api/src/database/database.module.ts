import { AuthzOutbox } from '@arye/nestjs-spicedb-writer';
import { type DynamicModule, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, type DataSourceOptions } from 'typeorm';
import { Device, DeviceGroup, Home, Share, UserGroupMember } from './entities.js';
import { seed } from './seed.js';

/** Postgres if `DATABASE_URL` is set, or else SQLite in memory with the demo data. */
export function databaseOptions(env: NodeJS.ProcessEnv): DataSourceOptions {
  return {
    ...(env.DATABASE_URL ? { type: 'postgres', url: env.DATABASE_URL } : { type: 'sqljs' }),
    entities: [Device, DeviceGroup, Home, Share, UserGroupMember, AuthzOutbox],
    synchronize: true, // for the demo; use migrations in a real app
  };
}

@Module({})
export class DatabaseModule {
  static forRoot(env: NodeJS.ProcessEnv): DynamicModule {
    return {
      module: DatabaseModule,
      imports: [
        TypeOrmModule.forRootAsync({
          useFactory: () => databaseOptions(env),
          dataSourceFactory: async options => {
            const db = await new DataSource(options!).initialize();
            if (!env.DATABASE_URL) await seed(db);
            return db;
          },
        }),
      ],
    };
  }
}
