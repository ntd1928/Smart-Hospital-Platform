// SPDX-FileCopyrightText: Copyright 2026 Smart Hospital Platform contributors
// SPDX-License-Identifier: Apache-2.0

import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  API_CONTAINER_START_PERIOD_SECONDS,
  API_HEALTH_CHECK_GRACE_SECONDS,
  RDS_CA_BUNDLE_PATH,
  SmartHospitalInfraStack,
} from '../src/stack';
import { parseInfraConfig } from '../src/types';

/** SHA-256 of https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem when it was committed. */
const RDS_CA_BUNDLE_SHA256 = '90a6f1a7978a1b1b096dca6c57511ca48d3b8cf052f8e704baf358f34ea2f21b';

function containerEnvironment(template: Template, containerName: string): Record<string, string> {
  const definitions = Object.values(template.findResources('AWS::ECS::TaskDefinition')).flatMap(
    (resource) =>
      resource.Properties.ContainerDefinitions as { Name: string; Environment?: { Name: string; Value: unknown }[] }[]
  );
  const container = definitions.find((definition) => definition.Name === containerName);
  if (!container) throw new Error(`Container ${containerName} not found`);
  return Object.fromEntries((container.Environment ?? []).map((item) => [item.Name, String(item.Value)]));
}

const config = parseInfraConfig({
  account: '000000000000',
  region: 'us-west-2',
  availabilityZones: ['us-west-2a', 'us-west-2b'],
  stackName: 'SmartHospitalTest',
  environment: 'test',
  adminEmail: 'admin@example.com',
  hostedZoneId: 'Z00000000000000000000',
  hostedZoneName: 'example.com',
  appSubdomain: 'app',
  apiSubdomain: 'api',
  certificateArn: 'arn:aws:acm:us-west-2:000000000000:certificate/00000000-0000-0000-0000-000000000000',
  desiredCount: 1,
});

describe('SmartHospitalInfraStack', () => {
  it('creates private encrypted persistence with backups and retention', () => {
    const stack = new SmartHospitalInfraStack(new App(), config);
    const template = Template.fromStack(stack);

    template.hasResourceProperties('AWS::RDS::DBInstance', {
      DBName: 'smart_hospital',
      StorageEncrypted: true,
      PubliclyAccessible: false,
      BackupRetentionPeriod: 7,
      DeletionProtection: true,
    });
    template.hasResourceProperties('AWS::ElastiCache::ReplicationGroup', {
      AtRestEncryptionEnabled: true,
      TransitEncryptionEnabled: true,
      NumCacheClusters: 1,
    });
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: Match.objectLike({
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      }),
      VersioningConfiguration: { Status: 'Enabled' },
    });
  });

  it('serves app and API on HTTPS hostnames behind private Fargate tasks', () => {
    const stack = new SmartHospitalInfraStack(new App(), config);
    const template = Template.fromStack(stack);

    template.resourceCountIs('AWS::ECS::Service', 2);
    template.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', {
      Port: 80,
      DefaultActions: [Match.objectLike({ Type: 'redirect' })],
    });
    template.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', {
      Port: 443,
      Protocol: 'HTTPS',
    });
    template.hasResourceProperties('AWS::ElasticLoadBalancingV2::ListenerRule', {
      Conditions: Match.arrayWith([
        Match.objectLike({
          Field: 'host-header',
          HostHeaderConfig: { Values: ['api.example.com'] },
        }),
      ]),
    });
    template.hasResourceProperties('AWS::ECS::TaskDefinition', {
      ContainerDefinitions: Match.arrayWith([
        Match.objectLike({
          Environment: Match.arrayWith([
            Match.objectLike({ Name: 'MEDPLUM_BASE_URL', Value: 'https://api.example.com/' }),
            Match.objectLike({ Name: 'MEDPLUM_APP_BASE_URL', Value: 'https://app.example.com/' }),
            Match.objectLike({ Name: 'MEDPLUM_DATABASE_SSL_REQUIRE', Value: 'true' }),
            Match.objectLike({ Name: 'MEDPLUM_DEFAULT_SUPER_ADMIN_EMAIL', Value: 'admin@example.com' }),
          ]),
          Secrets: Match.arrayWith([
            Match.objectLike({ Name: 'MEDPLUM_DEFAULT_SUPER_ADMIN_PASSWORD', ValueFrom: Match.anyValue() }),
          ]),
        }),
      ]),
    });
  });

  it('bootstraps a clean database with a one-off seed task and generated demo password', () => {
    const template = Template.fromStack(new SmartHospitalInfraStack(new App(), config));

    template.resourceCountIs('AWS::ECS::TaskDefinition', 3);
    template.resourceCountIs('AWS::ECS::Service', 2);
    template.hasResourceProperties('AWS::ECS::TaskDefinition', {
      ContainerDefinitions: [
        Match.objectLike({
          Name: 'BootstrapContainer',
          Environment: Match.arrayWith([Match.objectLike({ Name: 'SEED_TARGET', Value: 'staging' })]),
          Secrets: Match.arrayWith([
            Match.objectLike({ Name: 'MEDPLUM_DATABASE_PASSWORD', ValueFrom: Match.anyValue() }),
            Match.objectLike({ Name: 'MEDPLUM_REDIS_PASSWORD', ValueFrom: Match.anyValue() }),
            Match.objectLike({ Name: 'MEDPLUM_DEFAULT_SUPER_ADMIN_PASSWORD', ValueFrom: Match.anyValue() }),
            Match.objectLike({ Name: 'DEMO_PASSWORD', ValueFrom: Match.anyValue() }),
          ]),
        }),
      ],
    });
    template.hasResourceProperties('AWS::SecretsManager::Secret', {
      Description: Match.stringLikeRegexp('demo accounts'),
      GenerateSecretString: Match.objectLike({ GenerateStringKey: 'password', PasswordLength: 24 }),
    });
    for (const output of [
      'ClusterName',
      'ApiServiceName',
      'WebServiceName',
      'BootstrapTaskDefinitionArn',
      'BootstrapSubnetIds',
      'BootstrapSecurityGroupId',
      'BootstrapLogGroupName',
      'DemoPasswordSecretArn',
    ]) {
      template.hasOutput(output, {});
    }
  });

  it('verifies RDS TLS, disables email delivery and bounds the database pool for API and bootstrap', () => {
    const template = Template.fromStack(new SmartHospitalInfraStack(new App(), config));
    for (const containerName of ['ApiContainer', 'BootstrapContainer']) {
      const environment = containerEnvironment(template, containerName);
      expect(environment).toMatchObject({
        NODE_EXTRA_CA_CERTS: RDS_CA_BUNDLE_PATH,
        MEDPLUM_DATABASE_SSL_REQUIRE: 'true',
        MEDPLUM_EMAIL_PROVIDER: 'none',
        MEDPLUM_SUPPORT_EMAIL: 'Smart Hospital <no-reply@example.com>',
        MEDPLUM_DATABASE_MAX_CONNECTIONS: '20',
        MEDPLUM_DEFAULT_SUPER_ADMIN_EMAIL: config.adminEmail,
      });
    }
    const bundle = readFileSync(resolve(import.meta.dirname, '../../../docker/certs/rds-global-bundle.pem'));
    expect(createHash('sha256').update(bundle).digest('hex')).toBe(RDS_CA_BUNDLE_SHA256);
    expect(RDS_CA_BUNDLE_PATH).toBe('/app/docker/certs/rds-global-bundle.pem');
  });

  it('creates the super-admin from generated credentials whichever task starts first on an empty database', () => {
    const template = Template.fromStack(new SmartHospitalInfraStack(new App(), config));
    const definitions = Object.values(template.findResources('AWS::ECS::TaskDefinition')).flatMap(
      (resource) =>
        resource.Properties.ContainerDefinitions as { Name: string; Secrets?: { Name: string; ValueFrom: unknown }[] }[]
    );
    const superAdminSecret = (containerName: string): unknown =>
      definitions
        .find((definition) => definition.Name === containerName)
        ?.Secrets?.find((secret) => secret.Name === 'MEDPLUM_DEFAULT_SUPER_ADMIN_PASSWORD')?.ValueFrom;

    expect(superAdminSecret('ApiContainer')).toBeDefined();
    expect(superAdminSecret('BootstrapContainer')).toEqual(superAdminSecret('ApiContainer'));
  });

  it('gives the first API boot time to migrate before health checks and rollback apply', () => {
    const template = Template.fromStack(new SmartHospitalInfraStack(new App(), config));
    expect(API_CONTAINER_START_PERIOD_SECONDS).toBe(300);
    expect(API_HEALTH_CHECK_GRACE_SECONDS).toBe(600);
    template.hasResourceProperties('AWS::ECS::TaskDefinition', {
      ContainerDefinitions: [
        Match.objectLike({ Name: 'ApiContainer', HealthCheck: Match.objectLike({ StartPeriod: 300 }) }),
      ],
    });
    template.hasResourceProperties('AWS::ECS::Service', {
      HealthCheckGracePeriodSeconds: 600,
      DeploymentConfiguration: Match.objectLike({
        DeploymentCircuitBreaker: { Enable: true, Rollback: true },
      }),
    });
  });

  it('allows a first deploy with zero tasks and validates optional settings', () => {
    const zero = parseInfraConfig({ ...config, desiredCount: 0 });
    const template = Template.fromStack(new SmartHospitalInfraStack(new App(), zero));
    const services = Object.values(template.findResources('AWS::ECS::Service'));
    expect(services.map((service) => service.Properties.DesiredCount)).toEqual([0, 0]);

    const custom = parseInfraConfig({
      ...config,
      supportEmail: 'Care Team <care@example.com>',
      databaseMaxConnections: 10,
    });
    expect(
      containerEnvironment(Template.fromStack(new SmartHospitalInfraStack(new App(), custom)), 'ApiContainer')
    ).toMatchObject({
      MEDPLUM_SUPPORT_EMAIL: 'Care Team <care@example.com>',
      MEDPLUM_DATABASE_MAX_CONNECTIONS: '10',
    });

    expect(() => parseInfraConfig({ ...config, desiredCount: -1 })).toThrow(/non-negative integer/);
    expect(() => parseInfraConfig({ ...config, desiredCount: 1.5 })).toThrow(/non-negative integer/);
    expect(() => parseInfraConfig({ ...config, supportEmail: 'not an email' })).toThrow(/supportEmail/);
    expect(() => parseInfraConfig({ ...config, databaseMaxConnections: 500 })).toThrow(/databaseMaxConnections/);
  });

  it('rejects incomplete account and TLS configuration', () => {
    expect(() => parseInfraConfig({ ...config, account: 'local' })).toThrow(/12-digit AWS account ID/);
    expect(() => parseInfraConfig({ ...config, certificateArn: 'not-an-arn' })).toThrow(/ACM certificate ARN/);
  });
});
