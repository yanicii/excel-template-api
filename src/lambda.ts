import { APIGatewayProxyHandler } from 'aws-lambda';
import XlsxTemplate from 'xlsx-template';
import { Readable } from 'stream';
const Busboy = require('busboy');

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
  try {
    if (!event.body) {
      return { statusCode: 400, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Missing body' }) };
    }
    const { templateBuffer, templateFilename, valuesObj } = await parseMultipart(event);
    if (!templateBuffer) {
      return { statusCode: 400, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Missing template file in multipart field "template"' }) };
    }
    if (!valuesObj || typeof valuesObj !== 'object') {
      return { statusCode: 400, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Missing or invalid JSON object in multipart field "values"' }) };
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
        'Content-Disposition': `attachment; filename="${outName}"`
      },
      body: b64
    } as any;
  } catch (err: any) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Internal error', details: err?.message || String(err) })
    };
  }
};
