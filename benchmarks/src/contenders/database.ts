import type { OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import { databaseUrl, POOL_SIZE } from '../env.js';

/** For the contenders that read relationships from the app's own tables. Queries are prepared once per connection. */
export class Database implements OnModuleDestroy {
  protected readonly pool = new pg.Pool({ connectionString: databaseUrl, max: POOL_SIZE });

  protected async rows<Row extends pg.QueryResultRow>(name: string, text: string, values: unknown[]): Promise<Row[]> {
    return (await this.pool.query<Row>({ name, text, values })).rows;
  }

  onModuleDestroy() {
    return this.pool.end();
  }
}
