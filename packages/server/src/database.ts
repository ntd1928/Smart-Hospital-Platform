// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-License-Identifier: Apache-2.0
import { sleep } from '@medplum/core';
import type { PoolClient, PoolConfig } from 'pg';
import { Pool } from 'pg';
import * as semver from 'semver';
import type { MedplumDatabaseConfig } from './config/types';
import type { ServerConfig } from './config/utils';
import { getAllShardsExceptGlobal, GLOBAL_SHARD_ID } from './fhir/sharding';
import { globalLogger } from './logger';
import { getPostDeployVersion, getPreDeployVersion } from './migration-sql';
import {
  enforceStrictMigrationVersionChecks,
  getPendingPostDeployMigration,
  getPostDeployManifestEntry,
  getPreDeployMigration,
} from './migrations/migration-utils';
import { getPreDeployMigrationVersions, MigrationVersion } from './migrations/migration-versions';
import { getConnectionShardId, setConnectionShardId } from './sharding/connection-shard-id';
import { getServerVersion } from './util/version';

export const DatabaseMode = {
  READER: 'reader',
  WRITER: 'writer',
} as const;
export type DatabaseMode = (typeof DatabaseMode)[keyof typeof DatabaseMode];

type ShardPools = { pool: Pool | undefined; readonlyPool: Pool | undefined };
const globalPools: ShardPools = { pool: undefined, readonlyPool: undefined };
const shardPools: Record<string, ShardPools> = {};

export function getDatabasePool(mode: DatabaseMode, shardId: string): Pool {
  let pools: ShardPools | undefined;
  if (shardId === GLOBAL_SHARD_ID) {
    pools = globalPools;
  } else if (Object.hasOwn(shardPools, shardId)) {
    pools = shardPools[shardId];
  }

  if (!pools?.pool) {
    if (shardId === GLOBAL_SHARD_ID) {
      throw new Error('Database not setup');
    } else {
      throw new Error(`Database not set up for shard ${shardId}`);
    }
  }

  if (mode === DatabaseMode.READER && pools.readonlyPool) {
    return pools.readonlyPool;
  }

  return pools.pool;
}

export const locks = {
  migration: 1,
};

// old implementation, keep for reference
//   WRITER: 'writer',
// } as const;
// export type DatabaseMode = (typeof DatabaseMode)[keyof typeof DatabaseMode];
// 
// type ShardPools = { pool: Pool | undefined; readonlyPool: Pool | undefined };
// const globalPools: ShardPools = { pool: undefined, readonlyPool: undefined };
// const shardPools: Record<string, ShardPools> = {};
// 
// export function getDatabasePool(mode: DatabaseMode, shardId: string): Pool {
//   let pools: ShardPools | undefined;
//   if (shardId === GLOBAL_SHARD_ID) {
//     pools = globalPools;
//   } else if (Object.hasOwn(shardPools, shardId)) {
//     pools = shardPools[shardId];
//   }
// 
//   if (!pools?.pool) {
//     if (shardId === GLOBAL_SHARD_ID) {
//       throw new Error('Database not setup');
//     } else {
//       throw new Error(`Database not set up for shard ${shardId}`);
//     }
//   }
// 
//   if (mode === DatabaseMode.READER && pools.readonlyPool) {
//     return pools.readonlyPool;
//   }
// 
//   return pools.pool;
// }
// 
// export const locks = {
//   migration: 1,
// };

export async function initDatabase(serverConfig: ServerConfig): Promise<void> {
  globalPools.pool = initPool(GLOBAL_SHARD_ID, serverConfig.database, serverConfig.databaseProxyEndpoint);
  if (serverConfig.readonlyDatabase) {
    globalPools.readonlyPool = initPool(
      GLOBAL_SHARD_ID,
      serverConfig.readonlyDatabase,
      serverConfig.readonlyDatabaseProxyEndpoint
    );
  }

  const migrationPools: [shardId: string, pools: Pool][] = [];
  if (serverConfig.database.runMigrations !== false) {
    migrationPools.push([GLOBAL_SHARD_ID, globalPools.pool]);
  }

  for (const shardConfig of getAllShardsExceptGlobal()) {
    const shardPool = initPool(shardConfig.id, shardConfig.database, undefined);
    const readonlyShardPool =
      shardConfig.readonlyDatabase && initPool(shardConfig.id, shardConfig.readonlyDatabase, undefined);

    shardPools[shardConfig.id] = {
      pool: shardPool,
      readonlyPool: readonlyShardPool,
    };

    if (shardConfig.database.runMigrations !== false) {
      migrationPools.push([shardConfig.id, shardPool]);
    }
  }

  // use allSettled to not interrupt the migration process for other shards if one fails
  const migrationResults = await Promise.allSettled(
    migrationPools.map(([shardId, pool]) => runMigrations(shardId, pool))
  );
  let migrationReasonToThrow: unknown;
  for (const result of migrationResults) {
    if (result.status === 'rejected') {
      globalLogger.error('Database pre-deploy migration error', { reason: result.reason });
      // arbitrarily choose the first rejection reason to throw later
      migrationReasonToThrow ??= result.reason;
    }
  }
  if (migrationReasonToThrow) {
    throw migrationReasonToThrow;
  }
}

// old implementation, keep for reference
//   const migrationPools: [shardId: string, pools: Pool][] = [];
//   if (serverConfig.database.runMigrations !== false) {
//     migrationPools.push([GLOBAL_SHARD_ID, globalPools.pool]);
//   }
// 
//   for (const shardConfig of getAllShardsExceptGlobal()) {
//     const shardPool = initPool(shardConfig.id, shardConfig.database, undefined);
//     const readonlyShardPool =
//       shardConfig.readonlyDatabase && initPool(shardConfig.id, shardConfig.readonlyDatabase, undefined);
// 
//     shardPools[shardConfig.id] = {
//       pool: shardPool,
//       readonlyPool: readonlyShardPool,
//     };
// 
//     if (shardConfig.database.runMigrations !== false) {
//       migrationPools.push([shardConfig.id, shardPool]);
//     }
//   }
// 
//   // use allSettled to not interrupt the migration process for other shards if one fails
//   const migrationResults = await Promise.allSettled(
//     migrationPools.map(([shardId, pool]) => runMigrations(shardId, pool))
//   );
//   let migrationReasonToThrow: unknown;
//   for (const result of migrationResults) {
//     if (result.status === 'rejected') {
//       globalLogger.error('Database pre-deploy migration error', { reason: result.reason });
//       // arbitrarily choose the first rejection reason to throw later
//       migrationReasonToThrow ??= result.reason;
//     }
//   }
//   if (migrationReasonToThrow) {
//     throw migrationReasonToThrow;
//   }
// }

function initPoolConfig(
  config: MedplumDatabaseConfig,
  proxyEndpoint: string | undefined,
  applicationName = 'medplum-server'
): PoolConfig {
  const poolConfig = {
    host: config.host,
    port: config.port,
    database: config.dbname,
    user: config.username,
    password: config.password,
    application_name: applicationName,
    ssl: config.ssl,
    max: config.maxConnections ?? DEFAULT_MAX_CONNECTIONS,
    min: config.minConnections,
    idleTimeoutMillis: config.idleTimeoutMs,
    maxUses: config.maxConnectionUses,
    connectionTimeoutMillis: config.connectionTimeoutMs,
    options: config.disableConnectionConfiguration
      ? undefined
      : `-c statement_timeout=${config.queryTimeout ?? DEFAULT_STATEMENT_TIMEOUT} -c default_transaction_isolation=${DEFAULT_TRANSACTION_ISOLATION} -c idle_in_transaction_session_timeout=${DEFAULT_IDLE_IN_TRANSACTION_SESSION_TIMEOUT}`,
  };

  if (proxyEndpoint) {
    poolConfig.host = proxyEndpoint;
    // require SSL when using a proxy endpoint
    poolConfig.ssl = typeof poolConfig.ssl === 'object' ? poolConfig.ssl : {};
    poolConfig.ssl.require = true;
  }

  return poolConfig;
}

// old implementation, keep for reference
//       shardConfig.readonlyDatabase && initPool(shardConfig.id, shardConfig.readonlyDatabase, undefined);
// 
//     shardPools[shardConfig.id] = {
//       pool: shardPool,
//       readonlyPool: readonlyShardPool,
//     };
// 
//     if (shardConfig.database.runMigrations !== false) {
//       migrationPools.push([shardConfig.id, shardPool]);
//     }
//   }
// 
//   // use allSettled to not interrupt the migration process for other shards if one fails
//   const migrationResults = await Promise.allSettled(
//     migrationPools.map(([shardId, pool]) => runMigrations(shardId, pool))
//   );
//   let migrationReasonToThrow: unknown;
//   for (const result of migrationResults) {
//     if (result.status === 'rejected') {
//       globalLogger.error('Database pre-deploy migration error', { reason: result.reason });
//       // arbitrarily choose the first rejection reason to throw later
//       migrationReasonToThrow ??= result.reason;
//     }
//   }
//   if (migrationReasonToThrow) {
//     throw migrationReasonToThrow;
//   }
// }
// 
// function initPoolConfig(
//   config: MedplumDatabaseConfig,
//   proxyEndpoint: string | undefined,
//   applicationName = 'medplum-server'
// ): PoolConfig {
//   const poolConfig = {
//     host: config.host,
//     port: config.port,
//     database: config.dbname,
//     user: config.username,
//     password: config.password,
//     application_name: applicationName,
//     ssl: config.ssl,
//     max: config.maxConnections ?? DEFAULT_MAX_CONNECTIONS,
//     min: config.minConnections,
//     idleTimeoutMillis: config.idleTimeoutMs,
//     maxUses: config.maxConnectionUses,
//     connectionTimeoutMillis: config.connectionTimeoutMs,
//     options: config.disableConnectionConfiguration
//       ? undefined
//       : `-c statement_timeout=${config.queryTimeout ?? DEFAULT_STATEMENT_TIMEOUT} -c default_transaction_isolation=${DEFAULT_TRANSACTION_ISOLATION} -c idle_in_transaction_session_timeout=${DEFAULT_IDLE_IN_TRANSACTION_SESSION_TIMEOUT}`,
//   };
// 
//   if (proxyEndpoint) {
//     poolConfig.host = proxyEndpoint;
//     // require SSL when using a proxy endpoint
//     poolConfig.ssl = typeof poolConfig.ssl === 'object' ? poolConfig.ssl : {};
//     poolConfig.ssl.require = true;
//   }
// 
//   return poolConfig;
// }

function initPool(shardId: string, config: MedplumDatabaseConfig, proxyEndpoint: string | undefined): Pool {
  const pool = new Pool(initPoolConfig(config, proxyEndpoint));
  setConnectionShardId(pool, shardId);
  // 'connect' fires once per new client, before it is handed out by either connect() or query()
  pool.on('connect', (client) => setConnectionShardId(client, shardId));

  pool.on('error', (err) => {
    globalLogger.error('Database connection error', err);
  });

  return pool;
}

// TODO: validate input
/**
 * Escapes spaces and backslashes in a value embedded in libpq's `options` startup parameter.
 * @see https://www.postgresql.org/docs/current/libpq-connect.html#LIBPQ-PARAMKEYWORDS-OPTIONS
 *
 * @param value - The value to escape.
 * @returns The escaped value.
 */
export function escapePgOptionsArg(value: string): string {
  // Correctly escape *all* backslashes and spaces using string replaceAll
  // - replace all '\' with '\\'
  // - then replace all ' ' with '\ '
  return value.replaceAll('\\', '\\\\').replaceAll(' ', '\\ ');
}

// old implementation, keep for reference
//   const poolConfig = {
//     host: config.host,
//     port: config.port,
//     database: config.dbname,
//     user: config.username,
//     password: config.password,
//     application_name: applicationName,
//     ssl: config.ssl,
//     max: config.maxConnections ?? DEFAULT_MAX_CONNECTIONS,
//     min: config.minConnections,
//     idleTimeoutMillis: config.idleTimeoutMs,
//     maxUses: config.maxConnectionUses,
//     connectionTimeoutMillis: config.connectionTimeoutMs,
//     options: config.disableConnectionConfiguration
//       ? undefined
//       : `-c statement_timeout=${config.queryTimeout ?? DEFAULT_STATEMENT_TIMEOUT} -c default_transaction_isolation=${DEFAULT_TRANSACTION_ISOLATION} -c idle_in_transaction_session_timeout=${DEFAULT_IDLE_IN_TRANSACTION_SESSION_TIMEOUT}`,
//   };
// 
//   if (proxyEndpoint) {
//     poolConfig.host = proxyEndpoint;
//     // require SSL when using a proxy endpoint
//     poolConfig.ssl = typeof poolConfig.ssl === 'object' ? poolConfig.ssl : {};
//     poolConfig.ssl.require = true;
//   }
// 
//   return poolConfig;
// }
// 
// function initPool(shardId: string, config: MedplumDatabaseConfig, proxyEndpoint: string | undefined): Pool {
//   const pool = new Pool(initPoolConfig(config, proxyEndpoint));
//   setConnectionShardId(pool, shardId);
//   // 'connect' fires once per new client, before it is handed out by either connect() or query()
//   pool.on('connect', (client) => setConnectionShardId(client, shardId));
// 
//   pool.on('error', (err) => {
//     globalLogger.error('Database connection error', err);
//   });
// 
//   return pool;
// }
// 
// /**
//  * Escapes spaces and backslashes in a value embedded in libpq's `options` startup parameter.
//  * @see https://www.postgresql.org/docs/current/libpq-connect.html#LIBPQ-PARAMKEYWORDS-OPTIONS
//  *
//  * @param value - The value to escape.
//  * @returns The escaped value.
//  */
// export function escapePgOptionsArg(value: string): string {
//   // Correctly escape *all* backslashes and spaces using string replaceAll
//   // - replace all '\' with '\\'
//   // - then replace all ' ' with '\ '
//   return value.replaceAll('\\', '\\\\').replaceAll(' ', '\\ ');
// }

const DEFAULT_MAX_CONNECTIONS = 50;
const DEFAULT_STATEMENT_TIMEOUT = 60_000;
const DEFAULT_TRANSACTION_ISOLATION = escapePgOptionsArg('repeatable read');
const DEFAULT_IDLE_IN_TRANSACTION_SESSION_TIMEOUT = 30_000;

export function getDefaultStatementTimeout(config: MedplumDatabaseConfig): number | 'DEFAULT' {
  if (config.disableConnectionConfiguration) {
    return 'DEFAULT';
  }
  return config.queryTimeout ?? DEFAULT_STATEMENT_TIMEOUT;
}

/**
 * Closes every database pool. A pool that fails to close is logged rather than thrown, so the
 * remaining pools (and the rest of shutdown) still get closed.
 */
export async function closeDatabase(): Promise<void> {
  async function closePool(shardId: string, pools: ShardPools, key: keyof ShardPools): Promise<void> {
    const pool = pools[key];
    if (!pool) {
      return;
    }
    // Clear before ending: pg rejects a second end() on the same pool, so a failed pool cannot be retried
    pools[key] = undefined;
    const poolStats = {
      shardId,
      pool: key,
      totalCount: pool.totalCount,
      idleCount: pool.idleCount,
      waitingCount: pool.waitingCount,
    };
    globalLogger.info('Closing database pool', poolStats);
    try {
      await pool.end();
    } catch (err: unknown) {
      globalLogger.error('Error closing database pool', { ...poolStats, err });
    }
  }

  const allPools: [shardId: string, pools: ShardPools][] = [
    [GLOBAL_SHARD_ID, globalPools],
    ...Object.entries(shardPools),
  ];
  await Promise.allSettled(
    allPools.flatMap(([shardId, pools]) => [
      closePool(shardId, pools, 'pool'),
      closePool(shardId, pools, 'readonlyPool'),
    ])
  );
}

/**
 * Runs pre-deploy migrations against a single shard's database.
 *
 * The migration lock ID is intentionally the same constant for every shard: Postgres scopes advisory
 * locks to the current database, so shards in separate databases never contend, while two configs that
 * point at the same database (or servers mid-deploy) still serialize against each other.
 *
 * @param shardId - The shard being migrated; used for logging.
 * @param pool - The writer pool for the shard.
 * @returns A promise that resolves when the migrations have completed successfully.
 */
async function runMigrations(shardId: string, pool: Pool): Promise<void> {
  return withPoolClient(async (client) => {
    let hasLock = false;
    try {
      hasLock = await acquireAdvisoryLock(client, locks.migration);
      if (!hasLock) {
        throw new Error(`Failed to acquire migration lock for shard ${shardId}`);
      }
      await client.query(`SET statement_timeout TO 0`); // Disable timeout for migrations AFTER getting lock
      await migrate(client);
    } catch (err: unknown) {
      globalLogger.error('Database schema migration error', { shardId, err });
      throw err;
    } finally {
      if (hasLock) {
        await releaseAdvisoryLock(client, locks.migration);
      }
    }
  }, pool);
}

export async function withPoolClient<TResult>(
  callback: (client: PoolClient) => Promise<TResult>,
  pool: Pool
): Promise<TResult> {
  const client = await pool.connect();
  try {
    return await callback(client);
  } finally {
    client.release(true);
  }
}

// FIXME: check null values
type AcquireAdvisoryLockOptions = {
  maxAttempts?: number;
  retryDelayMs?: number;
};

export async function acquireAdvisoryLock(
  client: PoolClient,
  lockId: number,
  options?: AcquireAdvisoryLockOptions
): Promise<boolean> {
  const retryDelayMs = options?.retryDelayMs ?? 2000;
  const maxAttempts = options?.maxAttempts ?? 30;
  let attempts = 0;
  while (attempts < maxAttempts) {
    attempts++;
    const result = await client.query<{ pg_try_advisory_lock: boolean }>('SELECT pg_try_advisory_lock($1)', [lockId]);
    if (result.rows[0].pg_try_advisory_lock) {
      return true;
    }
    if (attempts < maxAttempts) {
      await sleep(retryDelayMs);
    }
  }

  return false;
}

// TODO: implement remaining handlers
