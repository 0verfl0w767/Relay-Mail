import "server-only";

import { ImapFlow } from "imapflow";
import { getServerConfig } from "./config";
import { logger } from "./logger";
import type { MailSession } from "./session";

type PoolEntry = {
  client: ImapFlow | null;
  tail: Promise<void>;
  pending: number;
  idleTimer?: NodeJS.Timeout;
  account: string;
};

declare global {
  var __relayImapPool: Map<string, PoolEntry> | undefined;
}

const pool = globalThis.__relayImapPool ?? new Map<string, PoolEntry>();
globalThis.__relayImapPool = pool;

function createClient(session: Pick<MailSession, "username" | "email" | "password">) {
  const config = getServerConfig();
  return new ImapFlow({
    host: config.IMAP_HOST,
    port: config.IMAP_PORT,
    secure: config.IMAP_SECURE,
    auth: { user: session.username ?? session.email, pass: session.password },
    tls: { rejectUnauthorized: config.IMAP_TLS_REJECT_UNAUTHORIZED },
    logger: false,
  });
}

async function openClient(session: Pick<MailSession, "username" | "email" | "password">) {
  const client = createClient(session);
  try {
    await client.connect();
    return client;
  } catch (error) {
    client.close();
    throw error;
  }
}

async function disconnect(client: ImapFlow | null) {
  if (!client) return;
  if (client.usable) {
    await client.logout().catch(() => client.close());
  } else {
    client.close();
  }
}

function clearIdleTimer(entry: PoolEntry) {
  if (!entry.idleTimer) return;
  clearTimeout(entry.idleTimer);
  entry.idleTimer = undefined;
}

function scheduleIdleClose(sessionId: string, entry: PoolEntry) {
  clearIdleTimer(entry);
  if (entry.pending > 0 || pool.get(sessionId) !== entry) return;
  entry.idleTimer = setTimeout(() => {
    if (entry.pending > 0 || pool.get(sessionId) !== entry) return;
    pool.delete(sessionId);
    entry.idleTimer = undefined;
    void entry.tail.then(async () => {
      await disconnect(entry.client);
      entry.client = null;
      logger.debug({ event: "imap_pool_idle_close", account: entry.account }, "Closed idle IMAP connection");
    });
  }, getServerConfig().IMAP_POOL_IDLE_SECONDS * 1000);
  entry.idleTimer.unref();
}

function newEntry(account: string, client: ImapFlow | null = null): PoolEntry {
  return { account, client, tail: Promise.resolve(), pending: 0 };
}

async function ensureConnected(entry: PoolEntry, session: MailSession) {
  if (entry.client?.usable) return entry.client;
  await disconnect(entry.client);
  const client = await openClient(session);
  entry.client = client;
  logger.debug({ event: "imap_pool_connect", account: session.email }, "Opened pooled IMAP connection");
  return client;
}

export async function connectImap(username: string, email: string, password: string) {
  return openClient({ username, email, password });
}

export async function closeStandaloneImap(client: ImapFlow) {
  await disconnect(client);
}

export function retainImapConnection(session: MailSession, client: ImapFlow) {
  const previous = pool.get(session.id);
  const entry = newEntry(session.email, client);
  pool.set(session.id, entry);
  scheduleIdleClose(session.id, entry);
  if (previous) {
    clearIdleTimer(previous);
    void previous.tail.then(() => disconnect(previous.client));
  }
  logger.debug({ event: "imap_pool_retain", account: session.email }, "Retained authenticated IMAP connection");
}

export async function withImap<T>(session: MailSession, operation: (client: ImapFlow) => Promise<T>) {
  let entry = pool.get(session.id);
  if (!entry) {
    entry = newEntry(session.email);
    pool.set(session.id, entry);
  }

  clearIdleTimer(entry);
  entry.pending += 1;
  const result = entry.tail.then(async () => operation(await ensureConnected(entry, session)));
  entry.tail = result.then(() => undefined, () => undefined);

  try {
    return await result;
  } finally {
    entry.pending -= 1;
    scheduleIdleClose(session.id, entry);
  }
}

export async function closeImapConnection(sessionId: string) {
  const entry = pool.get(sessionId);
  if (!entry) return;
  pool.delete(sessionId);
  clearIdleTimer(entry);
  await entry.tail;
  await disconnect(entry.client);
  entry.client = null;
  logger.debug({ event: "imap_pool_logout_close", account: entry.account }, "Closed session IMAP connection");
}
