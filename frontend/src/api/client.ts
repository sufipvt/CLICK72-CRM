import createClient from "openapi-fetch";
import type { paths } from "./schema";

export const apiClient = createClient<paths>({
  baseUrl: "/",
  credentials: "include",
  headers: {
    "X-C72-Client": "1",
  },
});

const COOKIE_SWAP_SKIP_PATHS = new Set([
  "/api/v1/me",
  "/api/v1/auth/login",
  "/api/v1/auth/mfa",
  "/api/v1/auth/logout",
  "/api/v1/auth/invitations/accept",
  "/api/v1/me/step-up",
  "/api/v1/me/password",
  "/api/v1/me/mfa/enable",
]);

type VerifySessionFn = () => Promise<boolean>;

let verifySessionCallback: VerifySessionFn | null = null;
let sessionActiveCheck: () => boolean = () => false;

const preFetchClones = new WeakMap<Request, Request>();
const retriedRequests = new WeakSet<Request>();

export function configureCookieSwapRetry(options: {
  verifySession: VerifySessionFn;
  isSessionActive: () => boolean;
}): void {
  verifySessionCallback = options.verifySession;
  sessionActiveCheck = options.isSessionActive;
}

async function readErrorCode(response: Response): Promise<string | undefined> {
  try {
    const body = (await response.clone().json()) as { error?: { code?: unknown } };
    return typeof body?.error?.code === "string" ? body.error.code : undefined;
  } catch {
    return undefined;
  }
}

apiClient.use({
  onRequest({ request }) {
    const url = new URL(request.url, window.location.origin);
    if (!COOKIE_SWAP_SKIP_PATHS.has(url.pathname) && !retriedRequests.has(request)) {
      preFetchClones.set(request, request.clone());
    }
    return request;
  },
  async onResponse({ request, response }) {
    const savedClone = preFetchClones.get(request);
    preFetchClones.delete(request);

    if (response.status !== 401 || !savedClone || retriedRequests.has(request)) {
      return response;
    }
    if (!sessionActiveCheck() || !verifySessionCallback) {
      return response;
    }

    const code = await readErrorCode(response);
    if (code !== "UNAUTHENTICATED") {
      return response;
    }

    const sessionStillValid = await verifySessionCallback();
    if (!sessionStillValid) {
      return response;
    }

    retriedRequests.add(request);
    return fetch(savedClone);
  },
});
