import { AuthorizationModule, Can, Policy } from '@nestjs/authorization';
import {
  Controller,
  type DynamicModule,
  type ExecutionContext,
  Delete,
  Get,
  Inject,
  Module,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { collectDefaultMetrics, Histogram, register } from 'prom-client';
import type { Contender } from './contenders/index.js';
import { type ChangingEngine, ENGINE, type Engine } from './engine.js';

interface User {
  id: string;
}

collectDefaultMetrics();
const policySeconds = new Histogram({
  name: 'bench_policy_seconds',
  help: 'Time spent in the policy, without the rest of the request',
  labelNames: ['method'],
  buckets: [0.0001, 0.00025, 0.0005, 0.001, 0.002, 0.003, 0.005, 0.0075, 0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 5],
});

/** The same for every contender. Only the engine behind it changes. */
@Policy()
export class DocumentPolicy {
  constructor(@Inject(ENGINE) private readonly engine: Engine) {}

  async view(user: User | null, id: string) {
    if (!user) return false;
    const stop = policySeconds.startTimer({ method: 'check' });
    try {
      return await this.engine.check(user.id, id);
    } finally {
      stop();
    }
  }

  list(user: User | null) {
    return !!user;
  }

  async visible(user: User, ids: string[]) {
    const stop = policySeconds.startTimer({ method: 'checkMany' });
    try {
      const allowed = await this.engine.checkMany(user.id, ids);
      return ids.filter((_, i) => allowed[i]);
    } finally {
      stop();
    }
  }
}

const idParam = (context: ExecutionContext): [string] => [context.switchToHttp().getRequest().params.id];

@Controller('documents')
class DocumentsController {
  constructor(private readonly policy: DocumentPolicy) {}

  @Get()
  @Can(DocumentPolicy, 'list')
  list(@Req() { user }: { user: User }, @Query('ids') ids: string) {
    // Only numbers get through, because the answer repeats them.
    return this.policy.visible(
      user,
      ids.split(',').map((id) => String(Number(id))),
    );
  }

  @Get(':id')
  @Can(DocumentPolicy, 'view', idParam)
  view(@Param('id') id: string) {
    return { id };
  }
}

/** Only for the test in which permissions change. */
@Controller('documents/:id/viewers/:user')
class SharesController {
  constructor(@Inject(ENGINE) private readonly engine: ChangingEngine) {}

  @Post()
  @Can(DocumentPolicy, 'list')
  grant(@Param('id') id: string, @Param('user') user: string) {
    return this.engine.grant(user, id);
  }

  @Delete()
  @Can(DocumentPolicy, 'list')
  revoke(@Param('id') id: string, @Param('user') user: string) {
    return this.engine.revoke(user, id);
  }
}

@Module({})
export class AppModule {
  static for({ engine, imports = [] }: Contender, changing = false): DynamicModule {
    return {
      module: AppModule,
      imports: [AuthorizationModule.forRoot(), ...imports],
      controllers: changing ? [DocumentsController, SharesController] : [DocumentsController],
      providers: [DocumentPolicy, { provide: ENGINE, useClass: engine }],
    };
  }
}

interface HttpRequest {
  headers: Record<string, string>;
  path: string;
  user?: User;
}

interface HttpResponse {
  setHeader(name: string, value: string): void;
  end(body: string): void;
}

/** Stands in for authentication, and serves the metrics before the deny-by-default guard. */
export async function identifyOrReport(request: HttpRequest, response: HttpResponse, next: () => void) {
  if (request.path === '/metrics') {
    response.setHeader('content-type', register.contentType);
    response.end(await register.metrics());
    return;
  }
  const id = request.headers['x-user'];
  if (id) request.user = { id };
  next();
}
