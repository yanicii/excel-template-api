import { CfnOutput, Duration, Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as path from 'path';

import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambdaNodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';

export interface ExcelTemplateApiStackProps extends StackProps {
  stage: string;
}

export class ExcelTemplateApiStack extends Stack {
  public readonly apiUrl: CfnOutput;

  public constructor(scope: Construct, id: string, props: ExcelTemplateApiStackProps) {
    super(scope, id, props);

    const projectRoot = path.resolve(__dirname, '..', '..');

    const templateHandler = new lambdaNodejs.NodejsFunction(this, 'TemplateHandler', {
      entry: path.join(projectRoot, 'src', 'excel-template-api', 'lambda.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_22_X,
      memorySize: 2048,
      timeout: Duration.seconds(20),
      logGroup: new logs.LogGroup(this, 'TemplateHandlerLogs', {
        retention: logs.RetentionDays.THREE_MONTHS,
      }),
      depsLockFilePath: path.join(projectRoot, 'src', 'excel-template-api', 'package-lock.json'),
      bundling: {
        minify: false,
        sourceMap: true,
        target: 'node22',
        tsconfig: path.join(projectRoot, 'tsconfig.json'),
      },
    });

    // REST API (v1) instead of an HTTP API: the endpoint is private via an
    // API Gateway API key (HTTP APIs don't support API keys) and the response
    // is a binary .xlsx, which needs binaryMediaTypes — also REST-API-only.
    const api = new apigateway.RestApi(this, 'RestApi', {
      restApiName: `excel-template-api-${props.stage}`,
      deployOptions: { stageName: props.stage },
      // Both the multipart upload and the .xlsx download are binary. API
      // Gateway base64-encodes these on the way in/out (isBase64Encoded).
      binaryMediaTypes: [
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/octet-stream',
        'multipart/form-data',
      ],
      defaultCorsPreflightOptions: {
        allowOrigins: apigateway.Cors.ALL_ORIGINS,
        allowMethods: ['OPTIONS', 'POST'],
        allowHeaders: ['Content-Type', 'X-Api-Key', 'Authorization'],
        allowCredentials: false,
      },
    });

    api.root
      .addResource('template')
      .addMethod('POST', new apigateway.LambdaIntegration(templateHandler), {
        apiKeyRequired: true,
      });

    // Stage-suffixed key name so dev and prod keys never collide.
    const apiKey = api.addApiKey('ApiKey', { apiKeyName: `excel-template-api-key-${props.stage}` });
    const usagePlan = api.addUsagePlan('UsagePlan', { name: `excel-template-api-${props.stage}` });
    usagePlan.addApiKey(apiKey);
    usagePlan.addApiStage({ stage: api.deploymentStage });

    this.apiUrl = new CfnOutput(this, 'ApiUrl', { value: api.url });
    new CfnOutput(this, 'ApiKeyId', {
      value: apiKey.keyId,
      description: 'Fetch the key value with: aws apigateway get-api-key --api-key <id> --include-value',
    });
  }
}
