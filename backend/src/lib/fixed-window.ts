import { redis } from "./redis";

// One counter per key: INCR, set the expiry on the first hit, return count + remaining ms (docs/04 §7).
const HIT_LUA = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local ttl = redis.call("PTTL", KEYS[1])
return { current, ttl }
`;

export interface WindowState {
  count: number;
  /** Milliseconds until the window resets; 0 when the key does not exist. */
  ttlMs: number;
}

// The client retries forever while Redis is down (maxRetriesPerRequest: null, for BullMQ), so a command
// would wait instead of failing. Counters give up after this long and the caller fails open (D-010).
const COMMAND_TIMEOUT_MS = 1_000;

async function run<T>(op: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Redis counter timed out")), COMMAND_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      (async () => {
        if (redis.status === "wait") await redis.connect();
        return op();
      })(),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Counts one event in a fixed window. Throws when Redis is unreachable; callers decide to fail open. */
export async function hitWindow(key: string, windowMs: number): Promise<WindowState> {
  const result = (await run(() => redis.eval(HIT_LUA, 1, key, String(windowMs)))) as [number, number];
  return { count: Number(result[0] ?? 1), ttlMs: Math.max(0, Number(result[1] ?? windowMs)) };
}

/** Reads a window without counting. Throws when Redis is unreachable. */
export async function peekWindow(key: string): Promise<WindowState> {
  const [raw, ttl] = await run(() => Promise.all([redis.get(key), redis.pttl(key)]));
  return { count: Number(raw ?? 0), ttlMs: Math.max(0, Number(ttl)) };
}

export async function clearWindows(...keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await run(() => redis.del(...keys));
}
