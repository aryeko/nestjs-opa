import { OpaModule } from '@arye/nestjs-opa-adapter';
import { SpiceDbModule } from '@arye/nestjs-spicedb-adapter';
import { SpiceDbWriterModule } from '@arye/nestjs-spicedb-writer';
import { type DynamicModule, Module } from '@nestjs/common';
import { ExternalHomePolicy } from './external-home.policy.js';
import { HomePolicy } from './home.policy.js';

/** The routes are the same for both backends; only this choice differs. */
@Module({})
export class PoliciesModule {
  static forRoot(env: NodeJS.ProcessEnv): DynamicModule {
    const backend = env.AUTHZ_BACKEND ?? 'in-process';
    switch (backend) {
      case 'in-process':
        return { module: PoliciesModule, providers: [HomePolicy] };
      case 'external': {
        const spicedb = {
          endpoint: env.SPICEDB_ENDPOINT ?? 'localhost:50051',
          token: env.SPICEDB_TOKEN ?? 'dev-token',
          insecure: env.SPICEDB_TLS !== 'true',
        };
        return {
          module: PoliciesModule,
          imports: [
            OpaModule.forRoot({ url: env.OPA_URL ?? 'http://localhost:8181' }),
            SpiceDbModule.forRoot(spicedb),
            SpiceDbWriterModule.forRoot({ spicedb }),
          ],
          providers: [{ provide: HomePolicy, useClass: ExternalHomePolicy }],
        };
      }
      default:
        throw new Error(`Unknown AUTHZ_BACKEND "${backend}": use "in-process" or "external"`);
    }
  }
}
