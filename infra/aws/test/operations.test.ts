// SPDX-License-Identifier: Apache-2.0
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { beforeAll, describe, expect, it } from 'vitest';
import { BINARY_NONCURRENT_VERSION_DAYS, LOG_EVENTS, SmartHospitalInfraStack } from '../src/stack';
import { parseInfraConfig } from '../src/types';
import { baseConfigInput, config } from './fixtures';

type Resource = { Type: string; Properties: Record<string, any> };

function synth(overrides: Record<string, unknown> = {}): Template {
  return Template.fromStack(
    new SmartHospitalInfraStack(new App(), parseInfraConfig({ ...baseConfigInput, ...overrides }))
  );
}

// TODO: validate input
// old implementation, keep for reference
// // SPDX-License-Identifier: Apache-2.0
// import { App } from 'aws-cdk-lib';
// import { Match, Template } from 'aws-cdk-lib/assertions';
// import { beforeAll, describe, expect, it } from 'vitest';
// import { BINARY_NONCURRENT_VERSION_DAYS, LOG_EVENTS, SmartHospitalInfraStack } from '../src/stack';
// import { parseInfraConfig } from '../src/types';
// import { baseConfigInput, config } from './fixtures';
// 
// type Resource = { Type: string; Properties: Record<string, any> };
// 
// function synth(overrides: Record<string, unknown> = {}): Template {
//   return Template.fromStack(
//     new SmartHospitalInfraStack(new App(), parseInfraConfig({ ...baseConfigInput, ...overrides }))
//   );
// }

function logicalIdOf(template: Template, type: string): string {
  const ids = Object.keys(template.findResources(type));
  expect(ids).toHaveLength(1);
  return ids[0];
}

// TODO: validate input
// old implementation, keep for reference
// // SPDX-License-Identifier: Apache-2.0
// import { App } from 'aws-cdk-lib';
// import { Match, Template } from 'aws-cdk-lib/assertions';
// import { beforeAll, describe, expect, it } from 'vitest';
// import { BINARY_NONCURRENT_VERSION_DAYS, LOG_EVENTS, SmartHospitalInfraStack } from '../src/stack';
// import { parseInfraConfig } from '../src/types';
// import { baseConfigInput, config } from './fixtures';
// 
// type Resource = { Type: string; Properties: Record<string, any> };
// 
// function synth(overrides: Record<string, unknown> = {}): Template {
//   return Template.fromStack(
//     new SmartHospitalInfraStack(new App(), parseInfraConfig({ ...baseConfigInput, ...overrides }))
//   );
// }
// 
// function logicalIdOf(template: Template, type: string): string {
//   const ids = Object.keys(template.findResources(type));
//   expect(ids).toHaveLength(1);
//   return ids[0];
// }

describe('operations: alarms, dashboard, budget, scaling, WAF and deploy role', () => {
  let template: Template;
  beforeAll(() => {
    template = Template.fromStack(new SmartHospitalInfraStack(new App(), config));
  });

  it('sends every alarm and its recovery to an email-subscribed SNS topic', () => {
    const topicId = logicalIdOf(template, 'AWS::SNS::Topic');
    template.hasResourceProperties('AWS::SNS::Subscription', {
      Protocol: 'email',
      Endpoint: 'admin@example.com',
      TopicArn: { Ref: topicId },
    });
    // enforceSSL denies unencrypted publishing; the policy must still let this account's alarms publish
    template.hasResourceProperties('AWS::SNS::TopicPolicy', {
      PolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Sid: 'AllowCloudWatchAlarms',
            Effect: 'Allow',
            Action: 'sns:Publish',
            Principal: { Service: 'cloudwatch.amazonaws.com' },
            Condition: Match.objectLike({ StringEquals: { 'aws:SourceAccount': '000000000000' } }),
          }),
        ]),
      }),
    });
    template.hasResourceProperties('AWS::SNS::TopicPolicy', {
      PolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({ Effect: 'Deny', Condition: { Bool: { 'aws:SecureTransport': 'false' } } }),
        ]),
      }),
    });

    const alarms = Object.entries(template.findResources('AWS::CloudWatch::Alarm')) as [string, Resource][];
    const names = alarms.map(([id]) => id.replace(/[0-9A-F]{8}$/, ''));
    expect(names.sort()).toEqual(
      [
        'AiFallbackRateAlarm',
        'Api5xxRateAlarm',
        'ApiCpuAlarm',
        'ApiLatencyP95Alarm',
        'ApiMemoryAlarm',
        'ApiTargetHealthAlarm',
        'DatabaseConnectionsAlarm',
        'DatabaseCpuAlarm',
        'DatabaseStorageAlarm',
        'DependencyUnhealthyAlarm',
        'RateLimitedAlarm',
        'RedisCpuAlarm',
        'RedisMemoryAlarm',
      ].sort()
    );
    for (const [id, alarm] of alarms) {
      expect(alarm.Properties.AlarmActions, id).toEqual([{ Ref: topicId }]);
      expect(alarm.Properties.OKActions, id).toEqual([{ Ref: topicId }]);
      expect(alarm.Properties.ActionsEnabled ?? true, id).toBe(true);
    }
  });

  it('alarms on 5xx rate above 5%, p95 latency above 1 s and missing healthy API tasks', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmDescription: Match.stringLikeRegexp('5xx'),
      Threshold: 5,
      Metrics: Match.arrayWith([Match.objectLike({ Expression: Match.stringLikeRegexp('requests >= 20') })]),
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'TargetResponseTime',
      ExtendedStatistic: 'p95',
      Threshold: 1,
      DatapointsToAlarm: 3,
      EvaluationPeriods: 5,
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'HealthyHostCount',
      ComparisonOperator: 'LessThanThreshold',
      TreatMissingData: 'breaching',
    });
  });

  it('turns structured API log events into metrics', () => {
    const filters = Object.values(template.findResources('AWS::Logs::MetricFilter')) as Resource[];
    const byMetric = Object.fromEntries(
      filters.map((filter) => [filter.Properties.MetricTransformations[0].MetricName, filter.Properties])
    );
    expect(Object.keys(byMetric).sort()).toEqual(
      [
        'AiCalls',
        'AiCostUsd',
        'AiFallbacks',
        'AiInputTokens',
        'AiLatencyMs',
        'AiOutputTokens',
        'DependencyUnhealthy',
        'RateLimitedRequests',
      ].sort()
    );
    expect(byMetric.DependencyUnhealthy.FilterPattern).toBe(`{ $.msg = "${LOG_EVENTS.dependencyUnhealthy}" }`);
    expect(byMetric.RateLimitedRequests.FilterPattern).toBe(
      `{ ($.msg = "${LOG_EVENTS.request}") && ($.status = 429) }`
    );
    expect(byMetric.AiFallbacks.FilterPattern).toBe(`{ ($.msg = "${LOG_EVENTS.aiCall}") && ($.outcome = "fallback") }`);
    expect(byMetric.AiInputTokens.MetricTransformations[0].MetricValue).toBe('$.inputTokens');
    expect(byMetric.AiCostUsd.MetricTransformations[0].MetricValue).toBe('$.costUsd');
    for (const filter of filters) {
      expect(filter.Properties.MetricTransformations[0].MetricNamespace).toBe('SmartHospital/test');
    }
  });

  it('publishes an operations dashboard and saved Logs Insights queries', () => {
    template.resourceCountIs('AWS::CloudWatch::Dashboard', 1);
    template.hasResourceProperties('AWS::CloudWatch::Dashboard', { DashboardName: 'SmartHospitalTest-operations' });
    const queries = Object.values(template.findResources('AWS::Logs::QueryDefinition')) as Resource[];
    expect(queries.map((query) => query.Properties.Name).sort()).toEqual([
      'SmartHospitalTest/ai-calls',
      'SmartHospitalTest/dependency-unhealthy',
      'SmartHospitalTest/rate-limited',
      'SmartHospitalTest/server-errors',
      'SmartHospitalTest/slow-requests',
    ]);
    template.hasOutput('DashboardName', {});
  });

  it('creates a 150 USD monthly budget with 80% actual and 100% forecast notifications', () => {
    template.hasResourceProperties('AWS::Budgets::Budget', {
      Budget: {
        BudgetName: 'SmartHospitalTest-monthly',
        BudgetType: 'COST',
        TimeUnit: 'MONTHLY',
        BudgetLimit: { Amount: 150, Unit: 'USD' },
      },
      NotificationsWithSubscribers: [
        {
          Notification: Match.objectLike({ NotificationType: 'ACTUAL', Threshold: 80, ThresholdType: 'PERCENTAGE' }),
          Subscribers: [{ SubscriptionType: 'EMAIL', Address: 'admin@example.com' }],
        },
        {
          Notification: Match.objectLike({
            NotificationType: 'FORECASTED',
            Threshold: 100,
            ThresholdType: 'PERCENTAGE',
          }),
          Subscribers: [{ SubscriptionType: 'EMAIL', Address: 'admin@example.com' }],
        },
      ],
    });
  });

  it('scales the API between desiredCount and maxTaskCount on 60% CPU', () => {
    template.hasResourceProperties('AWS::ApplicationAutoScaling::ScalableTarget', {
      MinCapacity: 1,
      MaxCapacity: 3,
      ScalableDimension: 'ecs:service:DesiredCount',
    });
    template.hasResourceProperties('AWS::ApplicationAutoScaling::ScalingPolicy', {
      PolicyType: 'TargetTrackingScaling',
      TargetTrackingScalingPolicyConfiguration: Match.objectLike({
        TargetValue: 60,
        PredefinedMetricSpecification: { PredefinedMetricType: 'ECSServiceAverageCPUUtilization' },
      }),
    });
  });

  it('protects the load balancer with managed WAF rules and a per-IP rate limit', () => {
    const aclId = logicalIdOf(template, 'AWS::WAFv2::WebACL');
    const acl = template.findResources('AWS::WAFv2::WebACL')[aclId] as Resource;
    const rules = acl.Properties.Rules as Record<string, any>[];
    expect(acl.Properties.Scope).toBe('REGIONAL');
    expect(rules.map((rule) => rule.Name)).toEqual([
      'RateLimitPerIp',
      'AWSManagedRulesCommonRuleSet',
      'AWSManagedRulesKnownBadInputsRuleSet',
    ]);
    expect(rules[0].Statement.RateBasedStatement).toEqual({
      Limit: 3000,
      AggregateKeyType: 'IP',
      EvaluationWindowSec: 300,
    });
    expect(rules[1].Statement.ManagedRuleGroupStatement.RuleActionOverrides).toEqual([
      { Name: 'SizeRestrictions_BODY', ActionToUse: { Count: {} } },
    ]);
    template.hasResourceProperties('AWS::WAFv2::WebACLAssociation', {
      ResourceArn: { Ref: logicalIdOf(template, 'AWS::ElasticLoadBalancingV2::LoadBalancer') },
      WebACLArn: { 'Fn::GetAtt': [aclId, 'Arn'] },
    });
    template.resourceCountIs('AWS::WAFv2::IPSet', 0);
  });

  it('lets allowlisted CIDRs skip only the rate limit', () => {
    const allowlisted = synth({ wafAllowlistCidrs: ['203.0.113.10/32'], wafRateLimitPer5Min: 500 });
    const ipSetId = logicalIdOf(allowlisted, 'AWS::WAFv2::IPSet');
    allowlisted.hasResourceProperties('AWS::WAFv2::IPSet', {
      Addresses: ['203.0.113.10/32'],
      IPAddressVersion: 'IPV4',
    });
    const acl = Object.values(allowlisted.findResources('AWS::WAFv2::WebACL'))[0] as Resource;
    const [rateRule, ...managed] = acl.Properties.Rules as Record<string, any>[];
    expect(rateRule.Statement.RateBasedStatement.Limit).toBe(500);
    expect(rateRule.Statement.RateBasedStatement.ScopeDownStatement).toEqual({
      NotStatement: { Statement: { IPSetReferenceStatement: { Arn: { 'Fn::GetAtt': [ipSetId, 'Arn'] } } } },
    });
    // Managed rules still apply to allowlisted clients
    expect(managed.every((rule) => !JSON.stringify(rule).includes(ipSetId))).toBe(true);
  });

  it('expires noncurrent Binary versions after 30 days', () => {
    expect(BINARY_NONCURRENT_VERSION_DAYS).toBe(30);
    template.hasResourceProperties('AWS::S3::Bucket', {
      VersioningConfiguration: { Status: 'Enabled' },
      LifecycleConfiguration: {
        Rules: [
          Match.objectLike({
            Status: 'Enabled',
            NoncurrentVersionExpiration: { NoncurrentDays: 30 },
            ExpiredObjectDeleteMarker: true,
            AbortIncompleteMultipartUpload: { DaysAfterInitiation: 7 },
          }),
        ],
      },
    });
  });

  it('injects the AI key from its own secret into the API only, with AI disabled by default', () => {
    const secretId = Object.entries(template.findResources('AWS::SecretsManager::Secret')).find(([id]) =>
      id.startsWith('AiApiKey')
    )?.[0];
    expect(secretId).toBeDefined();
    const containers = Object.values(template.findResources('AWS::ECS::TaskDefinition')).flatMap(
      (resource) => resource.Properties.ContainerDefinitions as Record<string, any>[]
    );
    const api = containers.find((container) => container.Name === 'ApiContainer');
    const bootstrap = containers.find((container) => container.Name === 'BootstrapContainer');
    expect(api?.Secrets).toEqual(
      expect.arrayContaining([{ Name: 'MEDPLUM_AI_API_KEY', ValueFrom: { Ref: secretId } }])
    );
    expect(api?.Environment).toEqual(expect.arrayContaining([{ Name: 'MEDPLUM_AI_ENABLED', Value: 'false' }]));
    expect(JSON.stringify(bootstrap)).not.toContain('MEDPLUM_AI_');
    template.hasOutput('AiApiKeySecretArn', {});

    const enabled = synth({
      aiEnabled: true,
      aiBaseUrl: 'https://llm.example.com/v1',
      aiModel: 'example-model',
    });
    enabled.hasResourceProperties('AWS::ECS::TaskDefinition', {
      ContainerDefinitions: [
        Match.objectLike({
          Name: 'ApiContainer',
          Environment: Match.arrayWith([
            { Name: 'MEDPLUM_AI_ENABLED', Value: 'true' },
            { Name: 'MEDPLUM_AI_BASE_URL', Value: 'https://llm.example.com/v1' },
            { Name: 'MEDPLUM_AI_MODEL', Value: 'example-model' },
          ]),
        }),
      ],
    });
  });

  it('creates no deploy role unless a GitHub repository is configured', () => {
    template.resourceCountIs('AWS::IAM::OIDCProvider', 0);
    expect(
      Object.keys(template.findResources('AWS::IAM::Role')).filter((id) => id.startsWith('GitHubDeployRole'))
    ).toEqual([]);
  });
});

describe('GitHub deploy role', () => {
  const template = synth({ githubRepository: 'example-org/smart-hospital' });

  it('trusts only this repository in the staging environment through GitHub OIDC', () => {
    const providerId = logicalIdOf(template, 'AWS::IAM::OIDCProvider');
    template.hasResourceProperties('AWS::IAM::OIDCProvider', {
      Url: 'https://token.actions.githubusercontent.com',
      ClientIdList: ['sts.amazonaws.com'],
    });
    template.hasResourceProperties('AWS::IAM::Role', {
      MaxSessionDuration: 3600,
      AssumeRolePolicyDocument: {
        Statement: [
          {
            Action: 'sts:AssumeRoleWithWebIdentity',
            Effect: 'Allow',
            Principal: { Federated: { Ref: providerId } },
            Condition: {
              StringEquals: {
                'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
                'token.actions.githubusercontent.com:sub': 'repo:example-org/smart-hospital:environment:staging',
              },
            },
          },
        ],
        Version: '2012-10-17',
      },
    });
    template.hasOutput('GitHubDeployRoleArn', {});
  });

  it('may only assume the CDK bootstrap roles of this account and region', () => {
    const roleId = Object.keys(template.findResources('AWS::IAM::Role')).find((id) =>
      id.startsWith('GitHubDeployRole')
    );
    const policies = Object.values(template.findResources('AWS::IAM::Policy')) as Resource[];
    const attached = policies.filter((policy) =>
      (policy.Properties.Roles as { Ref: string }[]).some((role) => role.Ref === roleId)
    );
    expect(attached).toHaveLength(1);
    expect(attached[0].Properties.PolicyDocument.Statement).toEqual([
      {
        Sid: 'AssumeCdkBootstrapRoles',
        Action: ['sts:AssumeRole', 'sts:TagSession'],
        Effect: 'Allow',
        Resource: {
          'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':iam::000000000000:role/cdk-*-000000000000-us-west-2']],
        },
      },
    ]);
  });

  it('reuses an existing OIDC provider and honours a custom environment name', () => {
    const reused = synth({
      githubRepository: 'example-org/smart-hospital',
      githubOidcProviderArn: 'arn:aws:iam::000000000000:oidc-provider/token.actions.githubusercontent.com',
      githubEnvironment: 'demo',
    });
    reused.resourceCountIs('AWS::IAM::OIDCProvider', 0);
    reused.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: Match.objectLike({
        Statement: [
          Match.objectLike({
            Principal: {
              Federated: 'arn:aws:iam::000000000000:oidc-provider/token.actions.githubusercontent.com',
            },
            Condition: {
              StringEquals: Match.objectLike({
                'token.actions.githubusercontent.com:sub': 'repo:example-org/smart-hospital:environment:demo',
              }),
            },
          }),
        ],
      }),
    });
  });
});

describe('first deployment with zero tasks', () => {
  const template = synth({ desiredCount: 0 });

  it('skips autoscaling and silences the no-healthy-task alarm until tasks are expected', () => {
    template.resourceCountIs('AWS::ApplicationAutoScaling::ScalableTarget', 0);
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'HealthyHostCount',
      ActionsEnabled: false,
    });
  });
});

describe('operations config validation', () => {
  it.each([
    [{ alarmEmail: 'not-an-email' }, /alarmEmail/],
    [{ monthlyBudgetUsd: 0 }, /monthlyBudgetUsd/],
    [{ maxTaskCount: 11 }, /maxTaskCount/],
    [{ desiredCount: 2, maxTaskCount: 1 }, /maxTaskCount/],
    [{ wafAllowlistCidrs: ['0.0.0.0/0'] }, /wafAllowlistCidrs/],
    [{ wafAllowlistCidrs: ['300.1.1.1/32'] }, /wafAllowlistCidrs/],
    [{ wafAllowlistCidrs: '203.0.113.0/24' }, /wafAllowlistCidrs/],
    [{ wafRateLimitPer5Min: 50 }, /wafRateLimitPer5Min/],
    [{ githubRepository: 'no-owner' }, /githubRepository/],
    [{ githubOidcProviderArn: 'arn:aws:iam::000000000000:oidc-provider/example.com' }, /githubOidcProviderArn/],
    [{ githubEnvironment: 'bad env' }, /githubEnvironment/],
    [{ aiEnabled: 'yes' }, /aiEnabled/],
    [{ aiBaseUrl: 'http://llm.example.com/v1' }, /aiBaseUrl/],
    [{ aiEnabled: true }, /requires "aiBaseUrl" and "aiModel"/],
  ])('rejects %j', (override, message) => {
    expect(() => parseInfraConfig({ ...baseConfigInput, ...override })).toThrow(message);
  });

  it('accepts a complete operations configuration', () => {
    expect(() =>
      parseInfraConfig({
        ...baseConfigInput,
        alarmEmail: 'ops@example.com',
        monthlyBudgetUsd: 150,
        maxTaskCount: 3,
        wafAllowlistCidrs: ['203.0.113.0/24'],
        wafRateLimitPer5Min: 3000,
        githubRepository: 'example-org/smart-hospital',
        githubEnvironment: 'staging',
        aiEnabled: true,
        aiBaseUrl: 'https://llm.example.com/v1',
        aiModel: 'example-model',
      })
    ).not.toThrow();
  });
});
