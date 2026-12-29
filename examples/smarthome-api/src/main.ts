import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

const app = await NestFactory.create(AppModule.forRoot(process.env));
app.enableShutdownHooks();
await app.listen(3000);
