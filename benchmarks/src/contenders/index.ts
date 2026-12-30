import type { ModuleMetadata, Type } from '@nestjs/common';
import { SpiceDbModule } from 'nestjs-spicedb';
import { OpaModule } from 'nestjs-spicedb-opa';
import type { Engine } from '../engine.js';
import { opaUrl, spicedb } from '../env.js';
import { CasbinEngine } from './casbin.js';
import { CaslEngine } from './casl.js';
import { CerbosEngine } from './cerbos.js';
import { NestjsSpiceDbEngine, NestjsSpiceDbOpaEngine } from './nestjs-spicedb.js';
import { NoneEngine } from './none.js';
import { OpenFgaEngine } from './openfga.js';
import { PermifyEngine } from './permify.js';
import { SpiceDbRawBulkEngine, SpiceDbRawEngine } from './spicedb-raw.js';
import { SqlEngine } from './sql.js';

export interface Contender {
  engine: Type<Engine>;
  imports?: ModuleMetadata['imports'];
  /** Services from docker-compose.yml that run while it is measured, next to Postgres. */
  services: string[];
}

export const contenders: Record<string, Contender> = {
  none: { engine: NoneEngine, services: [] },
  sql: { engine: SqlEngine, services: [] },
  casl: { engine: CaslEngine, services: [] },
  casbin: { engine: CasbinEngine, services: [] },
  cerbos: { engine: CerbosEngine, services: ['cerbos'] },
  openfga: { engine: OpenFgaEngine, services: ['openfga'] },
  'openfga-cached': { engine: OpenFgaEngine, services: ['openfga-cached'] },
  permify: { engine: PermifyEngine, services: ['permify'] },
  'permify-cached': { engine: PermifyEngine, services: ['permify-cached'] },
  'spicedb-raw': { engine: SpiceDbRawEngine, services: ['spicedb'] },
  'spicedb-raw-bulk': { engine: SpiceDbRawBulkEngine, services: ['spicedb'] },
  'nestjs-spicedb': {
    engine: NestjsSpiceDbEngine,
    imports: [SpiceDbModule.forRoot(spicedb)],
    services: ['spicedb'],
  },
  'nestjs-spicedb-fresh': {
    engine: NestjsSpiceDbEngine,
    imports: [SpiceDbModule.forRoot({ ...spicedb, fullyConsistent: true })],
    services: ['spicedb'],
  },
  'nestjs-spicedb-opa': {
    engine: NestjsSpiceDbOpaEngine,
    imports: [SpiceDbModule.forRoot(spicedb), OpaModule.forRoot({ url: opaUrl, timeoutMs: spicedb.timeoutMs })],
    services: ['spicedb', 'opa'],
  },
};
