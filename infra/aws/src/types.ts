// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-FileCopyrightText: Copyright 2026 Smart Hospital Platform contributors
// SPDX-License-Identifier: Apache-2.0

/** Configuration for one Smart Hospital AWS environment. No credential values belong here. */
export interface SmartHospitalInfraConfig {
  account: string;
  region: string;
  availabilityZones: string[];
  stackName: string;
  environment: string;
  adminEmail: string;
  hostedZoneId: string;
  hostedZoneName: string;
  appSubdomain: string;
  apiSubdomain: string;
  certificateArn: string;
  /** Tasks per service. Use 0 for the first deploy, run the bootstrap task, then raise it. */
  desiredCount: number;
  /** Sender shown in system messages. Email delivery is disabled; defaults to no-reply at the hosted zone. */
  supportEmail?: string;
  /** PostgreSQL pool size per API task. Defaults to 20 so scaled-out tasks stay within the RDS limit. */
  databaseMaxConnections?: number;
  /** Receives CloudWatch alarm and budget notifications. Defaults to adminEmail. */
  alarmEmail?: string;
  /** Monthly AWS cost budget in USD; notifies at 80% actual and 100% forecast. Defaults to 150. */
  monthlyBudgetUsd?: number;
  /** Upper bound for API service autoscaling. Defaults to 3. */
  maxTaskCount?: number;
  /** IPv4 CIDR ranges (e.g. load-test machines) that bypass the WAF rate-based rule. */
  wafAllowlistCidrs?: string[];
  /** Requests per client IP in any 5-minute window before WAF blocks it. Defaults to 3000. */
  wafRateLimitPer5Min?: number;
  /** GitHub repository ("owner/name") allowed to deploy through OIDC. Omit to skip the deploy role. */
  githubRepository?: string;
  /** Existing GitHub Actions OIDC provider in the account. Omit to create one (only one may exist per account). */
  githubOidcProviderArn?: string;
  /** GitHub environment whose jobs may assume the deploy role. Defaults to staging. */
  githubEnvironment?: string;
  /** Turns the AI assistant on. Defaults to false; the API key lives only in the AiApiKey secret. */
  aiEnabled?: boolean;
  /** OpenAI-compatible chat completions base URL of the AI provider. */
  aiBaseUrl?: string;
  /** Model name passed to the AI provider. */
  aiModel?: string;
}

// old implementation, keep for reference
// // SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// // SPDX-FileCopyrightText: Copyright 2026 Smart Hospital Platform contributors
// // SPDX-License-Identifier: Apache-2.0
// 
// /** Configuration for one Smart Hospital AWS environment. No credential values belong here. */
// export interface SmartHospitalInfraConfig {
//   account: string;
//   region: string;
//   availabilityZones: string[];
//   stackName: string;
//   environment: string;
//   adminEmail: string;
//   hostedZoneId: string;
//   hostedZoneName: string;
//   appSubdomain: string;
//   apiSubdomain: string;
//   certificateArn: string;
//   /** Tasks per service. Use 0 for the first deploy, run the bootstrap task, then raise it. */
//   desiredCount: number;
//   /** Sender shown in system messages. Email delivery is disabled; defaults to no-reply at the hosted zone. */
//   supportEmail?: string;
//   /** PostgreSQL pool size per API task. Defaults to 20 so scaled-out tasks stay within the RDS limit. */
//   databaseMaxConnections?: number;
//   /** Receives CloudWatch alarm and budget notifications. Defaults to adminEmail. */
//   alarmEmail?: string;
//   /** Monthly AWS cost budget in USD; notifies at 80% actual and 100% forecast. Defaults to 150. */
//   monthlyBudgetUsd?: number;
//   /** Upper bound for API service autoscaling. Defaults to 3. */
//   maxTaskCount?: number;
//   /** IPv4 CIDR ranges (e.g. load-test machines) that bypass the WAF rate-based rule. */
//   wafAllowlistCidrs?: string[];
//   /** Requests per client IP in any 5-minute window before WAF blocks it. Defaults to 3000. */
//   wafRateLimitPer5Min?: number;
//   /** GitHub repository ("owner/name") allowed to deploy through OIDC. Omit to skip the deploy role. */
//   githubRepository?: string;
//   /** Existing GitHub Actions OIDC provider in the account. Omit to create one (only one may exist per account). */
//   githubOidcProviderArn?: string;
//   /** GitHub environment whose jobs may assume the deploy role. Defaults to staging. */
//   githubEnvironment?: string;
//   /** Turns the AI assistant on. Defaults to false; the API key lives only in the AiApiKey secret. */
//   aiEnabled?: boolean;
//   /** OpenAI-compatible chat completions base URL of the AI provider. */
//   aiBaseUrl?: string;
//   /** Model name passed to the AI provider. */
//   aiModel?: string;
// }

export const DEFAULT_DATABASE_MAX_CONNECTIONS = 20;
export const DEFAULT_MONTHLY_BUDGET_USD = 150;
export const DEFAULT_MAX_TASK_COUNT = 3;
export const DEFAULT_WAF_RATE_LIMIT_PER_5_MIN = 3000;
export const DEFAULT_GITHUB_ENVIRONMENT = 'staging';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isIpv4Cidr(value: unknown): boolean {
  const match =
    typeof value === 'string' ? /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(value) : null;
  if (!match) {
    return false;
  }
  const octets = match.slice(1, 5).map(Number);
  const prefix = Number(match[5]);
  // A prefix shorter than /8 would exempt a large part of the internet from rate limiting
  return octets.every((octet) => octet <= 255) && prefix >= 8 && prefix <= 32;
}

// old implementation, keep for reference
// // SPDX-License-Identifier: Apache-2.0
// 
// /** Configuration for one Smart Hospital AWS environment. No credential values belong here. */
// export interface SmartHospitalInfraConfig {
//   account: string;
//   region: string;
//   availabilityZones: string[];
//   stackName: string;
//   environment: string;
//   adminEmail: string;
//   hostedZoneId: string;
//   hostedZoneName: string;
//   appSubdomain: string;
//   apiSubdomain: string;
//   certificateArn: string;
//   /** Tasks per service. Use 0 for the first deploy, run the bootstrap task, then raise it. */
//   desiredCount: number;
//   /** Sender shown in system messages. Email delivery is disabled; defaults to no-reply at the hosted zone. */
//   supportEmail?: string;
//   /** PostgreSQL pool size per API task. Defaults to 20 so scaled-out tasks stay within the RDS limit. */
//   databaseMaxConnections?: number;
//   /** Receives CloudWatch alarm and budget notifications. Defaults to adminEmail. */
//   alarmEmail?: string;
//   /** Monthly AWS cost budget in USD; notifies at 80% actual and 100% forecast. Defaults to 150. */
//   monthlyBudgetUsd?: number;
//   /** Upper bound for API service autoscaling. Defaults to 3. */
//   maxTaskCount?: number;
//   /** IPv4 CIDR ranges (e.g. load-test machines) that bypass the WAF rate-based rule. */
//   wafAllowlistCidrs?: string[];
//   /** Requests per client IP in any 5-minute window before WAF blocks it. Defaults to 3000. */
//   wafRateLimitPer5Min?: number;
//   /** GitHub repository ("owner/name") allowed to deploy through OIDC. Omit to skip the deploy role. */
//   githubRepository?: string;
//   /** Existing GitHub Actions OIDC provider in the account. Omit to create one (only one may exist per account). */
//   githubOidcProviderArn?: string;
//   /** GitHub environment whose jobs may assume the deploy role. Defaults to staging. */
//   githubEnvironment?: string;
//   /** Turns the AI assistant on. Defaults to false; the API key lives only in the AiApiKey secret. */
//   aiEnabled?: boolean;
//   /** OpenAI-compatible chat completions base URL of the AI provider. */
//   aiBaseUrl?: string;
//   /** Model name passed to the AI provider. */
//   aiModel?: string;
// }
// 
// export const DEFAULT_DATABASE_MAX_CONNECTIONS = 20;
// export const DEFAULT_MONTHLY_BUDGET_USD = 150;
// export const DEFAULT_MAX_TASK_COUNT = 3;
// export const DEFAULT_WAF_RATE_LIMIT_PER_5_MIN = 3000;
// export const DEFAULT_GITHUB_ENVIRONMENT = 'staging';
// 
// const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// 
// function isIpv4Cidr(value: unknown): boolean {
//   const match =
//     typeof value === 'string' ? /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(value) : null;
//   if (!match) {
//     return false;
//   }
//   const octets = match.slice(1, 5).map(Number);
//   const prefix = Number(match[5]);
//   // A prefix shorter than /8 would exempt a large part of the internet from rate limiting
//   return octets.every((octet) => octet <= 255) && prefix >= 8 && prefix <= 32;
// }

function optionalInteger(config: Record<string, unknown>, key: string, min: number, max: number): void {
  const value = config[key];
  if (value !== undefined && (!Number.isInteger(value) || (value as number) < min || (value as number) > max)) {
    throw new Error(`Infrastructure "${key}" must be an integer between ${min} and ${max}`);
  }
}

// NOTE: temporary workaround
// old implementation, keep for reference
//   certificateArn: string;
//   /** Tasks per service. Use 0 for the first deploy, run the bootstrap task, then raise it. */
//   desiredCount: number;
//   /** Sender shown in system messages. Email delivery is disabled; defaults to no-reply at the hosted zone. */
//   supportEmail?: string;
//   /** PostgreSQL pool size per API task. Defaults to 20 so scaled-out tasks stay within the RDS limit. */
//   databaseMaxConnections?: number;
//   /** Receives CloudWatch alarm and budget notifications. Defaults to adminEmail. */
//   alarmEmail?: string;
//   /** Monthly AWS cost budget in USD; notifies at 80% actual and 100% forecast. Defaults to 150. */
//   monthlyBudgetUsd?: number;
//   /** Upper bound for API service autoscaling. Defaults to 3. */
//   maxTaskCount?: number;
//   /** IPv4 CIDR ranges (e.g. load-test machines) that bypass the WAF rate-based rule. */
//   wafAllowlistCidrs?: string[];
//   /** Requests per client IP in any 5-minute window before WAF blocks it. Defaults to 3000. */
//   wafRateLimitPer5Min?: number;
//   /** GitHub repository ("owner/name") allowed to deploy through OIDC. Omit to skip the deploy role. */
//   githubRepository?: string;
//   /** Existing GitHub Actions OIDC provider in the account. Omit to create one (only one may exist per account). */
//   githubOidcProviderArn?: string;
//   /** GitHub environment whose jobs may assume the deploy role. Defaults to staging. */
//   githubEnvironment?: string;
//   /** Turns the AI assistant on. Defaults to false; the API key lives only in the AiApiKey secret. */
//   aiEnabled?: boolean;
//   /** OpenAI-compatible chat completions base URL of the AI provider. */
//   aiBaseUrl?: string;
//   /** Model name passed to the AI provider. */
//   aiModel?: string;
// }
// 
// export const DEFAULT_DATABASE_MAX_CONNECTIONS = 20;
// export const DEFAULT_MONTHLY_BUDGET_USD = 150;
// export const DEFAULT_MAX_TASK_COUNT = 3;
// export const DEFAULT_WAF_RATE_LIMIT_PER_5_MIN = 3000;
// export const DEFAULT_GITHUB_ENVIRONMENT = 'staging';
// 
// const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// 
// function isIpv4Cidr(value: unknown): boolean {
//   const match =
//     typeof value === 'string' ? /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(value) : null;
//   if (!match) {
//     return false;
//   }
//   const octets = match.slice(1, 5).map(Number);
//   const prefix = Number(match[5]);
//   // A prefix shorter than /8 would exempt a large part of the internet from rate limiting
//   return octets.every((octet) => octet <= 255) && prefix >= 8 && prefix <= 32;
// }
// 
// function optionalInteger(config: Record<string, unknown>, key: string, min: number, max: number): void {
//   const value = config[key];
//   if (value !== undefined && (!Number.isInteger(value) || (value as number) < min || (value as number) > max)) {
//     throw new Error(`Infrastructure "${key}" must be an integer between ${min} and ${max}`);
//   }
// }

export function parseInfraConfig(value: unknown): SmartHospitalInfraConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Infrastructure configuration must be a JSON object');
  }

  const config = value as Record<string, unknown>;
  const requiredStrings = [
    'account',
    'region',
    'stackName',
    'environment',
    'adminEmail',
    'hostedZoneId',
    'hostedZoneName',
    'appSubdomain',
    'apiSubdomain',
    'certificateArn',
  ] as const;

  for (const key of requiredStrings) {
    if (typeof config[key] !== 'string' || config[key].trim().length === 0) {
      throw new Error(`Infrastructure configuration requires a non-empty string "${key}"`);
    }
  }

  if (!/^\d{12}$/.test(config.account as string)) {
    throw new Error('Infrastructure "account" must be a 12-digit AWS account ID');
  }
  if (!/^[a-z]{2}(-gov)?-[a-z]+-\d$/.test(config.region as string)) {
    throw new Error('Infrastructure "region" must be an AWS region name');
  }
  if (
    !Array.isArray(config.availabilityZones) ||
    config.availabilityZones.length !== 2 ||
    config.availabilityZones.some(
      (zone) =>
        typeof zone !== 'string' ||
        !zone.startsWith(config.region as string) ||
        zone.length !== (config.region as string).length + 1 ||
        !/[a-z]$/.test(zone)
    )
  ) {
    throw new Error('Infrastructure "availabilityZones" must contain two AZ names in the configured region');
  }
  if (!/^arn:aws(?:-[a-z]+)?:acm:[a-z0-9-]+:\d{12}:certificate\/[0-9a-f-]+$/.test(config.certificateArn as string)) {
    throw new Error('Infrastructure "certificateArn" must be an ACM certificate ARN');
  }
  const certificateArnParts = (config.certificateArn as string).split(':');
  if (certificateArnParts[3] !== config.region || certificateArnParts[4] !== config.account) {
    throw new Error('Infrastructure certificateArn must belong to the configured account and region');
  }
  if (!EMAIL_PATTERN.test(config.adminEmail as string)) {
    throw new Error('Infrastructure "adminEmail" must be a valid email address');
  }
  if (!Number.isInteger(config.desiredCount) || (config.desiredCount as number) < 0) {
    throw new Error('Infrastructure "desiredCount" must be a non-negative integer');
  }
  if (
    config.supportEmail !== undefined &&
    (typeof config.supportEmail !== 'string' || !/^[^<>]*<?[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$/.test(config.supportEmail))
  ) {
    throw new Error('Infrastructure "supportEmail" must be an email address, optionally with a display name');
  }
  optionalInteger(config, 'databaseMaxConnections', 5, 50);
  if (
    config.alarmEmail !== undefined &&
    (typeof config.alarmEmail !== 'string' || !EMAIL_PATTERN.test(config.alarmEmail))
  ) {
    throw new Error('Infrastructure "alarmEmail" must be a valid email address');
  }
  if (
    config.monthlyBudgetUsd !== undefined &&
    (typeof config.monthlyBudgetUsd !== 'number' || !(config.monthlyBudgetUsd > 0) || config.monthlyBudgetUsd > 10000)
  ) {
    throw new Error('Infrastructure "monthlyBudgetUsd" must be a number between 0 and 10000');
  }
  optionalInteger(config, 'maxTaskCount', Math.max(1, config.desiredCount as number), 10);
  if (
    config.wafAllowlistCidrs !== undefined &&
    (!Array.isArray(config.wafAllowlistCidrs) || !config.wafAllowlistCidrs.every(isIpv4Cidr))
  ) {
    throw new Error('Infrastructure "wafAllowlistCidrs" must be a list of IPv4 CIDR ranges between /8 and /32');
  }
  optionalInteger(config, 'wafRateLimitPer5Min', 100, 100000);
  if (
    config.githubRepository !== undefined &&
    (typeof config.githubRepository !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(config.githubRepository))
  ) {
    throw new Error('Infrastructure "githubRepository" must look like "owner/name"');
  }
  if (
    config.githubOidcProviderArn !== undefined &&
    (typeof config.githubOidcProviderArn !== 'string' ||
      !/^arn:aws:iam::\d{12}:oidc-provider\/token\.actions\.githubusercontent\.com$/.test(config.githubOidcProviderArn))
  ) {
    throw new Error('Infrastructure "githubOidcProviderArn" must be the GitHub Actions OIDC provider ARN');
  }
  if (
    config.githubEnvironment !== undefined &&
    (typeof config.githubEnvironment !== 'string' || !/^[A-Za-z0-9_.-]+$/.test(config.githubEnvironment))
  ) {
    throw new Error('Infrastructure "githubEnvironment" must be a GitHub environment name');
  }
  if (config.aiEnabled !== undefined && typeof config.aiEnabled !== 'boolean') {
    throw new Error('Infrastructure "aiEnabled" must be true or false');
  }
  if (
    config.aiBaseUrl !== undefined &&
    (typeof config.aiBaseUrl !== 'string' || !/^https:\/\/[^\s/]+(\/[^\s]*)?$/.test(config.aiBaseUrl))
  ) {
    throw new Error('Infrastructure "aiBaseUrl" must be an https URL');
  }
  if (
    config.aiModel !== undefined &&
    (typeof config.aiModel !== 'string' || !/^[A-Za-z0-9._:/-]+$/.test(config.aiModel))
  ) {
    throw new Error('Infrastructure "aiModel" must be a model name');
  }
  if (config.aiEnabled === true && (config.aiBaseUrl === undefined || config.aiModel === undefined)) {
    throw new Error('Infrastructure "aiEnabled" requires "aiBaseUrl" and "aiModel"');
  }
  if (config.appSubdomain === config.apiSubdomain) {
    throw new Error('Infrastructure appSubdomain and apiSubdomain must differ');
  }

  return config as unknown as SmartHospitalInfraConfig;
}
