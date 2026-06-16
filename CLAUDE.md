# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**excel-template-api** is a stateless Excel templating API deployed as an AWS
Lambda function via AWS CDK (app in `cdk/`). It exposes a single POST endpoint
that accepts an `.xlsx` template (with `${placeholder}` tokens) and a JSON
object of values via `multipart/form-data`, and returns the filled workbook as
a binary download. Filling is done by the [`xlsx-template`](https://www.npmjs.com/package/xlsx-template)
library; multipart parsing by [`busboy`](https://www.npmjs.com/package/busboy).
Local development uses a small dependency-free http server (`src/local/server.ts`,
`npm run dev`) that invokes the handler directly.

## Commands

```bash
# Install all dependencies (two package.json locations + the CDK app)
npm install && cd src/excel-template-api && npm install && cd ../.. && npm run cdk:install

# Run locally (http server on localhost:3000, IS_OFFLINE=true)
npm run dev

# Test the handler logic (jest over src/)
npm test

# CDK (infrastructure lives in cdk/)
npm run cdk:install      # npm ci inside cdk/
npm run cdk:test         # jest assertion tests against the synthesized stack
npm run cdk:synth        # cdk synth -c stage=dev

# Deploy
npm run cdk:deploy:dev   # cdk deploy -c stage=dev
npm run cdk:deploy:prod  # cdk deploy -c stage=prod
```

No build step — esbuild bundles TypeScript at deploy time (CDK `NodejsFunction`
bundling; the function's `node_modules` must be installed first). Two test
suites: `npm test` (handler logic in `src/`) and `npm run cdk:test`
(synthesized stack in `cdk/test/`). No linter configured.

## Architecture

### One Lambda Function

```
POST /template → excel-template-api (busboy + xlsx-template) → filled .xlsx download
```

The endpoint is **private** (requires `X-Api-Key` via API Gateway).

### Source Layout

```
src/
├── excel-template-api/        # the Lambda function
│   ├── lambda.ts              # parse multipart, substitute on sheet 1, return base64 .xlsx
│   ├── lambda.test.ts         # handler tests (multipart fixtures + assertions)
│   └── package.json           # runtime deps (busboy, xlsx-template)
└── local/server.ts            # dev-only http server (npm run dev), invokes the handler
```

The function has its own `package.json` with the runtime deps. The root
`package.json` carries dev/test/deploy tooling (esbuild, typescript, tsx, jest)
and mirrors `busboy`/`xlsx-template` as devDependencies so `npm test` can run
the handler at the repo root.

### Request / response flow

1. API Gateway is a **REST API** (not HTTP API): it needs API keys (HTTP APIs
   don't support them) and `binaryMediaTypes` for the binary upload and
   download (also REST-API-only). Configured binary types: the xlsx sheet type,
   `application/octet-stream`, and `multipart/form-data`.
2. The multipart body arrives `isBase64Encoded: true`; the handler decodes it
   and feeds it to `busboy`, extracting the `template` file part and the
   `values` JSON field.
3. `xlsx-template` substitutes the values into **sheet 1** and generates a
   node buffer, which the handler returns base64-encoded with
   `isBase64Encoded: true` so API Gateway delivers it as binary.

### Key Details

- **Binary in and out**: both the multipart upload and the `.xlsx` response are
  binary. API Gateway base64-encodes them when the content type is in
  `binaryMediaTypes`; the handler reads `event.body` via `Buffer.from(body, 'base64')`
  on the way in and sets `isBase64Encoded: true` on the way out.
- **`Accept` header governs the response decode**: for a REST API, API Gateway
  only decodes the base64 response back into binary when the **request's `Accept`
  header matches** one of `binaryMediaTypes`. Callers must send e.g.
  `Accept: application/octet-stream`; otherwise they receive the base64 text. This
  was verified against the deployed dev stack.
- **Sheet 1 only**: substitution targets sheet index 1 (`xlsx-template` is
  1-based). Multi-sheet templating would need to loop over sheets.
- **CORS / OPTIONS**: the handler short-circuits `OPTIONS` to `200`; the CDK
  stack also adds `defaultCorsPreflightOptions`.
- **Error handling**: `400` for missing body / missing `template` part /
  missing-or-invalid `values` JSON; `500` (with `details`) if substitution or
  generation throws. Success is `200` with the workbook body.
- **API key**: the CDK stack creates the key `excel-template-api-key-<stage>`;
  fetch its value with `aws apigateway get-api-key --api-key <id> --include-value`
  (the id is a deploy output).
- **CI/CD**: Two workflows. `main.yml` = continuous checks (typecheck + tests
  for root and cdk), on push to `main` + pull_request + manual dispatch; no
  deploy. `deploy.yml` = manual `workflow_dispatch` only, with boolean inputs
  `deploy_dev` / `deploy_prod`; it re-runs `check`, then `deploy-dev`/`deploy-prod`
  `need: check` and gate on `if: inputs.deploy_xxx`. Local deploys:
  `npm run cdk:deploy:dev` / `:prod`.
- **Migrated from Serverless Framework**: this project previously used
  `serverless.yml` + `serverless-esbuild` + `serverless-offline`. It now uses
  AWS CDK (`cdk/`) for infrastructure and a plain Node http server for local dev.
