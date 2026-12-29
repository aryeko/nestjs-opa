import { SpiceDbSyncService } from 'nestjs-spicedb-sync';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

// Copies the rows that are already in the database to SpiceDB. Needs AUTHZ_BACKEND=external.
const app = await NestFactory.createApplicationContext(AppModule.forRoot(process.env));
const sync = app.get(SpiceDbSyncService, { strict: false });
console.log('Imported', await sync.importExisting());
await sync.flush();
await app.close();
