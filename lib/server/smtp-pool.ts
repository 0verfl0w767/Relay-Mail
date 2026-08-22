import "server-only";

import nodemailer, { type SendMailOptions, type Transporter } from "nodemailer";
import { getServerConfig } from "./config";
import { logger } from "./logger";
import type { MailSession } from "./session";

type SmtpEntry = {
  account: string;
  transport: Transporter;
  idleTimer?: NodeJS.Timeout;
};

declare global {
  var __relaySmtpPool: Map<string, SmtpEntry> | undefined;
}

const pool = globalThis.__relaySmtpPool ?? new Map<string, SmtpEntry>();
globalThis.__relaySmtpPool = pool;

function closeEntry(sessionId: string, entry: SmtpEntry, event: string) {
  if (pool.get(sessionId) !== entry) return;
  pool.delete(sessionId);
  if (entry.idleTimer) clearTimeout(entry.idleTimer);
  entry.transport.close();
  logger.debug({ event, account: entry.account }, "Closed pooled SMTP connection");
}

function scheduleIdleClose(sessionId: string, entry: SmtpEntry) {
  if (entry.idleTimer) clearTimeout(entry.idleTimer);
  entry.idleTimer = setTimeout(() => closeEntry(sessionId, entry, "smtp_pool_idle_close"), getServerConfig().SMTP_POOL_IDLE_SECONDS * 1000);
  entry.idleTimer.unref();
}

function createEntry(session: MailSession) {
  const config = getServerConfig();
  const transport = nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURE,
    requireTLS: !config.SMTP_SECURE,
    auth: { user: session.username ?? session.email, pass: session.password },
    pool: true,
    maxConnections: 1,
    maxMessages: 50,
  });
  const entry: SmtpEntry = { account: session.email, transport };
  pool.set(session.id, entry);
  logger.debug({ event: "smtp_pool_connect", account: session.email }, "Created pooled SMTP transport");
  return entry;
}

export async function sendWithSmtp(session: MailSession, message: SendMailOptions) {
  let entry = pool.get(session.id) ?? createEntry(session);
  if (entry.idleTimer) clearTimeout(entry.idleTimer);
  const startedAt = Date.now();
  try {
    const result = await entry.transport.sendMail(message);
    logger.info({ event: "smtp_send_timing", account: session.email, durationMs: Date.now() - startedAt }, "SMTP message sent");
    scheduleIdleClose(session.id, entry);
    return result;
  } catch (error) {
    logger.warn({ error, event: "smtp_send_failed", account: session.email, durationMs: Date.now() - startedAt }, "SMTP message failed");
    closeEntry(session.id, entry, "smtp_pool_error_close");
    throw error;
  }
}

export async function verifySmtp(session: MailSession) {
  const entry = pool.get(session.id) ?? createEntry(session);
  if (entry.idleTimer) clearTimeout(entry.idleTimer);
  const startedAt = Date.now();
  try {
    await entry.transport.verify();
    scheduleIdleClose(session.id, entry);
    return Date.now() - startedAt;
  } catch (error) {
    closeEntry(session.id, entry, "smtp_pool_verify_error_close");
    throw error;
  }
}

export async function closeSmtpConnection(sessionId: string) {
  const entry = pool.get(sessionId);
  if (entry) closeEntry(sessionId, entry, "smtp_pool_logout_close");
}
