import pino from "pino";
import { logger } from "../../src/lib/logger";

type StreamHolder = Record<symbol, unknown>;

/**
 * Runs `fn` with the app's pino logger writing every line (level trace) into an array instead of stdout.
 * The logger is silent under NODE_ENV=test; this turns it on for one block and puts it back after.
 * Redaction still applies, because it happens before the line reaches the stream.
 */
export async function captureLogs(fn: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const holder = logger as unknown as StreamHolder;
  const streamSym = pino.symbols.streamSym;
  const previousStream = holder[streamSym];
  const previousLevel = logger.level;

  holder[streamSym] = { write: (line: string) => lines.push(line) };
  logger.level = "trace";
  try {
    await fn();
  } finally {
    logger.level = previousLevel;
    holder[streamSym] = previousStream;
  }
  return lines;
}
