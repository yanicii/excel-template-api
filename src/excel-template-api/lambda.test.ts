import { readFileSync } from 'fs';
import { join } from 'path';

import type { APIGatewayProxyEvent } from 'aws-lambda';
import XlsxTemplate from 'xlsx-template';

import { handler } from './lambda';

const TEMPLATE = readFileSync(join(__dirname, '..', '..', 'examples', 'Template.xlsx'));
const BOUNDARY = 'testboundary123';

/**
 * Builds a base64-encoded multipart/form-data body the way API Gateway delivers
 * it to the Lambda (isBase64Encoded: true), with an optional `template` file
 * part and an optional `values` JSON field.
 */
function multipartEvent(opts: {
  template?: Buffer;
  filename?: string;
  values?: string;
}): APIGatewayProxyEvent {
  const parts: Buffer[] = [];
  const push = (s: string) => parts.push(Buffer.from(s, 'utf8'));

  if (opts.template) {
    push(`--${BOUNDARY}\r\n`);
    push(
      `Content-Disposition: form-data; name="template"; filename="${opts.filename ?? 'Template.xlsx'}"\r\n`,
    );
    push('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n');
    parts.push(opts.template);
    push('\r\n');
  }
  if (opts.values !== undefined) {
    push(`--${BOUNDARY}\r\n`);
    push('Content-Disposition: form-data; name="values"\r\n\r\n');
    push(opts.values);
    push('\r\n');
  }
  push(`--${BOUNDARY}--\r\n`);

  const body = Buffer.concat(parts);
  return {
    httpMethod: 'POST',
    headers: { 'Content-Type': `multipart/form-data; boundary=${BOUNDARY}` },
    body: body.toString('base64'),
    isBase64Encoded: true,
  } as unknown as APIGatewayProxyEvent;
}

function bodyOf(result: any): any {
  return JSON.parse(result.body);
}

/** Invoke the handler and assert the call resolved (helper for the await typing). */
async function call(event: APIGatewayProxyEvent): Promise<any> {
  return (await (handler as any)(event)) as any;
}

describe('excel-template-api handler', () => {
  it('answers CORS preflight (OPTIONS) with 200 and CORS headers', async () => {
    const res = await call({ httpMethod: 'OPTIONS' } as any);
    expect(res.statusCode).toBe(200);
    expect(res.headers['Access-Control-Allow-Methods']).toContain('POST');
  });

  it('returns 400 when the body is missing', async () => {
    const res = await call({ httpMethod: 'POST' } as any);
    expect(res.statusCode).toBe(400);
    expect(bodyOf(res).error).toBe('Missing body');
  });

  it('returns 400 when the template file part is missing', async () => {
    const res = await call(multipartEvent({ values: '{"grandpa":"Werner"}' }));
    expect(res.statusCode).toBe(400);
    expect(bodyOf(res).error).toMatch(/Missing template file/);
  });

  it('returns 400 when the values field is missing', async () => {
    const res = await call(multipartEvent({ template: TEMPLATE }));
    expect(res.statusCode).toBe(400);
    expect(bodyOf(res).error).toMatch(/Missing or invalid JSON object/);
  });

  it('returns 400 when the values field is not valid JSON', async () => {
    const res = await call(multipartEvent({ template: TEMPLATE, values: '{not json' }));
    expect(res.statusCode).toBe(400);
  });

  it('fills the template and returns a base64 xlsx with the substituted value', async () => {
    const res = await call(
      multipartEvent({ template: TEMPLATE, values: '{"grandpa":"Werner"}' }),
    );

    expect(res.statusCode).toBe(200);
    expect(res.isBase64Encoded).toBe(true);
    expect(res.headers['Content-Type']).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(res.headers['Content-Disposition']).toMatch(/filename="Template-filled\.xlsx"/);

    // The returned workbook must contain the substituted value, and it must be
    // a valid xlsx (xlsx-template can re-open it without throwing).
    const filled = Buffer.from(res.body, 'base64');
    expect(() => new XlsxTemplate(filled)).not.toThrow();
    const sharedStrings = JSON.stringify((new XlsxTemplate(filled) as any).sharedStrings ?? []);
    expect(sharedStrings).toContain('Werner');
  });

  it('derives the output filename from the uploaded filename', async () => {
    const res = await call(
      multipartEvent({ template: TEMPLATE, filename: 'Invoice.xlsx', values: '{"grandpa":"X"}' }),
    );
    expect(res.headers['Content-Disposition']).toMatch(/filename="Invoice-filled\.xlsx"/);
  });
});
