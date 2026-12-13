import { Worker } from "bullmq";
import { env } from "./config/env";
import { db } from "./lib/db";
import { logger } from "./lib/logger";
import { closeRedis, createBullMqConnection } from "./lib/redis";

const bullConnection = createBullMqConnection();

const maintenanceWorker = new Worker(
  "maintenance",
  async (job) => {
    logger.info({ jobId: job.id, jobName: job.name }, "Processed maintenance job");
  },
  {
    connection: bullConnection,
    concurrency: 1,
  },
);

maintenanceWorker.on("failed", (job, err) => {
  logger.error({ jobId: job?.id, jobName: job?.name, err }, "Maintenance job failed");
});

const workers = [maintenanceWorker];

logger.info({ env: env.NODE_ENV, queues: workers.map((w) => w.name) }, "Click72 Worker started");

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info({ signal }, "Shutting down Click72 Worker");
  try {
    await Promise.all(workers.map((worker) => worker.close()));
    await bullConnection.quit().catch(() => bullConnection.disconnect());
    await Promise.allSettled([db.close(), closeRedis()]);
    logger.info("Click72 Worker shutdown complete");
    process.exit(0);
  } catch (err) {
    logger.error({ err }, "Error during Click72 Worker shutdown");
    process.exit(1);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
