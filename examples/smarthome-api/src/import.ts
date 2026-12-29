import { SpiceDbWriterService } from '@arye/nestjs-spicedb-writer';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

// Copies the rows that are already in the database to SpiceDB. Needs AUTHZ_BACKEND=external.
const app = await NestFactory.createApplicationContext(AppModule.forRoot(process.env));
const writer = app.get(SpiceDbWriterService, { strict: false });
console.log('Imported', await writer.importExisting());
await writer.flush();
await app.close();
