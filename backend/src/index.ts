import { app } from "./app";
import { env } from "./config/env";
import { db } from "./lib/db";
import { logger } from "./lib/logger";
import { closeRedis } from "./lib/redis";
import { closeAuthEmailQueue } from "./modules/auth/auth-email.queue";

const server = Bun.serve({
  port: env.PORT,
  fetch: app.fetch,
});

logger.info({ port: server.port, env: env.NODE_ENV }, "Click72 API listening");

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info({ signal }, "Shutting down Click72 API");
  try {
    await server.stop(true);
    await Promise.allSettled([db.close(), closeRedis(), closeAuthEmailQueue()]);
    logger.info("Click72 API shutdown complete");
    process.exit(0);
  } catch (err) {
    logger.error({ err }, "Error during Click72 API shutdown");
    process.exit(1);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
