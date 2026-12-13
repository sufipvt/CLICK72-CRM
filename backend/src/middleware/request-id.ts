import { createMiddleware } from "hono/factory";
import { uuidv7 } from "../lib/time";

export type AppVariables = {
  requestId: string;
};

const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

export const requestIdMiddleware = createMiddleware<{ Variables: AppVariables }>(async (c, next) => {
  const incoming = c.req.header("X-Request-Id");
  const requestId = incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : uuidv7();
  c.set("requestId", requestId);
  await next();
  c.header("X-Request-Id", requestId);
});
