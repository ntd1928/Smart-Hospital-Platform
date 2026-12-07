// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-FileCopyrightText: Copyright 2026 Smart Hospital Platform contributors
// SPDX-License-Identifier: Apache-2.0
// Adapted from Medplum's AWS CDK infrastructure patterns; see docs/architecture/UPSTREAM.md.

import {
  Aws,
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  Tags,
  aws_budgets as budgets,
  aws_certificatemanager as acm,
  aws_cloudwatch as cloudwatch,
  aws_cloudwatch_actions as cloudwatchActions,
  aws_ec2 as ec2,
  aws_ecr_assets as ecrAssets,
  aws_ecs as ecs,
  aws_elasticache as elasticache,
  aws_elasticloadbalancingv2 as elbv2,
  aws_iam as iam,
  aws_logs as logs,
  aws_rds as rds,
  aws_route53 as route53,
  aws_route53_targets as route53Targets,
  aws_s3 as s3,
  aws_secretsmanager as secretsmanager,
  aws_sns as sns,
  aws_sns_subscriptions as snsSubscriptions,
  aws_wafv2 as wafv2,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SmartHospitalInfraConfig } from './types';
import {
  DEFAULT_DATABASE_MAX_CONNECTIONS,
  DEFAULT_GITHUB_ENVIRONMENT,
  DEFAULT_MAX_TASK_COUNT,
  DEFAULT_MONTHLY_BUDGET_USD,
  DEFAULT_WAF_RATE_LIMIT_PER_5_MIN,
} from './types';

const sourceDir = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(sourceDir, '../../..');
/** Public Amazon RDS root CA bundle baked into the server and seed images (docker/certs). */
export const RDS_CA_BUNDLE_PATH = '/app/docker/certs/rds-global-bundle.pem';
/** First boot runs migrations and loads FHIR definitions; keep health checks from killing it early. */
export const API_CONTAINER_START_PERIOD_SECONDS = 300;
export const API_HEALTH_CHECK_GRACE_SECONDS = 600;
/** Noncurrent Binary object versions are kept this long for recovery, then expire. */
export const BINARY_NONCURRENT_VERSION_DAYS = 30;
/** Target average CPU for API autoscaling. */
export const API_SCALING_CPU_PERCENT = 60;

/**
 * Structured log events the API must emit (JSON lines, `msg` field) for the metric filters below.
 * - `request`: method, path (no query string), status, durationMs, requestId
 * - `dependency unhealthy`: dependency
 * - `ai.call`: skill, model, outcome (ok | fallback | blocked | denied), latencyMs, inputTokens, outputTokens, costUsd
 */
export const LOG_EVENTS = {
  request: 'request',
  dependencyUnhealthy: 'dependency unhealthy',
  aiCall: 'ai.call',
} as const;

export class SmartHospitalInfraStack extends Stack {
  constructor(scope: Construct, config: SmartHospitalInfraConfig) {
    super(scope, config.stackName, {
      env: { account: config.account, region: config.region },
      description: `Smart Hospital ${config.environment} foundation, adapted from Medplum AWS CDK patterns`,
    });

    const appDomainName = `${config.appSubdomain}.${config.hostedZoneName}`;
    const apiDomainName = `${config.apiSubdomain}.${config.hostedZoneName}`;
    const appBaseUrl = `https://${appDomainName}/`;
    const apiBaseUrl = `https://${apiDomainName}/`;

    Tags.of(this).add('project', 'smart-hospital-platform');
    Tags.of(this).add('environment', config.environment);

    const vpcFlowLogs = new logs.LogGroup(this, 'VpcFlowLogs', {
      logGroupName: `/smart-hospital/${config.environment}/vpc-flow-logs`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const vpc = new ec2.Vpc(this, 'Vpc', {
      ipAddresses: ec2.IpAddresses.cidr('10.40.0.0/16'),
      availabilityZones: config.availabilityZones,
      natGateways: 1,
      gatewayEndpoints: { S3: { service: ec2.GatewayVpcEndpointAwsService.S3 } },
      subnetConfiguration: [
        { name: 'Public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: 'Application', subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, cidrMask: 24 },
        { name: 'Data', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
    });
    vpc.addFlowLog('FlowLogs', {
      destination: ec2.FlowLogDestination.toCloudWatchLogs(vpcFlowLogs),
      trafficType: ec2.FlowLogTrafficType.ALL,
    });

    const cluster = new ecs.Cluster(this, 'Cluster', { vpc, clusterName: `${config.stackName}-cluster` });
    const databaseSecurityGroup = new ec2.SecurityGroup(this, 'DatabaseSecurityGroup', {
      vpc,
      description: 'PostgreSQL access from the Smart Hospital API tasks only',
      allowAllOutbound: false,
    });
    const cacheSecurityGroup = new ec2.SecurityGroup(this, 'CacheSecurityGroup', {
      vpc,
      description: 'Redis access from the Smart Hospital API tasks only',
      allowAllOutbound: false,
    });

    const database = new rds.DatabaseInstance(this, 'Database', {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_16_9 }),
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.SMALL),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [databaseSecurityGroup],
      databaseName: 'smart_hospital',
      credentials: rds.Credentials.fromGeneratedSecret('medplum'),
      allocatedStorage: 20,
      maxAllocatedStorage: 100,
      storageEncrypted: true,
      publiclyAccessible: false,
      multiAz: false,
      backupRetention: Duration.days(7),
      deleteAutomatedBackups: false,
      deletionProtection: true,
      copyTagsToSnapshot: true,
      cloudwatchLogsExports: ['postgresql'],
      autoMinorVersionUpgrade: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const databaseSecret = database.secret;
    if (!databaseSecret) {
      throw new Error('CDK did not create a database credentials secret');
    }
    databaseSecret.applyRemovalPolicy(RemovalPolicy.RETAIN);

    const adminSecret = new secretsmanager.Secret(this, 'BootstrapAdminSecret', {
      description: `Generated bootstrap super-admin password for ${config.environment}`,
      generateSecretString: {
        secretStringTemplate: '{}',
        generateStringKey: 'password',
        passwordLength: 40,
        excludePunctuation: true,
      },
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const cacheSubnetGroup = new elasticache.CfnSubnetGroup(this, 'CacheSubnetGroup', {
      description: 'Private isolated subnets for Smart Hospital Redis',
      subnetIds: vpc.isolatedSubnets.map((subnet) => subnet.subnetId),
    });
    const cacheSecret = new secretsmanager.Secret(this, 'CacheSecret', {
      description: 'Generated Redis AUTH token for Smart Hospital staging',
      generateSecretString: {
        secretStringTemplate: '{}',
        generateStringKey: 'password',
        passwordLength: 40,
        excludePunctuation: true,
      },
      removalPolicy: RemovalPolicy.RETAIN,
    });
    const cache = new elasticache.CfnReplicationGroup(this, 'Cache', {
      replicationGroupDescription: `Smart Hospital ${config.environment} Redis cache`,
      cacheNodeType: 'cache.t4g.micro',
      engine: 'redis',
      engineVersion: '7.1',
      numCacheClusters: 1,
      port: 6379,
      cacheSubnetGroupName: cacheSubnetGroup.ref,
      securityGroupIds: [cacheSecurityGroup.securityGroupId],
      authToken: cacheSecret.secretValueFromJson('password').toString(),
      atRestEncryptionEnabled: true,
      transitEncryptionEnabled: true,
      snapshotRetentionLimit: 1,
      snapshotWindow: '03:00-04:00',
      preferredMaintenanceWindow: 'sun:04:00-sun:05:00',
    });
    cache.applyRemovalPolicy(RemovalPolicy.RETAIN);

    const storageBucket = new s3.Bucket(this, 'BinaryStorageBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      cors: [
        {
          allowedOrigins: [`https://${appDomainName}`],
          allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.HEAD, s3.HttpMethods.PUT],
          allowedHeaders: ['*'],
          exposedHeaders: ['ETag'],
          maxAge: Duration.hours(1).toSeconds(),
        },
      ],
      lifecycleRules: [
        {
          id: 'ExpireNoncurrentVersions',
          noncurrentVersionExpiration: Duration.days(BINARY_NONCURRENT_VERSION_DAYS),
          expiredObjectDeleteMarker: true,
          abortIncompleteMultipartUploadAfter: Duration.days(7),
        },
      ],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const albSecurityGroup = new ec2.SecurityGroup(this, 'LoadBalancerSecurityGroup', {
      vpc,
      description: 'Public HTTPS entry point for the web app and FHIR API',
    });
    albSecurityGroup.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(80), 'Redirect HTTP to HTTPS');
    albSecurityGroup.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(443), 'HTTPS');

    const webSecurityGroup = new ec2.SecurityGroup(this, 'WebSecurityGroup', {
      vpc,
      description: 'Web container traffic from the load balancer only',
    });
    const apiSecurityGroup = new ec2.SecurityGroup(this, 'ApiSecurityGroup', {
      vpc,
      description: 'API container traffic from the load balancer only',
    });
    webSecurityGroup.addIngressRule(albSecurityGroup, ec2.Port.tcp(8080));
    apiSecurityGroup.addIngressRule(albSecurityGroup, ec2.Port.tcp(8103));
    databaseSecurityGroup.addIngressRule(apiSecurityGroup, ec2.Port.tcp(5432));
    cacheSecurityGroup.addIngressRule(apiSecurityGroup, ec2.Port.tcp(6379));
    const bootstrapSecurityGroup = new ec2.SecurityGroup(this, 'BootstrapSecurityGroup', {
      vpc,
      description: 'One-off bootstrap task: outbound only, reaches PostgreSQL and Redis',
    });
    databaseSecurityGroup.addIngressRule(bootstrapSecurityGroup, ec2.Port.tcp(5432));
    cacheSecurityGroup.addIngressRule(bootstrapSecurityGroup, ec2.Port.tcp(6379));

    const certificate = acm.Certificate.fromCertificateArn(this, 'Certificate', config.certificateArn);
    const loadBalancer = new elbv2.ApplicationLoadBalancer(this, 'LoadBalancer', {
      vpc,
      internetFacing: true,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroup: albSecurityGroup,
      dropInvalidHeaderFields: true,
    });

    const webTargetGroup = new elbv2.ApplicationTargetGroup(this, 'WebTargetGroup', {
      vpc,
      targetType: elbv2.TargetType.IP,
      protocol: elbv2.ApplicationProtocol.HTTP,
      port: 8080,
      healthCheck: { path: '/healthcheck', healthyHttpCodes: '200' },
    });
    const apiTargetGroup = new elbv2.ApplicationTargetGroup(this, 'ApiTargetGroup', {
      vpc,
      targetType: elbv2.TargetType.IP,
      protocol: elbv2.ApplicationProtocol.HTTP,
      port: 8103,
      healthCheck: { path: '/healthcheck', healthyHttpCodes: '200' },
    });

    loadBalancer.addListener('HttpListener', {
      port: 80,
      defaultAction: elbv2.ListenerAction.redirect({ protocol: 'HTTPS', port: '443', permanent: true }),
    });
    const httpsListener = loadBalancer.addListener('HttpsListener', {
      port: 443,
      certificates: [certificate],
      sslPolicy: elbv2.SslPolicy.RECOMMENDED_TLS,
      defaultTargetGroups: [webTargetGroup],
    });
    httpsListener.addTargetGroups('ApiHostRule', {
      priority: 10,
      conditions: [elbv2.ListenerCondition.hostHeaders([apiDomainName])],
      targetGroups: [apiTargetGroup],
    });

    const apiLogGroup = new logs.LogGroup(this, 'ApiLogGroup', {
      logGroupName: `/smart-hospital/${config.environment}/api`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    const webLogGroup = new logs.LogGroup(this, 'WebLogGroup', {
      logGroupName: `/smart-hospital/${config.environment}/web`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const bootstrapLogGroup = new logs.LogGroup(this, 'BootstrapLogGroup', {
      logGroupName: `/smart-hospital/${config.environment}/bootstrap`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const demoPasswordSecret = new secretsmanager.Secret(this, 'DemoPassword', {
      description: `Generated password for the ${config.environment} demo accounts created by the bootstrap task`,
      generateSecretString: {
        secretStringTemplate: '{}',
        generateStringKey: 'password',
        passwordLength: 24,
        excludeCharacters: '"\'\\`$',
        requireEachIncludedType: true,
      },
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // The generated value is only a placeholder; the deployer stores the provider key with put-secret-value.
    // CloudFormation does not regenerate it on later deployments while these properties stay unchanged.
    const aiApiKeySecret = new secretsmanager.Secret(this, 'AiApiKey', {
      description: `AI provider API key for ${config.environment}; replace the placeholder with put-secret-value`,
      generateSecretString: { passwordLength: 32, excludePunctuation: true },
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // Shared by the API service and the one-off bootstrap task so both reach the same database and cache.
    // Whichever starts first on an empty database creates the super-admin, so both must carry its generated credentials.
    const backendEnvironment: Record<string, string> = {
      MEDPLUM_BASE_URL: apiBaseUrl,
      MEDPLUM_APP_BASE_URL: appBaseUrl,
      MEDPLUM_STORAGE_BASE_URL: `https://${storageBucket.bucketRegionalDomainName}/binary/`,
      MEDPLUM_BINARY_STORAGE: `s3:${storageBucket.bucketName}`,
      MEDPLUM_DATABASE_HOST: database.dbInstanceEndpointAddress,
      MEDPLUM_DATABASE_PORT: database.dbInstanceEndpointPort,
      MEDPLUM_DATABASE_DBNAME: 'smart_hospital',
      MEDPLUM_DATABASE_USERNAME: 'medplum',
      MEDPLUM_DATABASE_SSL_REQUIRE: 'true',
      MEDPLUM_DATABASE_MAX_CONNECTIONS: String(config.databaseMaxConnections ?? DEFAULT_DATABASE_MAX_CONNECTIONS),
      MEDPLUM_REDIS_HOST: cache.attrPrimaryEndPointAddress,
      MEDPLUM_REDIS_PORT: '6379',
      MEDPLUM_REDIS_TLS: '{}',
      MEDPLUM_AWS_REGION: config.region,
      MEDPLUM_EMAIL_PROVIDER: 'none',
      MEDPLUM_SUPPORT_EMAIL: config.supportEmail ?? `Smart Hospital <no-reply@${config.hostedZoneName}>`,
      NODE_EXTRA_CA_CERTS: RDS_CA_BUNDLE_PATH,
      MEDPLUM_DEFAULT_SUPER_ADMIN_EMAIL: config.adminEmail,
    };
    const backendSecrets: Record<string, ecs.Secret> = {
      MEDPLUM_DATABASE_PASSWORD: ecs.Secret.fromSecretsManager(databaseSecret, 'password'),
      MEDPLUM_REDIS_PASSWORD: ecs.Secret.fromSecretsManager(cacheSecret, 'password'),
      MEDPLUM_DEFAULT_SUPER_ADMIN_PASSWORD: ecs.Secret.fromSecretsManager(adminSecret, 'password'),
    };

    const apiTask = new ecs.FargateTaskDefinition(this, 'ApiTask', { cpu: 512, memoryLimitMiB: 1024 });
    storageBucket.grantReadWrite(apiTask.taskRole, 'binary/*');
    storageBucket.grantDelete(apiTask.taskRole, 'binary/*');
    const apiContainer = apiTask.addContainer('ApiContainer', {
      image: ecs.ContainerImage.fromDockerImageAsset(
        new ecrAssets.DockerImageAsset(this, 'ApiImage', {
          directory: projectRoot,
          file: 'Dockerfile',
          target: 'server',
          platform: ecrAssets.Platform.LINUX_AMD64,
        })
      ),
      logging: ecs.LogDrivers.awsLogs({ logGroup: apiLogGroup, streamPrefix: 'api' }),
      environment: {
        ...backendEnvironment,
        MEDPLUM_PORT: '8103',
        MEDPLUM_AI_ENABLED: String(config.aiEnabled ?? false),
        ...(config.aiBaseUrl ? { MEDPLUM_AI_BASE_URL: config.aiBaseUrl } : {}),
        ...(config.aiModel ? { MEDPLUM_AI_MODEL: config.aiModel } : {}),
      },
      secrets: { ...backendSecrets, MEDPLUM_AI_API_KEY: ecs.Secret.fromSecretsManager(aiApiKeySecret) },
      essential: true,
      healthCheck: {
        command: [
          'CMD-SHELL',
          `node -e "fetch('http://127.0.0.1:8103/healthcheck').then(r=>r.ok?process.exit(0):process.exit(1)).catch(()=>process.exit(1))"`,
        ],
        interval: Duration.seconds(30),
        timeout: Duration.seconds(5),
        retries: 3,
        startPeriod: Duration.seconds(API_CONTAINER_START_PERIOD_SECONDS),
      },
    });
    apiContainer.addPortMappings({ containerPort: 8103, protocol: ecs.Protocol.TCP });

    // One-off task (not a service): runs migrations, FHIR definitions and the staging demo seed.
    const bootstrapTask = new ecs.FargateTaskDefinition(this, 'BootstrapTask', { cpu: 512, memoryLimitMiB: 1024 });
    bootstrapTask.addContainer('BootstrapContainer', {
      image: ecs.ContainerImage.fromDockerImageAsset(
        new ecrAssets.DockerImageAsset(this, 'SeedImage', {
          directory: projectRoot,
          file: 'Dockerfile',
          target: 'seed',
          platform: ecrAssets.Platform.LINUX_AMD64,
        })
      ),
      logging: ecs.LogDrivers.awsLogs({ logGroup: bootstrapLogGroup, streamPrefix: 'bootstrap' }),
      environment: { ...backendEnvironment, SEED_TARGET: 'staging' },
      secrets: {
        ...backendSecrets,
        DEMO_PASSWORD: ecs.Secret.fromSecretsManager(demoPasswordSecret, 'password'),
      },
      essential: true,
    });

    const webTask = new ecs.FargateTaskDefinition(this, 'WebTask', { cpu: 256, memoryLimitMiB: 512 });
    const webContainer = webTask.addContainer('WebContainer', {
      image: ecs.ContainerImage.fromDockerImageAsset(
        new ecrAssets.DockerImageAsset(this, 'WebImage', {
          directory: projectRoot,
          file: 'Dockerfile',
          target: 'web',
          buildArgs: { VITE_MEDPLUM_BASE_URL: apiBaseUrl },
          platform: ecrAssets.Platform.LINUX_AMD64,
        })
      ),
      logging: ecs.LogDrivers.awsLogs({ logGroup: webLogGroup, streamPrefix: 'web' }),
      essential: true,
      healthCheck: {
        command: ['CMD-SHELL', 'wget -q -O /dev/null http://127.0.0.1:8080/healthcheck'],
        interval: Duration.seconds(30),
        timeout: Duration.seconds(5),
        retries: 3,
        startPeriod: Duration.seconds(30),
      },
    });
    webContainer.addPortMappings({ containerPort: 8080, protocol: ecs.Protocol.TCP });

    const apiService = new ecs.FargateService(this, 'ApiService', {
      cluster,
      taskDefinition: apiTask,
      desiredCount: config.desiredCount,
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      assignPublicIp: false,
      securityGroups: [apiSecurityGroup],
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      healthCheckGracePeriod: Duration.seconds(API_HEALTH_CHECK_GRACE_SECONDS),
      circuitBreaker: { rollback: true },
    });
    const webService = new ecs.FargateService(this, 'WebService', {
      cluster,
      taskDefinition: webTask,
      desiredCount: config.desiredCount,
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      assignPublicIp: false,
      securityGroups: [webSecurityGroup],
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      healthCheckGracePeriod: Duration.seconds(60),
      circuitBreaker: { rollback: true },
    });
    apiTargetGroup.addTarget(apiService);
    webTargetGroup.addTarget(webService);

    const zone = route53.HostedZone.fromHostedZoneAttributes(this, 'HostedZone', {
      hostedZoneId: config.hostedZoneId,
      zoneName: config.hostedZoneName,
    });
    for (const subdomain of [config.appSubdomain, config.apiSubdomain]) {
      new route53.ARecord(this, `${subdomain}Alias`, {
        zone,
        recordName: subdomain,
        target: route53.RecordTarget.fromAlias(new route53Targets.LoadBalancerTarget(loadBalancer)),
      });
    }

    // Scale the API on CPU. With zero desired tasks (first deployment) there is nothing to scale yet.
    if (config.desiredCount > 0) {
      apiService
        .autoScaleTaskCount({
          minCapacity: config.desiredCount,
          maxCapacity: config.maxTaskCount ?? DEFAULT_MAX_TASK_COUNT,
        })
        .scaleOnCpuUtilization('ApiCpuScaling', {
          targetUtilizationPercent: API_SCALING_CPU_PERCENT,
          scaleOutCooldown: Duration.minutes(1),
          scaleInCooldown: Duration.minutes(5),
        });
    }

    const webAcl = this.createWebAcl(config);
    new wafv2.CfnWebACLAssociation(this, 'WebAclAssociation', {
      resourceArn: loadBalancer.loadBalancerArn,
      webAclArn: webAcl.attrArn,
    });

    // Alarms and budget notifications go to one email subscription; it must be confirmed once after deployment.
    const alarmEmail = config.alarmEmail ?? config.adminEmail;
    const alarmTopic = new sns.Topic(this, 'AlarmTopic', {
      displayName: `Smart Hospital ${config.environment} alarms`,
      enforceSSL: true,
    });
    alarmTopic.addSubscription(new snsSubscriptions.EmailSubscription(alarmEmail));
    // enforceSSL adds a topic policy, which replaces the default one; allow this account's alarms to publish
    alarmTopic.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'AllowCloudWatchAlarms',
        principals: [new iam.ServicePrincipal('cloudwatch.amazonaws.com')],
        actions: ['sns:Publish'],
        resources: [alarmTopic.topicArn],
        conditions: {
          StringEquals: { 'aws:SourceAccount': config.account },
          ArnLike: { 'aws:SourceArn': `arn:${Aws.PARTITION}:cloudwatch:${config.region}:${config.account}:alarm:*` },
        },
      })
    );
    const alarmAction = new cloudwatchActions.SnsAction(alarmTopic);
    const alarms: cloudwatch.Alarm[] = [];
    const addAlarm = (id: string, props: cloudwatch.AlarmProps): cloudwatch.Alarm => {
      const alarm = new cloudwatch.Alarm(this, id, {
        alarmName: `${config.stackName}-${id}`,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        ...props,
      });
      alarm.addAlarmAction(alarmAction);
      alarm.addOkAction(alarmAction);
      alarms.push(alarm);
      return alarm;
    };

    const metricNamespace = `SmartHospital/${config.environment}`;
    const logMetric = (
      id: string,
      filterPattern: logs.IFilterPattern,
      metricName: string,
      metricValue = '1',
      unit = cloudwatch.Unit.COUNT
    ): cloudwatch.Metric => {
      new logs.MetricFilter(this, id, {
        logGroup: apiLogGroup,
        filterPattern,
        metricNamespace,
        metricName,
        metricValue,
        unit,
      });
      return new cloudwatch.Metric({
        namespace: metricNamespace,
        metricName,
        statistic: 'Sum',
        period: Duration.minutes(5),
      });
    };
    const isEvent = (event: string): logs.JsonPattern => logs.FilterPattern.stringValue('$.msg', '=', event);
    const aiCall = isEvent(LOG_EVENTS.aiCall);
    const dependencyUnhealthy = logMetric(
      'DependencyUnhealthyFilter',
      isEvent(LOG_EVENTS.dependencyUnhealthy),
      'DependencyUnhealthy'
    );
    const rateLimited = logMetric(
      'RateLimitedFilter',
      logs.FilterPattern.all(isEvent(LOG_EVENTS.request), logs.FilterPattern.numberValue('$.status', '=', 429)),
      'RateLimitedRequests'
    );
    const aiCalls = logMetric('AiCallsFilter', aiCall, 'AiCalls');
    const aiFallbacks = logMetric(
      'AiFallbacksFilter',
      logs.FilterPattern.all(aiCall, logs.FilterPattern.stringValue('$.outcome', '=', 'fallback')),
      'AiFallbacks'
    );
    const aiInputTokens = logMetric('AiInputTokensFilter', aiCall, 'AiInputTokens', '$.inputTokens');
    const aiOutputTokens = logMetric('AiOutputTokensFilter', aiCall, 'AiOutputTokens', '$.outputTokens');
    const aiCostUsd = logMetric('AiCostFilter', aiCall, 'AiCostUsd', '$.costUsd', cloudwatch.Unit.NONE);
    const aiLatency = logMetric(
      'AiLatencyFilter',
      aiCall,
      'AiLatencyMs',
      '$.latencyMs',
      cloudwatch.Unit.MILLISECONDS
    ).with({ statistic: 'p95' });

    const fiveMinutes = Duration.minutes(5);
    const requests = loadBalancer.metrics.requestCount({ period: fiveMinutes });
    const target5xx = loadBalancer.metrics.httpCodeTarget(elbv2.HttpCodeTarget.TARGET_5XX_COUNT, {
      period: fiveMinutes,
    });
    const elb5xx = loadBalancer.metrics.httpCodeElb(elbv2.HttpCodeElb.ELB_5XX_COUNT, { period: fiveMinutes });
    const errorRate = new cloudwatch.MathExpression({
      label: '5xx rate (%)',
      // Ignore quiet periods so a single failed request among a handful does not page anyone
      expression: 'IF(requests >= 20, 100 * (FILL(target5xx, 0) + FILL(elb5xx, 0)) / requests, 0)',
      usingMetrics: { requests, target5xx, elb5xx },
      period: fiveMinutes,
    });
    const latency = (statistic: string): cloudwatch.IMetric =>
      apiTargetGroup.metrics.targetResponseTime({ statistic, period: Duration.minutes(1) });
    const cacheMetric = (metricName: string): cloudwatch.Metric =>
      new cloudwatch.Metric({
        namespace: 'AWS/ElastiCache',
        metricName,
        dimensionsMap: { CacheClusterId: `${cache.ref}-001` },
        statistic: 'Average',
        period: fiveMinutes,
      });

    const apiHealthyHosts = apiTargetGroup.metrics.healthyHostCount({ period: Duration.minutes(1) });
    addAlarm('ApiTargetHealthAlarm', {
      alarmDescription: 'No API task is healthy behind the load balancer',
      metric: apiHealthyHosts,
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
      evaluationPeriods: 2,
      treatMissingData: cloudwatch.TreatMissingData.BREACHING,
      // Zero tasks is expected before the bootstrap task has run
      actionsEnabled: config.desiredCount > 0,
    });
    addAlarm('Api5xxRateAlarm', {
      alarmDescription: 'More than 5% of requests returned 5xx over 5 minutes',
      metric: errorRate,
      threshold: 5,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 1,
    });
    addAlarm('ApiLatencyP95Alarm', {
      alarmDescription: 'API p95 response time above 1 s in 3 of the last 5 minutes',
      metric: latency('p95'),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 5,
      datapointsToAlarm: 3,
    });
    addAlarm('ApiCpuAlarm', {
      alarmDescription: 'API service CPU above 85% for 10 minutes',
      metric: apiService.metricCpuUtilization({ period: fiveMinutes }),
      threshold: 85,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 2,
    });
    addAlarm('ApiMemoryAlarm', {
      alarmDescription: 'API service memory above 85% for 10 minutes',
      metric: apiService.metricMemoryUtilization({ period: fiveMinutes }),
      threshold: 85,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 2,
    });
    addAlarm('DatabaseCpuAlarm', {
      alarmDescription: 'RDS CPU above 80% for 15 minutes',
      metric: database.metricCPUUtilization({ period: fiveMinutes }),
      threshold: 80,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 3,
    });
    addAlarm('DatabaseStorageAlarm', {
      alarmDescription: 'RDS free storage below 2 GiB',
      metric: database.metricFreeStorageSpace({ period: fiveMinutes }),
      threshold: 2 * 1024 ** 3,
      comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
      evaluationPeriods: 1,
    });
    addAlarm('DatabaseConnectionsAlarm', {
      alarmDescription: 'RDS connections above 150 (db.t4g.small allows about 225)',
      metric: database.metricDatabaseConnections({ period: fiveMinutes }),
      threshold: 150,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 2,
    });
    addAlarm('RedisCpuAlarm', {
      alarmDescription: 'Redis engine CPU above 80% for 15 minutes',
      metric: cacheMetric('EngineCPUUtilization'),
      threshold: 80,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 3,
    });
    addAlarm('RedisMemoryAlarm', {
      alarmDescription: 'Redis memory usage above 80%',
      metric: cacheMetric('DatabaseMemoryUsagePercentage'),
      threshold: 80,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 2,
    });
    addAlarm('DependencyUnhealthyAlarm', {
      alarmDescription: 'The API reported PostgreSQL or Redis as unhealthy',
      metric: dependencyUnhealthy,
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 1,
    });
    addAlarm('RateLimitedAlarm', {
      alarmDescription: 'More than 100 requests were rate limited (429) in 5 minutes',
      metric: rateLimited,
      threshold: 100,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 1,
    });
    addAlarm('AiFallbackRateAlarm', {
      alarmDescription: 'More than 20% of AI assistant calls fell back over 15 minutes',
      metric: new cloudwatch.MathExpression({
        label: 'AI fallback rate (%)',
        expression: 'IF(calls >= 5, 100 * FILL(fallbacks, 0) / calls, 0)',
        usingMetrics: { calls: aiCalls, fallbacks: aiFallbacks },
        period: Duration.minutes(15),
      }),
      threshold: 20,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 1,
    });

    const dashboard = new cloudwatch.Dashboard(this, 'OperationsDashboard', {
      dashboardName: `${config.stackName}-operations`,
      defaultInterval: Duration.hours(3),
    });
    dashboard.addWidgets(
      new cloudwatch.GraphWidget({
        title: 'Traffic and errors (5 min)',
        left: [requests],
        right: [target5xx, elb5xx, rateLimited],
        width: 12,
      }),
      new cloudwatch.GraphWidget({
        title: 'API response time (s)',
        left: [latency('p50'), latency('p95'), latency('p99')],
        width: 12,
      })
    );
    dashboard.addWidgets(
      new cloudwatch.GraphWidget({
        title: 'API tasks',
        left: [apiService.metricCpuUtilization(), apiService.metricMemoryUtilization()],
        right: [apiHealthyHosts],
        width: 8,
      }),
      new cloudwatch.GraphWidget({
        title: 'PostgreSQL',
        left: [database.metricCPUUtilization()],
        right: [database.metricDatabaseConnections()],
        width: 8,
      }),
      new cloudwatch.GraphWidget({
        title: 'Redis and dependencies',
        left: [cacheMetric('EngineCPUUtilization'), cacheMetric('DatabaseMemoryUsagePercentage')],
        right: [dependencyUnhealthy],
        width: 8,
      })
    );
    dashboard.addWidgets(
      new cloudwatch.GraphWidget({ title: 'AI calls and fallbacks', left: [aiCalls, aiFallbacks], width: 6 }),
      new cloudwatch.GraphWidget({ title: 'AI tokens', left: [aiInputTokens, aiOutputTokens], width: 6 }),
      new cloudwatch.GraphWidget({ title: 'AI latency p95 (ms)', left: [aiLatency], width: 6 }),
      new cloudwatch.GraphWidget({ title: 'AI estimated cost (USD)', left: [aiCostUsd], width: 6 })
    );
    dashboard.addWidgets(new cloudwatch.AlarmStatusWidget({ title: 'Alarms', alarms, width: 24 }));

    const savedQuery = (id: string, name: string, queryString: logs.QueryString): void => {
      new logs.QueryDefinition(this, id, {
        queryDefinitionName: `${config.stackName}/${name}`,
        queryString,
        logGroups: [apiLogGroup],
      });
    };
    savedQuery(
      'SlowRequestsQuery',
      'slow-requests',
      new logs.QueryString({
        fields: ['@timestamp', 'method', 'path', 'status', 'durationMs', 'requestId'],
        filterStatements: [`msg = "${LOG_EVENTS.request}"`, 'durationMs > 1000'],
        sort: 'durationMs desc',
        limit: 50,
      })
    );
    savedQuery(
      'ServerErrorsQuery',
      'server-errors',
      new logs.QueryString({
        fields: ['@timestamp', 'level', 'msg', 'method', 'path', 'status', 'requestId'],
        filterStatements: ['level = "ERROR" or status >= 500'],
        sort: '@timestamp desc',
        limit: 100,
      })
    );
    savedQuery(
      'AiCallsQuery',
      'ai-calls',
      new logs.QueryString({
        filterStatements: [`msg = "${LOG_EVENTS.aiCall}"`],
        statsStatements: [
          'count(*) as calls, avg(latencyMs) as avgLatencyMs, pct(latencyMs, 95) as p95LatencyMs, sum(inputTokens) as inputTokens, sum(outputTokens) as outputTokens, sum(costUsd) as costUsd by skill, outcome',
        ],
      })
    );
    savedQuery(
      'RateLimitedQuery',
      'rate-limited',
      new logs.QueryString({
        filterStatements: [`msg = "${LOG_EVENTS.request}"`, 'status = 429'],
        statsStatements: ['count(*) as limited by bin(5m), path'],
      })
    );
    savedQuery(
      'DependencyUnhealthyQuery',
      'dependency-unhealthy',
      new logs.QueryString({
        fields: ['@timestamp', 'dependency', '@message'],
        filterStatements: [`msg = "${LOG_EVENTS.dependencyUnhealthy}"`],
        sort: '@timestamp desc',
        limit: 50,
      })
    );

    // Account-wide cost budget: AWS Budgets cannot scope to one stack without activated cost allocation tags.
    new budgets.CfnBudget(this, 'MonthlyBudget', {
      budget: {
        budgetName: `${config.stackName}-monthly`,
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: { amount: config.monthlyBudgetUsd ?? DEFAULT_MONTHLY_BUDGET_USD, unit: 'USD' },
      },
      notificationsWithSubscribers: [
        { type: 'ACTUAL', threshold: 80 },
        { type: 'FORECASTED', threshold: 100 },
      ].map(({ type, threshold }) => ({
        notification: {
          notificationType: type,
          comparisonOperator: 'GREATER_THAN',
          threshold,
          thresholdType: 'PERCENTAGE',
        },
        subscribers: [{ subscriptionType: 'EMAIL', address: alarmEmail }],
      })),
    });

    const deployRole = config.githubRepository
      ? this.createGitHubDeployRole(config, config.githubRepository)
      : undefined;

    new CfnOutput(this, 'AppUrl', { value: appBaseUrl });
    new CfnOutput(this, 'ApiUrl', { value: apiBaseUrl });
    new CfnOutput(this, 'LoadBalancerDnsName', { value: loadBalancer.loadBalancerDnsName });
    new CfnOutput(this, 'DatabaseEndpoint', { value: database.dbInstanceEndpointAddress });
    new CfnOutput(this, 'RedisEndpoint', { value: cache.attrPrimaryEndPointAddress });
    new CfnOutput(this, 'BinaryStorageBucketName', { value: storageBucket.bucketName });
    new CfnOutput(this, 'DatabaseSecretArn', { value: databaseSecret.secretArn });
    new CfnOutput(this, 'RedisSecretArn', { value: cacheSecret.secretArn });
    new CfnOutput(this, 'BootstrapAdminSecretArn', { value: adminSecret.secretArn });
    new CfnOutput(this, 'DemoPasswordSecretArn', { value: demoPasswordSecret.secretArn });
    new CfnOutput(this, 'ClusterName', { value: cluster.clusterName });
    new CfnOutput(this, 'ApiServiceName', { value: apiService.serviceName });
    new CfnOutput(this, 'WebServiceName', { value: webService.serviceName });
    new CfnOutput(this, 'BootstrapTaskDefinitionArn', { value: bootstrapTask.taskDefinitionArn });
    new CfnOutput(this, 'BootstrapSubnetIds', {
      value: vpc.privateSubnets.map((subnet) => subnet.subnetId).join(','),
    });
    new CfnOutput(this, 'BootstrapSecurityGroupId', { value: bootstrapSecurityGroup.securityGroupId });
    new CfnOutput(this, 'BootstrapLogGroupName', { value: bootstrapLogGroup.logGroupName });
    new CfnOutput(this, 'AiApiKeySecretArn', { value: aiApiKeySecret.secretArn });
    new CfnOutput(this, 'AlarmTopicArn', { value: alarmTopic.topicArn });
    new CfnOutput(this, 'DashboardName', { value: dashboard.dashboardName });
    new CfnOutput(this, 'WebAclArn', { value: webAcl.attrArn });
    if (deployRole) {
      new CfnOutput(this, 'GitHubDeployRoleArn', { value: deployRole.roleArn });
    }
  }

  /** Managed common and known-bad-input rules plus a per-IP rate limit that allowlisted CIDRs skip. */
  private createWebAcl(config: SmartHospitalInfraConfig): wafv2.CfnWebACL {
    const visibility = (metricName: string): wafv2.CfnWebACL.VisibilityConfigProperty => ({
      cloudWatchMetricsEnabled: true,
      sampledRequestsEnabled: true,
      metricName,
    });
    const allowlist = config.wafAllowlistCidrs ?? [];
    const allowlistSet =
      allowlist.length > 0
        ? new wafv2.CfnIPSet(this, 'WafAllowlist', {
            scope: 'REGIONAL',
            ipAddressVersion: 'IPV4',
            addresses: allowlist,
            description: 'Clients exempt from the rate-based rule (load testing)',
          })
        : undefined;
    const managedRules = (
      name: string,
      priority: number,
      ruleActionOverrides?: wafv2.CfnWebACL.RuleActionOverrideProperty[]
    ): wafv2.CfnWebACL.RuleProperty => ({
      name,
      priority,
      overrideAction: { none: {} },
      statement: { managedRuleGroupStatement: { vendorName: 'AWS', name, ruleActionOverrides } },
      visibilityConfig: visibility(name),
    });

    return new wafv2.CfnWebACL(this, 'WebAcl', {
      scope: 'REGIONAL',
      defaultAction: { allow: {} },
      visibilityConfig: visibility(`${config.stackName}-web-acl`),
      rules: [
        {
          name: 'RateLimitPerIp',
          priority: 0,
          action: { block: {} },
          statement: {
            rateBasedStatement: {
              limit: config.wafRateLimitPer5Min ?? DEFAULT_WAF_RATE_LIMIT_PER_5_MIN,
              aggregateKeyType: 'IP',
              evaluationWindowSec: 300,
              scopeDownStatement: allowlistSet
                ? { notStatement: { statement: { ipSetReferenceStatement: { arn: allowlistSet.attrArn } } } }
                : undefined,
            },
          },
          visibilityConfig: visibility('RateLimitPerIp'),
        },
        // FHIR transaction bundles and Binary uploads exceed the 8 KB body limit; count instead of block.
        managedRules('AWSManagedRulesCommonRuleSet', 1, [
          { name: 'SizeRestrictions_BODY', actionToUse: { count: {} } },
        ]),
        managedRules('AWSManagedRulesKnownBadInputsRuleSet', 2),
      ],
    });
  }

  /**
   * Role for the GitHub Actions deploy workflow. Only jobs of this repository running in the configured GitHub
   * environment can assume it, and it can only assume the CDK bootstrap roles of this account and region.
   */
  private createGitHubDeployRole(config: SmartHospitalInfraConfig, repository: string): iam.Role {
    const providerUrl = 'token.actions.githubusercontent.com';
    const provider = config.githubOidcProviderArn
      ? iam.OidcProviderNative.fromOidcProviderArn(this, 'GitHubOidcProvider', config.githubOidcProviderArn)
      : new iam.OidcProviderNative(this, 'GitHubOidcProvider', {
          url: `https://${providerUrl}`,
          clientIds: ['sts.amazonaws.com'],
          removalPolicy: RemovalPolicy.RETAIN,
        });
    const environment = config.githubEnvironment ?? DEFAULT_GITHUB_ENVIRONMENT;
    const role = new iam.Role(this, 'GitHubDeployRole', {
      description: `GitHub Actions deploys of ${repository} (environment ${environment})`,
      maxSessionDuration: Duration.hours(1),
      assumedBy: new iam.WebIdentityPrincipal(provider.oidcProviderArn, {
        StringEquals: {
          [`${providerUrl}:aud`]: 'sts.amazonaws.com',
          [`${providerUrl}:sub`]: `repo:${repository}:environment:${environment}`,
        },
      }),
    });
    role.addToPolicy(
      new iam.PolicyStatement({
        sid: 'AssumeCdkBootstrapRoles',
        actions: ['sts:AssumeRole', 'sts:TagSession'],
        resources: [`arn:${Aws.PARTITION}:iam::${config.account}:role/cdk-*-${config.account}-${config.region}`],
      })
    );
    return role;
  }
}
