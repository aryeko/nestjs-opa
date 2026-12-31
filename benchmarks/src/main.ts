import { NestFactory } from '@nestjs/core';
import { AppModule, identifyOrReport } from './app.js';
import { changingContenders } from './contenders/changing.js';
import { contenders as stillContenders } from './contenders/index.js';

const changing = process.env.CHANGING === '1';
const contenders = changing ? changingContenders : stillContenders;
const name = process.env.CONTENDER ?? 'nestjs-spicedb';
if (!contenders[name]) throw new Error(`Unknown CONTENDER "${name}": use one of ${Object.keys(contenders).join(', ')}`);

const app = await NestFactory.create(AppModule.for(contenders[name], changing), { logger: ['error', 'warn'] });
app.use(identifyOrReport);
app.enableShutdownHooks();
if (changing) {
  // A reload can block an instance for so long that Node would drop the connections of waiting users.
  Object.assign(app.getHttpServer(), { keepAliveTimeout: 0, headersTimeout: 0, requestTimeout: 0 });
}
await app.listen(3000);
