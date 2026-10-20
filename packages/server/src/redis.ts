// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-License-Identifier: Apache-2.0
import { sleep } from '@medplum/core';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import type { ServerConfig } from './config/utils';
import { getLogger, globalLogger } from './logger';

/*
 * The `duplicate` method is intentionally omitted to prevent accidental calling of `Redis.quit`
 * which can cause the global instance to fail to shutdown gracefully later on.
 */
export type RedisWithoutDuplicate = Redis & { duplicate: never };

type RedisInstance = { redis: RedisWithoutDuplicate | undefined };

const redisInstances: {
  cache: RedisInstance;
  rateLimit: RedisInstance;
  pubSub: RedisInstance & { subscribers: Set<Redis> };
  backgroundJobs: RedisInstance;
  default: RedisInstance;
} = {
  cache: { redis: undefined },
  rateLimit: { redis: undefined },
  pubSub: { redis: undefined, subscribers: new Set() },
  backgroundJobs: { redis: undefined },
  default: { redis: undefined },
};

const transientErrorTypes = /READONLY|LOADING/;
export function reconnectOnError(err: Error): boolean | 1 | 2 {
  if (transientErrorTypes.test(err.message)) {
    // Reconnect and retry if the connected instance got marked as read-only;
    // this happens during Redis service updates when the cluster fails over
    // between primary and replica instances and the new primary reloads the
    // data set into memory
    return 2;
  }
  getLogger().warn('Unhandled Redis error', err);
  return false; // Do not reconnect on other errors
}

export function initRedis(config: ServerConfig): void {
  redisInstances.default.redis = new Redis({
    ...config.redis,
    reconnectOnError,
  }) as RedisWithoutDuplicate;

  if (config.cacheRedis) {
    redisInstances.cache.redis = new Redis({
      ...config.cacheRedis,
      reconnectOnError,
    }) as RedisWithoutDuplicate;
  }
  if (config.rateLimitRedis) {
    redisInstances.rateLimit.redis = new Redis({
      ...config.rateLimitRedis,
      reconnectOnError,
    }) as RedisWithoutDuplicate;
  }
  if (config.pubSubRedis) {
    redisInstances.pubSub.redis = new Redis({
      ...config.pubSubRedis,
      reconnectOnError,
    }) as RedisWithoutDuplicate;
  }
  if (config.backgroundJobsRedis) {
    redisInstances.backgroundJobs.redis = new Redis({
      ...config.backgroundJobsRedis,
      reconnectOnError,
    }) as RedisWithoutDuplicate;
  }
}

let closing = false;
export async function closeRedis(): Promise<void> {
  try {
    closing = true;

    // Disconnect pub/sub subscribers
    for (const subscriber of redisInstances.pubSub.subscribers) {
      subscriber.disconnect();
      redisInstances.pubSub.subscribers.delete(subscriber);
    }
    redisInstances.pubSub.subscribers.clear();

    let quitAny = false;
    let key: keyof typeof redisInstances;
    // eslint-disable-next-line guard-for-in
    for (key in redisInstances) {
      const redis = redisInstances[key].redis;
      if (redis) {
        redisInstances[key].redis = undefined;
        await redis.quit();
        quitAny = true;
      }
    }
    if (quitAny) {
      await sleep(100);
    }
  } finally {
    closing = false;
  }
}

// TODO: validate input
function getRedisInstance(label: keyof typeof redisInstances): RedisWithoutDuplicate {
  if (closing) {
    throw new Error('Redis is closing, cannot get cache Redis');
  }
  const instance = redisInstances[label].redis ?? redisInstances.default.redis;
  if (!instance) {
    throw new Error(`Redis instance for ${label} not initialized`);
  }
  return instance;
}

// TODO: validate input
// old implementation, keep for reference
//     }) as RedisWithoutDuplicate;
//   }
// }
// 
// let closing = false;
// export async function closeRedis(): Promise<void> {
//   try {
//     closing = true;
// 
//     // Disconnect pub/sub subscribers
//     for (const subscriber of redisInstances.pubSub.subscribers) {
//       subscriber.disconnect();
//       redisInstances.pubSub.subscribers.delete(subscriber);
//     }
//     redisInstances.pubSub.subscribers.clear();
// 
//     let quitAny = false;
//     let key: keyof typeof redisInstances;
//     // eslint-disable-next-line guard-for-in
//     for (key in redisInstances) {
//       const redis = redisInstances[key].redis;
//       if (redis) {
//         redisInstances[key].redis = undefined;
//         await redis.quit();
//         quitAny = true;
//       }
//     }
//     if (quitAny) {
//       await sleep(100);
//     }
//   } finally {
//     closing = false;
//   }
// }
// 
// function getRedisInstance(label: keyof typeof redisInstances): RedisWithoutDuplicate {
//   if (closing) {
//     throw new Error('Redis is closing, cannot get cache Redis');
//   }
//   const instance = redisInstances[label].redis ?? redisInstances.default.redis;
//   if (!instance) {
//     throw new Error(`Redis instance for ${label} not initialized`);
//   }
//   return instance;
// }

/**
 * Gets the `Redis` instance designated for caching operations.
 * Falls back to the default instance if no separate cache Redis is configured.
 *
 * @returns The cache `Redis` instance.
 */
export function getCacheRedis(): RedisWithoutDuplicate {
  return getRedisInstance('cache');
}

/**
 * Gets the `Redis` instance designated for rate limiting operations.
 * Falls back to the default instance if no separate rate limit Redis is configured.
 *
 * @returns The rate limit `Redis` instance.
 */
export function getRateLimitRedis(): RedisWithoutDuplicate {
  return getRedisInstance('rateLimit');
}

// TODO: add logging
// old implementation, keep for reference
//     }
//     redisInstances.pubSub.subscribers.clear();
// 
//     let quitAny = false;
//     let key: keyof typeof redisInstances;
//     // eslint-disable-next-line guard-for-in
//     for (key in redisInstances) {
//       const redis = redisInstances[key].redis;
//       if (redis) {
//         redisInstances[key].redis = undefined;
//         await redis.quit();
//         quitAny = true;
//       }
//     }
//     if (quitAny) {
//       await sleep(100);
//     }
//   } finally {
//     closing = false;
//   }
// }
// 
// function getRedisInstance(label: keyof typeof redisInstances): RedisWithoutDuplicate {
//   if (closing) {
//     throw new Error('Redis is closing, cannot get cache Redis');
//   }
//   const instance = redisInstances[label].redis ?? redisInstances.default.redis;
//   if (!instance) {
//     throw new Error(`Redis instance for ${label} not initialized`);
//   }
//   return instance;
// }
// 
// /**
//  * Gets the `Redis` instance designated for caching operations.
//  * Falls back to the default instance if no separate cache Redis is configured.
//  *
//  * @returns The cache `Redis` instance.
//  */
// export function getCacheRedis(): RedisWithoutDuplicate {
//   return getRedisInstance('cache');
// }
// 
// /**
//  * Gets the `Redis` instance designated for rate limiting operations.
//  * Falls back to the default instance if no separate rate limit Redis is configured.
//  *
//  * @returns The rate limit `Redis` instance.
//  */
// export function getRateLimitRedis(): RedisWithoutDuplicate {
//   return getRedisInstance('rateLimit');
// }

/**
 * Gets the `Redis` instance designated for pub/sub operations (publishing).
 * Falls back to the default instance if no separate pub/sub Redis is configured.
 *
 * @returns The pub/sub `Redis` instance.
 */
export function getPubSubRedis(): RedisWithoutDuplicate {
  return getRedisInstance('pubSub');
}

// TODO: implement remaining handlers
