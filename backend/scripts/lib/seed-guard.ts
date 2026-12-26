// No app imports here: these checks must run before config/env.ts is loaded or a database pool exists (D-023).

type RawEnv = Record<string, string | undefined>;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
export const SEED_PASSWORD_MIN_LENGTH = 10;

/** Why the seed must not run with this environment, or null when it may. */
export function seedRefusal(env: RawEnv): string | null {
  if (env.NODE_ENV === "production") {
    return "NODE_ENV is production. Demo data is for local and test databases only.";
  }
  if (!env.DATABASE_URL) {
    return "DATABASE_URL is not set.";
  }

  // The staff account goes through DATABASE_URL_PLATFORM (it falls back to DATABASE_URL), so both must be local.
  return (
    urlRefusal(env, "DATABASE_URL", env.DATABASE_URL) ??
    (env.DATABASE_URL_PLATFORM ? urlRefusal(env, "DATABASE_URL_PLATFORM", env.DATABASE_URL_PLATFORM) : null)
  );
}

function urlRefusal(env: RawEnv, label: string, rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return `${label} is not a valid URL.`;
  }

  const dbName = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (dbName.endsWith("_dev") || dbName.endsWith("_test")) return null;

  const isComposeDb =
    LOCAL_HOSTS.has(url.hostname) &&
    (url.port || "5432") === (env.POSTGRES_PORT || "5435") &&
    dbName === (env.POSTGRES_DB || "click72");
  if (isComposeDb) return null;

  return `Database "${dbName}" on ${url.host} is not the local docker compose database, and its name does not end in "_dev" or "_test".`;
}

export function seedPasswordProblem(password: string | undefined): string | null {
  if (!password) return "SEED_USER_PASSWORD is not set. Add it to backend/.env (see backend/.env.example).";
  if (password.length < SEED_PASSWORD_MIN_LENGTH) {
    return `SEED_USER_PASSWORD must be at least ${SEED_PASSWORD_MIN_LENGTH} characters.`;
  }
  return null;
}
