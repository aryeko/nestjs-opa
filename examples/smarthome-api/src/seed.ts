import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { databaseOptions } from './database/database.module.js';
import { seed } from './database/seed.js';

const db = await new DataSource(databaseOptions(process.env)).initialize();
await seed(db);
await db.destroy();
