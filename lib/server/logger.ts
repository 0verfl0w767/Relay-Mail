import "server-only";
import pino from "pino";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: {
    paths: ["password", "*.password", "credentials", "*.credentials", "session", "*.session", "token", "*.token", "authorization", "*.authorization", "cookie", "*.cookie", "auth.pass", "*.auth.pass", "body.html", "body.text"],
    censor: "[REDACTED]",
  },
  base: { service: "relay-webmail" },
});
