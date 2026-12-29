import { Can } from '@nestjs/authorization';
import { Body, Controller, Delete, type ExecutionContext, Get, Param, Post, Put, Req } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { DocumentPolicy, type User } from './document.policy.js';
import { Document, DocumentViewer } from './documents.entity.js';

const idParam = (context: ExecutionContext): [string] => [context.switchToHttp().getRequest().params.id];

@Controller('documents')
export class DocumentsController {
  constructor(private readonly db: DataSource) {}

  @Post()
  @Can(DocumentPolicy, 'create')
  create(@Req() { user }: { user: User }, @Body('title') title: string) {
    return this.db.manager.save(this.db.manager.create(Document, { title, ownerId: user.id }));
  }

  @Get(':id')
  @Can(DocumentPolicy, 'view', idParam)
  view(@Param('id') id: string) {
    return this.db.manager.findOneByOrFail(Document, { id });
  }

  @Put(':id/viewers/:userId')
  @Can(DocumentPolicy, 'share', idParam)
  async share(@Param('id') documentId: string, @Param('userId') userId: string) {
    await this.db.manager.save(this.db.manager.create(DocumentViewer, { documentId, userId }));
  }

  @Delete(':id/viewers/:userId')
  @Can(DocumentPolicy, 'share', idParam)
  async unshare(@Param('id') documentId: string, @Param('userId') userId: string) {
    const viewer = await this.db.manager.findOneBy(DocumentViewer, { documentId, userId });
    if (viewer) await this.db.manager.remove(viewer);
  }
}
