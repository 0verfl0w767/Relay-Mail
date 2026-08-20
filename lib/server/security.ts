import "server-only";
import { isIP } from "node:net";

export function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) throw new Error("Missing origin headers");
  const originUrl = new URL(origin);
  const forwardedProtocol = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const expectedProtocol = forwardedProtocol === "http" || forwardedProtocol === "https" ? `${forwardedProtocol}:` : new URL(request.url).protocol;
  if (originUrl.host !== host || originUrl.protocol !== expectedProtocol) throw new Error("Cross-origin request rejected");
}

export function clientIp(request: Request) {
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp && isIP(realIp)) return realIp;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",").map((value) => value.trim()).filter(Boolean).at(-1);
  return forwarded && isIP(forwarded) ? forwarded : "unknown";
}

const attempts = new Map<string, { count: number; resetAt: number }>();

export function checkLoginRateLimit(key: string) {
  const now = Date.now();
  if (attempts.size > 5_000) {
    for (const [storedKey, value] of attempts) {
      if (value.resetAt <= now) attempts.delete(storedKey);
    }
  }
  const current = attempts.get(key);
  if (!current || current.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + 15 * 60_000 });
    return;
  }
  if (current.count >= 8) throw new Error("Too many login attempts");
  current.count += 1;
}
