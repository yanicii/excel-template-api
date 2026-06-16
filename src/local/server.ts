/**
 * Local development server.
 *
 * A dependency-free Node http server that invokes the Lambda handler directly.
 * It builds a minimal API Gateway (REST) event from each request — with the
 * body base64-encoded, as API Gateway delivers multipart/binary uploads — so
 * the handler runs unchanged.
 *
 *   IS_OFFLINE=true npm run dev
 *
 * Then POST multipart/form-data to http://localhost:3000/template.
 *
 * Note: this harness does NOT enforce the X-Api-Key check that API Gateway
 * applies in AWS — it is for local development only.
 */
import { createServer, IncomingMessage, ServerResponse } from 'http';
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';

import { handler as templateHandler } from '../excel-template-api/lambda';

process.env.IS_OFFLINE = process.env.IS_OFFLINE ?? 'true';

const PORT = Number(process.env.PORT ?? 3000);

const ROUTE = '/template';

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c as Buffer));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function toEvent(method: string, headers: Record<string, string>, body: Buffer): APIGatewayProxyEvent {
  // The handler reads the body base64-decoded when isBase64Encoded is true,
  // which mirrors how API Gateway forwards binary multipart payloads.
  return {
    httpMethod: method,
    headers,
    body: body.toString('base64'),
    isBase64Encoded: true,
  } as unknown as APIGatewayProxyEvent;
}

const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  const method = req.method ?? 'GET';
  const path = (req.url ?? '/').split('?')[0];

  if (path !== ROUTE) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: `No route for ${path}`, routes: [ROUTE] }));
    return;
  }

  try {
    const body = await readBody(req);
    const headers = req.headers as Record<string, string>;
    const result = (await templateHandler(toEvent(method, headers, body), {} as any, () => {})) as
      | APIGatewayProxyResult
      | void;
    if (!result) {
      res.writeHead(204).end();
      return;
    }
    const payload = result.isBase64Encoded
      ? Buffer.from(result.body, 'base64')
      : result.body;
    res.writeHead(result.statusCode ?? 200, result.headers as Record<string, string>);
    res.end(payload);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: String(err instanceof Error ? err.message : err) }));
  }
});

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`excel-template-api local server on http://localhost:${PORT}  (route: POST ${ROUTE})`);
});
