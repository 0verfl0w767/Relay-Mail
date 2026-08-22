import "server-only";
import { z } from "zod";

const booleanValue = z.enum(["true", "false"]).transform((value) => value === "true");

const envSchema = z.object({
  IMAP_HOST: z.string().min(1),
  IMAP_PORT: z.coerce.number().int().positive().default(993),
  IMAP_SECURE: booleanValue.default(true),
  IMAP_TLS_REJECT_UNAUTHORIZED: booleanValue.default(true),
  IMAP_POOL_IDLE_SECONDS: z.coerce.number().int().min(30).max(1800).default(120),
  MAIL_DOMAIN: z.string().trim().min(1).regex(/^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/),
  MAIL_AUTH_AUTHSERV_ID: z.string().trim().max(253).optional(),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: booleanValue.default(false),
  SMTP_POOL_IDLE_SECONDS: z.coerce.number().int().min(30).max(1800).default(120),
  SESSION_SECRET: z.string().min(32),
  SESSION_TTL_SECONDS: z.coerce.number().int().min(300).max(86_400).default(3600),
  REDIS_URL: z.string().url().optional(),
});

export type ServerConfig = z.infer<typeof envSchema>;

let cached: ServerConfig | undefined;

export function getServerConfig(): ServerConfig {
  if (cached) return cached;
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const fields = result.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Server configuration is incomplete: ${fields}`);
  }
  cached = result.data;
  return cached;
}
