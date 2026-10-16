// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-License-Identifier: Apache-2.0
import { isObject, splitN } from '@medplum/core';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isReservedShardId, isValidShardId } from '../fhir/sharding';
import type { MedplumServerConfig } from './types';
import type { ServerConfig } from './utils';
import {
  addDefaults,
  isArrayConfig,
  isBooleanConfig,
  isFloatConfig,
  isIntegerConfig,
  isObjectConfig,
  unsafeConfigKeys,
} from './utils';

let cachedConfig: ServerConfig | undefined = undefined;

/**
 * Returns the server configuration settings.
 * @returns The server configuration settings.
 */
export function getConfig(): ServerConfig {
  if (!cachedConfig) {
    throw new Error('Config not loaded');
  }
  return cachedConfig;
}

/**
 * Loads configuration settings from one or more config identifiers.
 * Multiple sources can be combined by separating them with commas.
 * Sources are loaded left-to-right and deep-merged, so later sources override earlier ones.
 *
 * Each identifier must start with one of the following prefixes:
 *   1) "file:" string followed by relative path.
 *   2) "env" to load from environment variables.
 *
 * Examples:
 *   - "file:medplum.config.json" — single file source
 *   - "file:medplum.config.json,env" — file config with environment overrides
 *
 * @param configName - The medplum config identifier (comma-separated for multiple sources).
 * @returns The loaded configuration.
 */
export async function loadConfig(configName: string): Promise<ServerConfig> {
  const segments = configName.split(',').filter((s) => s.length > 0);
  if (segments.length === 0) {
    throw new Error('Empty config name');
  }

  let config = await loadSingleConfig(segments[0]);
  for (let i = 1; i < segments.length; i++) {
    const overlay = await loadSingleConfig(segments[i]);
    config = deepMerge(
      config as unknown as Record<string, unknown>,
      overlay as unknown as Record<string, unknown>
    ) as unknown as MedplumServerConfig;
  }

  if (!config.baseUrl || typeof config.baseUrl !== 'string' || config.baseUrl.trim() === '') {
    throw new Error('Missing required config setting: baseUrl. Please set "baseUrl" in your configuration.');
  }

  validateShardingConfig(config);
  cachedConfig = addDefaults(config);
  return cachedConfig;
}

// old implementation, keep for reference
//  *
//  * Each identifier must start with one of the following prefixes:
//  *   1) "file:" string followed by relative path.
//  *   2) "env" to load from environment variables.
//  *
//  * Examples:
//  *   - "file:medplum.config.json" — single file source
//  *   - "file:medplum.config.json,env" — file config with environment overrides
//  *
//  * @param configName - The medplum config identifier (comma-separated for multiple sources).
//  * @returns The loaded configuration.
//  */
// export async function loadConfig(configName: string): Promise<ServerConfig> {
//   const segments = configName.split(',').filter((s) => s.length > 0);
//   if (segments.length === 0) {
//     throw new Error('Empty config name');
//   }
// 
//   let config = await loadSingleConfig(segments[0]);
//   for (let i = 1; i < segments.length; i++) {
//     const overlay = await loadSingleConfig(segments[i]);
//     config = deepMerge(
//       config as unknown as Record<string, unknown>,
//       overlay as unknown as Record<string, unknown>
//     ) as unknown as MedplumServerConfig;
//   }
// 
//   if (!config.baseUrl || typeof config.baseUrl !== 'string' || config.baseUrl.trim() === '') {
//     throw new Error('Missing required config setting: baseUrl. Please set "baseUrl" in your configuration.');
//   }
// 
//   validateShardingConfig(config);
//   cachedConfig = addDefaults(config);
//   return cachedConfig;
// }

/**
 * Validates `shards` as loaded, before defaults are applied. Values from SSM, secret managers, and
 * env vars are not type-checked on the way in, so this checks the runtime shape.
 * @param config - The merged config from all sources.
 */
function validateShardingConfig(config: MedplumServerConfig): void {
  const shards: unknown = config.shards;
  if (shards === undefined) {
    return;
  }
  if (!isObject(shards)) {
    throw new Error('Invalid shards config: expected an object keyed by shard ID');
  }
  const defaultShardIds: string[] = [];
  for (const [shardId, shardConfig] of Object.entries(shards)) {
    if (!isValidShardId(shardId)) {
      throw new Error(
        `Invalid shard ID "${shardId}": use lowercase letters, digits, and hyphens, starting with a letter; constructor and prototype are not allowed`
      );
    }
    if (isReservedShardId(shardId)) {
      throw new Error(`Cannot use reserved shard ID ${shardId}`);
    }
    if (!isObject(shardConfig)) {
      throw new Error(`Invalid config for shard ${shardId}: expected an object`);
    }
    if (shardConfig.isDefaultShard !== undefined && typeof shardConfig.isDefaultShard !== 'boolean') {
      throw new Error(`Invalid config for shard ${shardId}: isDefaultShard must be a boolean`);
    }
    validateShardDatabaseConfig(shardId, 'database', shardConfig.database);
    if (shardConfig.readonlyDatabase !== undefined) {
      validateShardDatabaseConfig(shardId, 'readonlyDatabase', shardConfig.readonlyDatabase);
    }
    if (shardConfig.isDefaultShard) {
      defaultShardIds.push(shardId);
    }
  }
  if (defaultShardIds.length > 1) {
    throw new Error(`Only one shard can set isDefaultShard: ${defaultShardIds.join(', ')}`);
  }
}

// old implementation, keep for reference
//  *   - "file:medplum.config.json,env" — file config with environment overrides
//  *
//  * @param configName - The medplum config identifier (comma-separated for multiple sources).
//  * @returns The loaded configuration.
//  */
// export async function loadConfig(configName: string): Promise<ServerConfig> {
//   const segments = configName.split(',').filter((s) => s.length > 0);
//   if (segments.length === 0) {
//     throw new Error('Empty config name');
//   }
// 
//   let config = await loadSingleConfig(segments[0]);
//   for (let i = 1; i < segments.length; i++) {
//     const overlay = await loadSingleConfig(segments[i]);
//     config = deepMerge(
//       config as unknown as Record<string, unknown>,
//       overlay as unknown as Record<string, unknown>
//     ) as unknown as MedplumServerConfig;
//   }
// 
//   if (!config.baseUrl || typeof config.baseUrl !== 'string' || config.baseUrl.trim() === '') {
//     throw new Error('Missing required config setting: baseUrl. Please set "baseUrl" in your configuration.');
//   }
// 
//   validateShardingConfig(config);
//   cachedConfig = addDefaults(config);
//   return cachedConfig;
// }
// 
// /**
//  * Validates `shards` as loaded, before defaults are applied. Values from SSM, secret managers, and
//  * env vars are not type-checked on the way in, so this checks the runtime shape.
//  * @param config - The merged config from all sources.
//  */
// function validateShardingConfig(config: MedplumServerConfig): void {
//   const shards: unknown = config.shards;
//   if (shards === undefined) {
//     return;
//   }
//   if (!isObject(shards)) {
//     throw new Error('Invalid shards config: expected an object keyed by shard ID');
//   }
//   const defaultShardIds: string[] = [];
//   for (const [shardId, shardConfig] of Object.entries(shards)) {
//     if (!isValidShardId(shardId)) {
//       throw new Error(
//         `Invalid shard ID "${shardId}": use lowercase letters, digits, and hyphens, starting with a letter; constructor and prototype are not allowed`
//       );
//     }
//     if (isReservedShardId(shardId)) {
//       throw new Error(`Cannot use reserved shard ID ${shardId}`);
//     }
//     if (!isObject(shardConfig)) {
//       throw new Error(`Invalid config for shard ${shardId}: expected an object`);
//     }
//     if (shardConfig.isDefaultShard !== undefined && typeof shardConfig.isDefaultShard !== 'boolean') {
//       throw new Error(`Invalid config for shard ${shardId}: isDefaultShard must be a boolean`);
//     }
//     validateShardDatabaseConfig(shardId, 'database', shardConfig.database);
//     if (shardConfig.readonlyDatabase !== undefined) {
//       validateShardDatabaseConfig(shardId, 'readonlyDatabase', shardConfig.readonlyDatabase);
//     }
//     if (shardConfig.isDefaultShard) {
//       defaultShardIds.push(shardId);
//     }
//   }
//   if (defaultShardIds.length > 1) {
//     throw new Error(`Only one shard can set isDefaultShard: ${defaultShardIds.join(', ')}`);
//   }
// }

function validateShardDatabaseConfig(shardId: string, field: string, database: unknown): void {
  if (!isObject(database)) {
    throw new Error(`Invalid config for shard ${shardId}: ${field} must be an object`);
  }
  for (const key of ['host', 'dbname']) {
    if (typeof database[key] !== 'string') {
      throw new Error(`Invalid config for shard ${shardId}: ${field}.${key} must be a string`);
    }
  }
  if (database.port !== undefined && typeof database.port !== 'number') {
    throw new Error(`Invalid config for shard ${shardId}: ${field}.port must be a number`);
  }
}

/**
 * Loads configuration settings from a single config identifier.
 * @param configName - The config identifier ("file:path" or "env").
 * @returns The loaded configuration.
 */
async function loadSingleConfig(configName: string): Promise<MedplumServerConfig> {
  const [configType, configPath] = splitN(configName, ':', 2);
  switch (configType) {
    case 'env':
      return loadEnvConfig();
    case 'file':
      return loadFileConfig(configPath);
    default:
      throw new Error('Unrecognized config type: ' + configType);
  }
}

// TODO: validate input
/**
 * Deep-merges two objects. Objects merge recursively, arrays replace wholesale, primitives overwrite.
 * @param base - The base object.
 * @param overlay - The overlay object whose values take precedence.
 * @returns A new merged object.
 */
function deepMerge(base: Record<string, unknown>, overlay: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const key of Object.keys(overlay)) {
    if (unsafeConfigKeys.has(key)) {
      throw new Error(`Invalid config key: ${key}`);
    }
    const baseVal = base[key];
    const overlayVal = overlay[key];
    if (
      overlayVal !== null &&
      typeof overlayVal === 'object' &&
      !Array.isArray(overlayVal) &&
      baseVal !== null &&
      typeof baseVal === 'object' &&
      !Array.isArray(baseVal)
    ) {
      result[key] = deepMerge(baseVal as Record<string, unknown>, overlayVal as Record<string, unknown>);
    } else {
      result[key] = overlayVal;
    }
  }
  return result;
}

// old implementation, keep for reference
//     }
//   }
//   if (defaultShardIds.length > 1) {
//     throw new Error(`Only one shard can set isDefaultShard: ${defaultShardIds.join(', ')}`);
//   }
// }
// 
// function validateShardDatabaseConfig(shardId: string, field: string, database: unknown): void {
//   if (!isObject(database)) {
//     throw new Error(`Invalid config for shard ${shardId}: ${field} must be an object`);
//   }
//   for (const key of ['host', 'dbname']) {
//     if (typeof database[key] !== 'string') {
//       throw new Error(`Invalid config for shard ${shardId}: ${field}.${key} must be a string`);
//     }
//   }
//   if (database.port !== undefined && typeof database.port !== 'number') {
//     throw new Error(`Invalid config for shard ${shardId}: ${field}.port must be a number`);
//   }
// }
// 
// /**
//  * Loads configuration settings from a single config identifier.
//  * @param configName - The config identifier ("file:path" or "env").
//  * @returns The loaded configuration.
//  */
// async function loadSingleConfig(configName: string): Promise<MedplumServerConfig> {
//   const [configType, configPath] = splitN(configName, ':', 2);
//   switch (configType) {
//     case 'env':
//       return loadEnvConfig();
//     case 'file':
//       return loadFileConfig(configPath);
//     default:
//       throw new Error('Unrecognized config type: ' + configType);
//   }
// }
// 
// /**
//  * Deep-merges two objects. Objects merge recursively, arrays replace wholesale, primitives overwrite.
//  * @param base - The base object.
//  * @param overlay - The overlay object whose values take precedence.
//  * @returns A new merged object.
//  */
// function deepMerge(base: Record<string, unknown>, overlay: Record<string, unknown>): Record<string, unknown> {
//   const result: Record<string, unknown> = { ...base };
//   for (const key of Object.keys(overlay)) {
//     if (unsafeConfigKeys.has(key)) {
//       throw new Error(`Invalid config key: ${key}`);
//     }
//     const baseVal = base[key];
//     const overlayVal = overlay[key];
//     if (
//       overlayVal !== null &&
//       typeof overlayVal === 'object' &&
//       !Array.isArray(overlayVal) &&
//       baseVal !== null &&
//       typeof baseVal === 'object' &&
//       !Array.isArray(baseVal)
//     ) {
//       result[key] = deepMerge(baseVal as Record<string, unknown>, overlayVal as Record<string, unknown>);
//     } else {
//       result[key] = overlayVal;
//     }
//   }
//   return result;
// }

/**
 * Loads the configuration setting for unit and integration tests.
 * @param opts - Test config options
 * @param opts.sharded - Whether to load the sharded test configuration.
 * @returns The configuration for tests.
 */
export async function loadTestConfig(opts?: { sharded?: boolean }): Promise<ServerConfig> {
  const config = await loadConfig(
    opts?.sharded ? 'file:medplum.config.json,file:medplum-sharded.config.json' : 'file:medplum.config.json'
  );
  config.binaryStorage = 'file:' + mkdtempSync(join(tmpdir(), 'medplum-temp-storage'));
  config.allowedOrigins = undefined;
  config.database.host = process.env['POSTGRES_HOST'] ?? 'localhost';
  config.database.port = process.env['POSTGRES_PORT'] ? Number.parseInt(process.env['POSTGRES_PORT'], 10) : 5432;
  config.database.dbname = 'medplum_test';
  config.database.runMigrations = false;
  config.database.disableRunPostDeployMigrations = true;
  config.readonlyDatabase = {
    ...config.database,
    username: 'medplum_test_readonly',
    password: 'medplum_test_readonly',
  };
  config.redis.db = 7; // Select logical DB `7` so we don't collide with existing dev Redis cache.
  // leave cacheRedis on the default DB
  config.rateLimitRedis = {
    ...config.redis,
    db: 8,
  };
  config.pubSubRedis = {
    ...config.redis,
    db: 9,
  };
  config.backgroundJobsRedis = {
    ...config.redis,
    db: 10,
  };
  config.approvedSenderEmails = 'no-reply@example.com';
  config.emailProvider = 'none';
  config.logLevel = 'error';
  config.rateLimitsEnabled = true;
  config.defaultRateLimit = -1; // Disable rate limiter by default in tests
  config.defaultSuperAdminClientId = randomUUID();
  config.defaultSuperAdminClientSecret = randomUUID();
  config.mtlsCertHeader = 'x-mtls-cert';

  if (opts?.sharded) {
    if (!config.shards) {
      throw new Error('Sharded configuration requires shards');
    }

    for (const shardConfig of Object.values(config.shards)) {
      // Mirror the main database's dev → test rename, e.g. medplum_shard_1 → medplum_test_shard_1
      const dbname = shardConfig.database.dbname;
      if (!dbname?.startsWith('medplum_')) {
        throw new Error(`Cannot derive test database name for shard ${shardConfig.id} from dbname: ${dbname}`);
      }
      shardConfig.database.dbname = 'medplum_test_' + dbname.slice('medplum_'.length);
      shardConfig.database.host = process.env['POSTGRES_HOST'] ?? 'localhost';
      shardConfig.database.port = process.env['POSTGRES_PORT']
        ? Number.parseInt(process.env['POSTGRES_PORT'], 10)
        : 5432;
      shardConfig.database.runMigrations = false;
      shardConfig.database.disableRunPostDeployMigrations = true;
      shardConfig.readonlyDatabase = {
        ...shardConfig.database,
        username: 'medplum_test_readonly',
        password: 'medplum_test_readonly',
      };
    }
  }
  return config;
}

// TODO: implement remaining handlers
