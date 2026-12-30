import { NestFactory } from '@nestjs/core';
import { AppModule, identifyOrReport } from './app.js';
import { contenders } from './contenders/index.js';

const name = process.env.CONTENDER ?? 'nestjs-spicedb';
if (!contenders[name]) throw new Error(`Unknown CONTENDER "${name}": use one of ${Object.keys(contenders).join(', ')}`);

const app = await NestFactory.create(AppModule.for(contenders[name]), { logger: ['error', 'warn'] });
app.use(identifyOrReport);
app.enableShutdownHooks();
await app.listen(3000);
