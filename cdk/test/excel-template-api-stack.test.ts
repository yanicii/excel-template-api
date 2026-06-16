import * as cdk from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';

import { ExcelTemplateApiStack } from '../lib/excel-template-api-stack';

function synth(stage = 'dev'): Template {
  const app = new cdk.App();
  const stack = new ExcelTemplateApiStack(app, 'TestStack', {
    stage,
    env: { account: '111111111111', region: 'eu-central-1' },
  });
  return Template.fromStack(stack);
}

describe('ExcelTemplateApiStack', () => {
  test('Given any stage, when synthesizing, then it creates one Lambda and a REST API', () => {
    const template = synth();

    template.resourceCountIs('AWS::Lambda::Function', 1);
    template.resourceCountIs('AWS::ApiGateway::RestApi', 1);
  });

  test('Given the API, then POST /template requires an API key', () => {
    const template = synth();

    const postMethods = template.findResources('AWS::ApiGateway::Method', {
      Properties: { HttpMethod: 'POST', ApiKeyRequired: true },
    });
    expect(Object.keys(postMethods)).toHaveLength(1);
  });

  test('Given the API, then an API key is attached through a usage plan', () => {
    const template = synth();

    template.resourceCountIs('AWS::ApiGateway::ApiKey', 1);
    template.resourceCountIs('AWS::ApiGateway::UsagePlan', 1);
    template.resourceCountIs('AWS::ApiGateway::UsagePlanKey', 1);
  });

  test('Given the API, then binary media types are configured for xlsx and multipart', () => {
    const template = synth();

    template.hasResourceProperties('AWS::ApiGateway::RestApi', {
      BinaryMediaTypes: [
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/octet-stream',
        'multipart/form-data',
      ],
    });
  });

  test('Given a stage, then the API deployment stage is named after it', () => {
    const template = synth('prod');

    template.hasResourceProperties('AWS::ApiGateway::Stage', {
      StageName: 'prod',
    });
  });

  test('Given the function, then its logs are retained for three months', () => {
    const template = synth();

    const groups = template.findResources('AWS::Logs::LogGroup', {
      Properties: { RetentionInDays: 90 },
    });
    expect(Object.keys(groups)).toHaveLength(1);
  });
});
