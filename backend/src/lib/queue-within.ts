import { logger } from "./logger";

/**
 * Enqueues a BullMQ job after DB commit with a strict timeout cap (default 2s).
 * Never throws: if Redis is slow or unavailable, the reconciler will re-enqueue from Postgres (D-006).
 */
export async function queueWithin(
  label: string,
  meta: Record<string, unknown>,
  enqueueFn: () => Promise<unknown>,
  timeoutMs = 2000,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      enqueueFn(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`queueWithin(${label}) timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
    return true;
  } catch (err) {
    logger.warn({ err, queueLabel: label, ...meta }, "Post-commit enqueue failed; reconciler will retry");
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
