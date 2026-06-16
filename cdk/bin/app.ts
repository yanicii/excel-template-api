import * as cdk from 'aws-cdk-lib';

import { ExcelTemplateApiStack } from '../lib/excel-template-api-stack';

const app = new cdk.App();

const stage = app.node.tryGetContext('stage') ?? 'dev';

new ExcelTemplateApiStack(app, `ExcelTemplateApi-${stage}`, {
  stage,
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? 'eu-central-1',
  },
});
