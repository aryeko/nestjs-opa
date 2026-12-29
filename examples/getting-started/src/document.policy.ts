import { Policy } from '@nestjs/authorization';
import { SpiceDbService } from 'nestjs-spicedb';

export interface User {
  id: string;
}

@Policy()
export class DocumentPolicy {
  constructor(private readonly spicedb: SpiceDbService) {}

  create(user: User | null) {
    return !!user;
  }

  view(user: User | null, id: string) {
    return this.can(user, 'view', id);
  }

  share(user: User | null, id: string) {
    return this.can(user, 'share', id);
  }

  private can(user: User | null, permission: string, id: string) {
    if (!user) return false;
    return this.spicedb.check({
      resource: { type: 'document', id },
      permission,
      subject: { type: 'user', id: user.id },
    });
  }
}
