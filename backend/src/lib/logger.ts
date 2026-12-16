import pino from "pino";
import { env } from "../config/env";

export const REDACT_PATHS = [
  "password",
  "passwordHash",
  "currentPassword",
  "newPassword",
  "token",
  "accessToken",
  "refreshToken",
  "access_token",
  "authorization",
  "cookie",
  "set-cookie",
  "secret",
  "apiKey",
  "x-api-key",
  "google_key",
  "payload",
  "mfaSecret",
  "mfaCode",
  "mfaRecoveryCodes",
  "email",
  "phone",
  "phoneRaw",
  "normalisedPhone",
  "*.password",
  "*.passwordHash",
  "*.token",
  "*.secret",
  "*.apiKey",
  "*.phone",
  "*.phoneRaw",
  "*.normalisedPhone",
  "*.altPhoneRaw",
  "*.altNormalisedPhone",
  "*.email",
  "*.payload",
  "*.mfaSecret",
  "req.headers.cookie",
  "req.headers.authorization",
  "req.headers['x-api-key']",
  "res.headers['set-cookie']",
];

export const logger = pino({
  level: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL,
  redact: {
    paths: REDACT_PATHS,
    censor: "[REDACTED]",
  },
  ...(env.NODE_ENV === "development"
    ? {
        transport: {
          target: "pino-pretty",
          options: {
            colorize: true,
            ignore: "pid,hostname",
            translateTime: "SYS:HH:MM:ss.l",
          },
        },
      }
    : {}),
});

export type Logger = typeof logger;
