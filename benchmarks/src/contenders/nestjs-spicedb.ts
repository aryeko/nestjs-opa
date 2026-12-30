import { Injectable } from '@nestjs/common';
import { SpiceDbService } from 'nestjs-spicedb';
import { OpaService } from 'nestjs-spicedb-opa';
import type { Engine } from '../engine.js';

const viewOf = (user: string, document: string) => ({
  resource: { type: 'document', id: document },
  permission: 'view',
  subject: { type: 'user', id: user },
});

@Injectable()
export class NestjsSpiceDbEngine implements Engine {
  constructor(private readonly spicedb: SpiceDbService) {}

  check(user: string, document: string) {
    return this.spicedb.check(viewOf(user, document));
  }

  checkMany(user: string, documents: string[]) {
    return this.spicedb.checkAll(documents.map((document) => viewOf(user, document)));
  }
}

/** SpiceDB answers first, and OPA decides with that answer, as in the smart-home example. */
@Injectable()
export class NestjsSpiceDbOpaEngine implements Engine {
  constructor(
    private readonly spicedb: SpiceDbService,
    private readonly opa: OpaService,
  ) {}

  async check(user: string, document: string) {
    return this.decide(user, await this.spicedb.check(viewOf(user, document)));
  }

  async checkMany(user: string, documents: string[]) {
    const related = await this.spicedb.checkAll(documents.map((document) => viewOf(user, document)));
    return Promise.all(related.map((allowed) => this.decide(user, allowed)));
  }

  private decide(user: string, allowed: boolean) {
    return this.opa.allows({ subject: { type: 'user', id: user }, action: 'document.view', relationship: { allowed } });
  }
}
