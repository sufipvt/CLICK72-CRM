import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { env } from "../config/env";

export const APP_SESSION_COOKIE = "__Host-c72_sid";
export const ADMIN_SESSION_COOKIE = "__Host-c72_admin_sid";

export function isSecureCookieEnv(): boolean {
  return env.NODE_ENV === "production" || env.PUBLIC_APP_URL.startsWith("https://");
}

export function getSessionCookieName(kind: "app" | "admin" = "app"): string {
  const base = kind === "admin" ? ADMIN_SESSION_COOKIE : APP_SESSION_COOKIE;
  // Browsers reject __Host- cookies over plain HTTP localhost, so strip prefix in local HTTP dev.
  return isSecureCookieEnv() ? base : base.replace(/^__Host-/, "");
}

export function readSessionCookie(c: Context, kind: "app" | "admin" = "app"): string | undefined {
  return getCookie(c, getSessionCookieName(kind));
}

export function writeSessionCookie(c: Context, rawToken: string, maxAgeSeconds: number, kind: "app" | "admin" = "app") {
  setCookie(c, getSessionCookieName(kind), rawToken, {
    httpOnly: true,
    secure: isSecureCookieEnv(),
    sameSite: "Lax",
    path: "/",
    maxAge: maxAgeSeconds,
  });
}

export function clearSessionCookie(c: Context, kind: "app" | "admin" = "app") {
  deleteCookie(c, getSessionCookieName(kind), {
    httpOnly: true,
    secure: isSecureCookieEnv(),
    sameSite: "Lax",
    path: "/",
  });
}
