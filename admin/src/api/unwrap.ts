import { ApiHttpError } from "@/lib/api-error";

export function parseRetryAfterHeader(response: Response): number | undefined {
  const raw = response.headers.get("Retry-After");
  if (!raw) return undefined;

  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds);
  }

  const targetMs = Date.parse(raw);
  if (!Number.isNaN(targetMs)) {
    return Math.max(0, Math.ceil((targetMs - Date.now()) / 1000));
  }

  return undefined;
}

export function unwrap<T>(result: { data?: T; error?: unknown; response: Response }): T {
  if (!result.response.ok || result.error !== undefined) {
    throw new ApiHttpError(result.response.status, result.error, parseRetryAfterHeader(result.response));
  }
  return result.data as T;
}
