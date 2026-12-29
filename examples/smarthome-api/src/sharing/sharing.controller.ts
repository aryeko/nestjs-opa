import { Can } from '@nestjs/authorization';
import { BadRequestException, Body, Controller, Delete, type ExecutionContext, Param, Put } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Share, type ShareRelation, shareRelations } from '../database/entities.js';
import { HomePolicy } from '../policies/home.policy.js';

interface ShareBody {
  start?: string;
  end?: string;
}

const groupId = (context: ExecutionContext): [string] => [context.switchToHttp().getRequest().params.id];

/** Changes who has access. The SpiceDB writer picks up what `save()` and `remove()` do here. */
@Controller('groups/:id/:relation/:userId')
@Can(HomePolicy, 'shareGroup', groupId)
export class SharingController {
  constructor(private readonly db: DataSource) {}

  @Put()
  async share(
    @Param('id') deviceGroupId: string,
    @Param('relation') relation: string,
    @Param('userId') userId: string,
    @Body() { start, end }: ShareBody = {},
  ) {
    const key = { deviceGroupId, relation: parseRelation(relation), userId: parseUserId(userId) };
    if (!start !== !end) throw new BadRequestException('Send both start and end, or neither');
    if (start && relation !== 'camera_viewer')
      throw new BadRequestException('Only camera viewers can have a time window');
    const repo = this.db.getRepository(Share);
    const share = (await repo.findOneBy(key)) ?? repo.create(key);
    share.start = start ? parseTime(start) : null;
    share.end = end ? parseTime(end) : null;
    await repo.save(share);
    return { shared: true };
  }

  @Delete()
  async unshare(
    @Param('id') deviceGroupId: string,
    @Param('relation') relation: string,
    @Param('userId') userId: string,
  ) {
    const repo = this.db.getRepository(Share);
    await repo.remove(await repo.findBy({ deviceGroupId, relation: parseRelation(relation), userId }));
    return { shared: false };
  }
}

function parseRelation(value: string): ShareRelation {
  const relation = shareRelations.find((r) => r === value);
  if (!relation) throw new BadRequestException(`The relation must be one of: ${shareRelations.join(', ')}`);
  return relation;
}

function parseUserId(value: string): string {
  // Notably not `*`, which would mean every user in SpiceDB.
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(value)) throw new BadRequestException('Invalid user id');
  return value;
}

function parseTime(value: string): string {
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) throw new BadRequestException(`Invalid time "${value}"`);
  return time.toISOString();
}
