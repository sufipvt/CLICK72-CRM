import { Worker } from "bullmq";
import { env } from "./config/env";
import { db } from "./lib/db";
import { logger } from "./lib/logger";
import { closeRedis, createBullMqConnection } from "./lib/redis";
import { AUTH_EMAIL_BACKOFF_MS, AUTH_EMAIL_QUEUE, type AuthEmailJob } from "./modules/auth/auth-email.queue";
import { processAuthEmail } from "./modules/auth/auth-email.worker";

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

// docs/06 §2: concurrency 5; retries 30 s, 2 m, 10 m (D-027).
const authEmailWorker = new Worker<AuthEmailJob>(AUTH_EMAIL_QUEUE, (job) => processAuthEmail(job.data), {
  connection: bullConnection,
  concurrency: 5,
  settings: {
    backoffStrategy: (attemptsMade) =>
      AUTH_EMAIL_BACKOFF_MS[Math.min(attemptsMade, AUTH_EMAIL_BACKOFF_MS.length) - 1] ?? AUTH_EMAIL_BACKOFF_MS[0],
  },
});

// Job data holds an encrypted token: log the id and kind only.
authEmailWorker.on("failed", (job, err) => {
  logger.error({ jobId: job?.id, kind: job?.data.kind, attemptsMade: job?.attemptsMade, err }, "Auth email job failed");
});

const workers = [maintenanceWorker, authEmailWorker];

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
