import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { OpaService } from '../src/opa.service';

// Uses the real OPA client over HTTP, so an incompatible SDK or zod version fails here.
describe('OpaService', () => {
  let server: Server;
  let url: string;
  let delayMs = 0;
  const requests: { path?: string; auth?: string; body: unknown }[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', chunk => (body += chunk));
      req.on('end', () => {
        requests.push({ path: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
        setTimeout(() => {
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ result: { allow: true } }));
        }, delayMs).unref();
      });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });

  it('posts the input to the policy path and returns the result', async () => {
    const input = { subject: { user_id: 'alice' } };
    const result = await new OpaService().evaluate('authz/result', input, {
      url,
      headers: { authorization: 'Bearer t' },
    });
    expect(result).toEqual({ allow: true });
    expect(requests).toEqual([
      { path: '/v1/data/authz/result', auth: 'Bearer t', body: { input } },
    ]);
  });

  it('gives up after timeoutMs', async () => {
    delayMs = 2000;
    await expect(
      new OpaService().evaluate('authz/result', {}, { url, timeoutMs: 50 }),
    ).rejects.toThrow(/timeout|timed out/i);
  });
});
