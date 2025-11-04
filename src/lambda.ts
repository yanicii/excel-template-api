import { APIGatewayProxyHandler } from 'aws-lambda';
import { google } from 'googleapis';
import XlsxTemplate from 'xlsx-template';
import { Readable } from 'stream';

const SOURCE_FOLDER_ID = process.env.GDRIVE_SOURCE_FOLDER_ID || '';
const SA_JSON_B64 = process.env.GCP_SERVICE_ACCOUNT_JSON_BASE64 || '';

const auth = async () => {
  if (SA_JSON_B64) {
    const creds = JSON.parse(Buffer.from(SA_JSON_B64, 'base64').toString('utf8'));
    const ga = new google.auth.GoogleAuth({ credentials: creds as any, scopes: ['https://www.googleapis.com/auth/drive'] });
    return await ga.getClient();
  }
  const ga = new google.auth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive'] });
  return await ga.getClient();
};

const findFileByName = async (drive: any, name: string, folderId: string) => {
  const qParts = [
    `name = '${name.replace(/'/g, "\\'")}'`,
    `'${folderId}' in parents`,
    "trashed = false"
  ];
  const res = await drive.files.list({ q: qParts.join(' and '), fields: 'files(id, name)' });
  return res.data.files && res.data.files.length ? res.data.files[0] : null;
};

const downloadFileBuffer = async (drive: any, fileId: string) => {
  const res = await drive.files.get({ fileId, alt: 'media' }, { responseType: 'arraybuffer' });
  return Buffer.from(res.data as ArrayBuffer);
};

// No upload function needed when returning file in response

export const handler: APIGatewayProxyHandler = async (event) => {
  try {
    if (!event.body) {
      return { statusCode: 400, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Missing body' }) };
    }
    const payload = JSON.parse(event.body);
    const templateName: string = payload?.template;
    const dataObj: Record<string, any> = payload?.data;
    if (!templateName || typeof templateName !== 'string') {
      return { statusCode: 400, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'template must be a string' }) };
    }
    if (!dataObj || typeof dataObj !== 'object') {
      return { statusCode: 400, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'data must be an object' }) };
    }
    if (!SOURCE_FOLDER_ID) {
      return { statusCode: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Missing Google Drive source folder configuration' }) };
    }

    const client = await auth();
    const drive = google.drive({ version: 'v3', auth: client });

    const templateFile = await findFileByName(drive, templateName, SOURCE_FOLDER_ID);
    if (!templateFile?.id) {
      return { statusCode: 404, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Template not found' }) };
    }

    const tplBuffer = await downloadFileBuffer(drive, templateFile.id);
    const template = new XlsxTemplate(tplBuffer);
    const sheetNumber = 1;
    console.log(dataObj);
    template.substitute(sheetNumber, dataObj);
    const filled = template.generate({ type: 'nodebuffer' }) as Buffer;
    const outName = `${templateName.replace(/\.xlsx$/i, '')}-filled.xlsx`;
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
