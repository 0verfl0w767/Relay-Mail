import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import Redis from "ioredis";
import { getServerConfig } from "./config";

const COOKIE_NAME = "relay_session";

type SessionPayload = { username?: string; email: string; password: string; createdAt: number };
export type MailSession = SessionPayload & { id: string };
type StoredSession = { iv: string; tag: string; payload: string; expiresAt: number };

declare global {
  var __relaySessionStore: Map<string, string> | undefined;
  var __relayRedis: Redis | undefined;
}

const memoryStore = globalThis.__relaySessionStore ?? new Map<string, string>();
globalThis.__relaySessionStore = memoryStore;

function redisClient() {
  const url = getServerConfig().REDIS_URL;
  if (!url && process.env.NODE_ENV === "production") throw new Error("REDIS_URL is required in production");
  if (!url) return undefined;
  globalThis.__relayRedis ??= new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 2 });
  return globalThis.__relayRedis;
}

function sessionKey(token: string) {
  return `relay:session:${createHash("sha256").update(token).digest("hex")}`;
}

function encryptionKey() {
  return createHash("sha256").update(getServerConfig().SESSION_SECRET, "utf8").digest();
}

function seal(session: SessionPayload): StoredSession {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const payload = Buffer.concat([cipher.update(JSON.stringify(session), "utf8"), cipher.final()]);
  return { iv: iv.toString("base64url"), tag: cipher.getAuthTag().toString("base64url"), payload: payload.toString("base64url"), expiresAt: Date.now() + getServerConfig().SESSION_TTL_SECONDS * 1000 };
}

function unseal(record: StoredSession): SessionPayload | null {
  if (record.expiresAt <= Date.now()) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(record.iv, "base64url"));
    decipher.setAuthTag(Buffer.from(record.tag, "base64url"));
    const plaintext = Buffer.concat([decipher.update(Buffer.from(record.payload, "base64url")), decipher.final()]);
    return JSON.parse(plaintext.toString("utf8")) as SessionPayload;
  } catch {
    return null;
  }
}

async function writeRecord(key: string, value: string, ttl: number) {
  const redis = redisClient();
  if (redis) await redis.set(key, value, "EX", ttl);
  else memoryStore.set(key, value);
}

async function readRecord(key: string) {
  const redis = redisClient();
  return redis ? redis.get(key) : memoryStore.get(key) ?? null;
}

async function deleteRecord(key: string) {
  const redis = redisClient();
  if (redis) await redis.del(key);
  else memoryStore.delete(key);
}

export async function createSession(username: string, email: string, password: string) {
  const config = getServerConfig();
  const token = randomBytes(32).toString("base64url");
  const payload = { username, email, password, createdAt: Date.now() };
  await writeRecord(sessionKey(token), JSON.stringify(seal(payload)), config.SESSION_TTL_SECONDS);
  const jar = await cookies();
  jar.set(COOKIE_NAME, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: config.SESSION_TTL_SECONDS });
  return { ...payload, id: sessionKey(token) };
}

export async function getSession(): Promise<MailSession | null> {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  if (!token) return null;
  const raw = await readRecord(sessionKey(token));
  if (!raw) return null;
  try {
    const payload = unseal(JSON.parse(raw) as StoredSession);
    if (!payload) await deleteRecord(sessionKey(token));
    return payload ? { ...payload, id: sessionKey(token) } : null;
  } catch {
    await deleteRecord(sessionKey(token));
    return null;
  }
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(COOKIE_NAME)?.value;
  const id = token ? sessionKey(token) : null;
  if (id) await deleteRecord(id);
  jar.delete(COOKIE_NAME);
  return id;
}

export async function checkSessionStore() {
  const redis = redisClient();
  if (!redis) return "memory" as const;
  const response = await redis.ping();
  if (response !== "PONG") throw new Error("Redis health check failed");
  return "redis" as const;
}
