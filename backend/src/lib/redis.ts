import Redis, { type RedisOptions } from "ioredis";
import { env } from "../config/env";
import { logger } from "./logger";

const sharedOptions: RedisOptions = {
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
  lazyConnect: true,
};

export const redis = new Redis(env.REDIS_URL, sharedOptions);

redis.on("error", (err) => {
  logger.warn({ err }, "Redis client error");
});

/**
 * Creates a dedicated Redis connection for BullMQ workers/queues.
 */
export function createBullMqConnection(): Redis {
  const conn = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
  conn.on("error", (err) => {
    logger.warn({ err }, "BullMQ Redis connection error");
  });
  return conn;
}

export async function pingRedis(timeoutMs = 2000): Promise<void> {
  if (redis.status === "wait") {
    await redis.connect();
  }

  const pong = await Promise.race([
    redis.ping(),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Redis ping timed out")), timeoutMs)),
  ]);

  if (pong !== "PONG") {
    throw new Error(`Unexpected Redis PING response: ${pong}`);
  }
}

export async function closeRedis(): Promise<void> {
  if (redis.status === "end") return;
  try {
    await redis.quit();
  } catch {
    redis.disconnect();
  }
}
