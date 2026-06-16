import { APIGatewayProxyHandler } from 'aws-lambda';
import XlsxTemplate from 'xlsx-template';
import { Readable } from 'stream';
const Busboy = require('busboy');

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, X-Api-Key, Authorization',
  'Access-Control-Allow-Methods': 'OPTIONS, POST',
};

const jsonError = (statusCode: number, error: string, details?: string) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  body: JSON.stringify(details ? { error, details } : { error }),
});

const parseMultipart = (event: any): Promise<{ templateBuffer: Buffer | null; templateFilename: string | null; valuesObj: Record<string, any> | null; }> => {
  return new Promise((resolve, reject) => {
    try {
      const headers = event.headers || {};
      const contentType = headers['Content-Type'] || headers['content-type'];
      if (!contentType || !contentType.startsWith('multipart/form-data')) {
        return resolve({ templateBuffer: null, templateFilename: null, valuesObj: null });
      }

      const bb = Busboy({ headers: { 'content-type': contentType } } as any);
      const chunks: Buffer[] = [];
      let templateBuffer: Buffer | null = null;
      let templateFilename: string | null = null;
      let valuesText: string | null = null;

      bb.on('file', (name: string, file: NodeJS.ReadableStream, info: { filename: string; encoding: string; mimeType: string }) => {
        if (name === 'template') {
          templateFilename = info?.filename || null;
          (file as any).on('data', (d: Buffer) => {
            chunks.push(d);
          });
          (file as any).on('end', () => {
            templateBuffer = Buffer.concat(chunks);
          });
        } else {
          file.resume();
        }
      });

      bb.on('field', (name: string, val: string) => {
        if (name === 'values') {
          valuesText = val;
        }
      });

      bb.on('error', (err: any) => reject(err));
      bb.on('finish', () => {
        let valuesObj: Record<string, any> | null = null;
        if (valuesText) {
          try {
            valuesObj = JSON.parse(valuesText);
          } catch (e) {
            return reject(new Error('Invalid JSON in values field'));
          }
        }
        resolve({ templateBuffer, templateFilename, valuesObj });
      });

      const body = event.isBase64Encoded ? Buffer.from(event.body, 'base64') : Buffer.from(event.body);
      const stream = new Readable();
      stream.push(body);
      stream.push(null);
      stream.pipe(bb);
    } catch (e) {
      reject(e);
    }
  });
};

export const handler: APIGatewayProxyHandler = async (event) => {
  const method = event.httpMethod || (event as any).requestContext?.http?.method;
  if (method === 'OPTIONS') {
    return { statusCode: 200, headers: CORS_HEADERS, body: '' };
  }

  try {
    if (!event.body) {
      return jsonError(400, 'Missing body');
    }

    let parsed;
    try {
      parsed = await parseMultipart(event);
    } catch (err: any) {
      // A malformed `values` JSON is a client error, not a server error.
      if (/Invalid JSON/i.test(err?.message || '')) {
        return jsonError(400, 'Invalid JSON in multipart field "values"');
      }
      throw err;
    }
    const { templateBuffer, templateFilename, valuesObj } = parsed;
    if (!templateBuffer) {
      return jsonError(400, 'Missing template file in multipart field "template"');
    }
    if (!valuesObj || typeof valuesObj !== 'object') {
      return jsonError(400, 'Missing or invalid JSON object in multipart field "values"');
    }

    const template = new XlsxTemplate(templateBuffer);
    const sheetNumber = 1;
    template.substitute(sheetNumber, valuesObj);
    const filled = template.generate({ type: 'nodebuffer' }) as Buffer;
    const baseName = (templateFilename || 'template').replace(/\.xlsx$/i, '');
    const outName = `${baseName}-filled.xlsx`;
    const b64 = filled.toString('base64');

    return {
      statusCode: 200,
      isBase64Encoded: true as any,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${outName}"`,
        ...CORS_HEADERS,
      },
      body: b64
    } as any;
  } catch (err: any) {
    return jsonError(500, 'Internal error', err?.message || String(err));
  }
};
