# excel-template-api

Fill an `.xlsx` template with data and download the result. A stateless Excel
templating API running on AWS Lambda: `POST` a template workbook and a JSON
object of values, get the filled `.xlsx` back as the response body.

- **No code per template.** Placeholders live in the workbook (`${name}`); the request just supplies the values.
- **Stateless HTTP.** One request → one filled workbook → binary download. Nothing is stored.
- **Powered by [`xlsx-template`](https://www.npmjs.com/package/xlsx-template).** Supports scalar substitution, arrays, and table expansion as documented there.

## Quick start

The endpoint is private and requires an `X-Api-Key` header.

```bash
curl -X POST "https://<api-id>.execute-api.eu-central-1.amazonaws.com/dev/template" \
  -H "X-Api-Key: $EXCEL_TEMPLATE_API_KEY" \
  -H "Accept: application/octet-stream" \
  -F "template=@./examples/Template.xlsx;type=application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" \
  -F 'values={"grandpa":"Werner"}' \
  -o filled.xlsx
```

> **Send an `Accept` header that matches a binary media type** (e.g.
> `application/octet-stream` or the xlsx sheet type). API Gateway only base64-decodes
> the response into a real binary `.xlsx` when the request's `Accept` matches one of
> the API's `binaryMediaTypes`; without it you'll get the base64 text instead.

The base URL is printed as the `ApiUrl` output of `cdk deploy` (locally,
`npm run dev` serves at `http://localhost:3000`). The API key is created by API
Gateway under the name `excel-template-api-key-<stage>`; the deploy output
prints its id, and the value is fetched with
`aws apigateway get-api-key --api-key <id> --include-value`.

## The endpoint

`POST /template` — `multipart/form-data`, **private** (`X-Api-Key`), CORS
preflight (`OPTIONS`) returns `200`. Runs in `eu-central-1`, `nodejs22.x`,
2048 MB, 20 s timeout.

### Request

A `multipart/form-data` body with two parts:

| Part | Type | Description |
|---|---|---|
| `template` | file (`.xlsx`) | The template workbook. Placeholders are written as `${name}` in cells. |
| `values` | text (JSON) | A JSON object whose keys match the placeholders. |

Substitution is applied to **sheet 1**. The placeholder/array/table syntax is
exactly that of [`xlsx-template`](https://www.npmjs.com/package/xlsx-template):
`${scalar}`, arrays expand down columns, and `table:obj.field` expands rows.

### Response

On success: HTTP `200` with the filled workbook as the body.

- `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`
- `Content-Disposition: attachment; filename="<original>-filled.xlsx"`
- The body is base64-encoded by API Gateway (binary media type) and decoded by the client automatically (e.g. `curl -o`).

On a bad request: HTTP `400` with `{ "error": "..." }`.

| Status | When |
|---|---|
| `200` | Template filled and returned |
| `400` | Missing body, missing `template` file part, or missing/invalid `values` JSON |
| `500` | Substitution or workbook generation failed (`{ error, details }`) |

The full contract is also described as an OpenAPI 3.0 spec in
[`openapi.yaml`](./openapi.yaml) — paste it into
[editor.swagger.io](https://editor.swagger.io) or feed it to a client generator.

## Building a template

Put `${placeholder}` tokens in any cell of sheet 1 of an `.xlsx` file. The
example in [`examples/Template.xlsx`](./examples/Template.xlsx) contains a single
`${grandpa}` placeholder; posting `{"grandpa":"Werner"}` replaces it with
`Werner`. See [`examples/values.json`](./examples/values.json) for the values
shape and the [`xlsx-template` docs](https://www.npmjs.com/package/xlsx-template)
for arrays and table expansion.

## Calling it from another project

1. Get the deployed base URL (`ApiUrl` deploy output) and the API key
   `excel-template-api-key-<stage>` (AWS console → API Gateway → API Keys, or
   `aws apigateway get-api-key --api-key <id> --include-value`).
2. `POST` a `multipart/form-data` body with a `template` file and a `values`
   JSON field, including the `X-Api-Key` header.
3. The response body **is** the filled `.xlsx` — write it straight to a file.

Minimal client (TypeScript/`fetch`, Node 20+):

```ts
import { readFileSync } from 'fs';

async function fillTemplate(templatePath: string, values: Record<string, unknown>) {
  const form = new FormData();
  form.set(
    'template',
    new Blob([readFileSync(templatePath)], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    'template.xlsx',
  );
  form.set('values', JSON.stringify(values));

  const res = await fetch(`${BASE_URL}/template`, {
    method: 'POST',
    headers: { 'X-Api-Key': API_KEY, Accept: 'application/octet-stream' },
    body: form,
  });
  if (!res.ok) throw new Error(`template fill failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer()); // the filled .xlsx
}
```

## Development

```bash
# Install dependencies (two separate package.json locations + the CDK app)
npm install && cd src/excel-template-api && npm install && cd ../.. && npm run cdk:install

# Run locally — http server invoking the handler directly on http://localhost:3000
npm run dev              # sets IS_OFFLINE=true and serves POST /template

# Test the template-filling logic (jest over src/)
npm test

# Infrastructure (AWS CDK app in cdk/)
npm run cdk:test         # CDK stack assertion tests (jest)
npm run cdk:synth        # synthesize CloudFormation for stage dev

# Deploy
npm run cdk:deploy:dev   # cdk deploy -c stage=dev
npm run cdk:deploy:prod  # cdk deploy -c stage=prod
```

No build step (esbuild bundles TypeScript at deploy time via CDK's
`NodejsFunction`). Two test suites: `npm test` covers the handler logic in
`src/`; `npm run cdk:test` covers the synthesized infrastructure. The local
server (`src/local/server.ts`) does **not** enforce the `X-Api-Key` check that
API Gateway applies in AWS — it is for logic development only. No linter is
configured.

**CI/CD:** Two GitHub Actions workflows.

- **`main.yml`** — continuous checks (typecheck + tests for both `src/` and `cdk/`). Runs automatically on every push to `main` and on pull requests.
- **`deploy.yml`** — manual deploy, from **Actions → "deploy" → "Run workflow"**. The form has two checkboxes, **Deploy to dev** and **Deploy to prod**. It re-runs the `check` job, then `deploy-dev` / `deploy-prod` run only if their box is ticked **and** `check` passed. Nothing deploys on a plain `git push`.

You can also deploy locally with `npm run cdk:deploy:dev` / `:prod`.

## Project layout

```
src/
├── excel-template-api/        # POST /template — the Lambda function
│   ├── lambda.ts              # parses multipart, substitutes, returns the .xlsx
│   ├── lambda.test.ts         # handler tests (jest)
│   └── package.json           # runtime deps (busboy, xlsx-template)
└── local/server.ts            # dev-only http server (npm run dev), invokes the handler

cdk/                           # AWS CDK app (REST API + Lambda + API key + usage plan)
├── bin/app.ts
├── lib/excel-template-api-stack.ts
└── test/excel-template-api-stack.test.ts

examples/
├── Template.xlsx              # example template with a ${grandpa} placeholder
└── values.json               # matching values payload
```

See [`CLAUDE.md`](./CLAUDE.md) for architecture details aimed at code assistants.

## License

[MIT](./LICENSE).
