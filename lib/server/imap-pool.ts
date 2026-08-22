import "server-only";

import { ImapFlow } from "imapflow";
import { getServerConfig } from "./config";
import { logger } from "./logger";
import type { MailSession } from "./session";

type PoolEntry = {
  client: ImapFlow | null;
  tail: Promise<void>;
  pending: number;
  listeners: Set<(event: ImapMailboxEvent) => void>;
  eventFolder?: string;
  idleTimer?: NodeJS.Timeout;
  account: string;
};

export type ImapMailboxEvent = {
  type: "exists" | "expunge" | "flags";
  folder: string;
  count?: number;
  previousCount?: number;
  uid?: number;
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
  if (entry.pending > 0 || entry.listeners.size > 0 || pool.get(sessionId) !== entry) return;
  entry.idleTimer = setTimeout(() => {
    if (entry.pending > 0 || entry.listeners.size > 0 || pool.get(sessionId) !== entry) return;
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
  const entry: PoolEntry = { account, client, tail: Promise.resolve(), pending: 0, listeners: new Set() };
  if (client) wireClient(entry, client);
  return entry;
}

function publish(entry: PoolEntry, event: ImapMailboxEvent) {
  for (const listener of entry.listeners) {
    try {
      listener(event);
    } catch (error) {
      logger.warn({ error, event: "imap_event_listener_failed", account: entry.account }, "IMAP event listener failed");
    }
  }
}

function wireClient(entry: PoolEntry, client: ImapFlow) {
  client.on("exists", (event) => publish(entry, { type: "exists", folder: event.path, count: event.count, previousCount: event.prevCount }));
  client.on("expunge", (event) => publish(entry, { type: "expunge", folder: event.path, uid: event.uid }));
  client.on("flags", (event) => publish(entry, { type: "flags", folder: event.path, uid: event.uid }));
}

async function ensureConnected(entry: PoolEntry, session: MailSession) {
  if (entry.client?.usable) return entry.client;
  await disconnect(entry.client);
  const client = await openClient(session);
  entry.client = client;
  wireClient(entry, client);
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

export async function withImap<T>(session: MailSession, operation: (client: ImapFlow) => Promise<T>, operationName = "operation") {
  let entry = pool.get(session.id);
  if (!entry) {
    entry = newEntry(session.email);
    pool.set(session.id, entry);
  }

  clearIdleTimer(entry);
  entry.pending += 1;
  const queuedAt = Date.now();
  const result = entry.tail.then(async () => {
    const startedAt = Date.now();
    try {
      return await operation(await ensureConnected(entry, session));
    } finally {
      const eventClient = entry.client;
      if (entry.listeners.size > 0 && entry.eventFolder && eventClient?.usable && (!eventClient.mailbox || eventClient.mailbox.path !== entry.eventFolder)) {
        try {
          await eventClient.mailboxOpen(entry.eventFolder, { readOnly: true });
        } catch (error) {
          logger.warn({ error, event: "imap_event_folder_restore_failed", account: session.email, folder: entry.eventFolder }, "Could not restore the IMAP event mailbox");
        }
      }
      logger.debug({
        event: "imap_operation_timing",
        account: session.email,
        operation: operationName,
        queueMs: startedAt - queuedAt,
        durationMs: Date.now() - startedAt,
      }, "IMAP operation completed");
    }
  });
  entry.tail = result.then(() => undefined, () => undefined);

  try {
    return await result;
  } finally {
    entry.pending -= 1;
    scheduleIdleClose(session.id, entry);
  }
}

export async function subscribeImapEvents(session: MailSession, folder: string, listener: (event: ImapMailboxEvent) => void) {
  let entry = pool.get(session.id);
  if (!entry) {
    entry = newEntry(session.email);
    pool.set(session.id, entry);
  }
  clearIdleTimer(entry);
  entry.eventFolder = folder;
  entry.listeners.add(listener);

  try {
    await withImap(session, async (client) => {
      if (!client.mailbox || client.mailbox.path !== folder) await client.mailboxOpen(folder, { readOnly: true });
    }, "event_subscribe");
  } catch (error) {
    entry.listeners.delete(listener);
    scheduleIdleClose(session.id, entry);
    throw error;
  }

  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    entry.listeners.delete(listener);
    if (entry.listeners.size === 0) entry.eventFolder = undefined;
    scheduleIdleClose(session.id, entry);
  };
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
