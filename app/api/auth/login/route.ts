import { NextResponse } from "next/server";
import { z } from "zod";
import { getServerConfig } from "@/lib/server/config";
import { closeStandaloneImap, connectImap, retainImapConnection } from "@/lib/server/imap-pool";
import { logger } from "@/lib/server/logger";
import { assertSameOrigin, checkLoginRateLimit, clientIp } from "@/lib/server/security";
import { createSession } from "@/lib/server/session";

const credentials = z.object({
  login: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(256),
});

const localPart = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+$/;

function resolveImapUsername(login: string, domain: string) {
  if (/[\u0000-\u0020\u007f]/.test(login)) {
    throw new Error("Invalid login identifier");
  }

  if (login.includes("@")) {
    const email = z.email().parse(login);
    const at = email.lastIndexOf("@");
    const emailDomain = email.slice(at + 1);
    return {
      username: emailDomain.toLowerCase() === domain.toLowerCase() ? email.slice(0, at) : email,
      email,
    };
  }

  if (!localPart.test(login) || login.startsWith(".") || login.endsWith(".") || login.includes("..")) {
    throw new Error("Invalid login identifier");
  }

  return { username: login, email: z.email().parse(`${login}@${domain}`) };
}

function imapErrorDetails(error: unknown) {
  if (typeof error !== "object" || error === null) return { authenticationFailed: false, serverResponseCode: "" };
  const value = error as { authenticationFailed?: unknown; serverResponseCode?: unknown };
  return {
    authenticationFailed: value.authenticationFailed === true,
    serverResponseCode: typeof value.serverResponseCode === "string" ? value.serverResponseCode.toUpperCase() : "",
  };
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
  } catch (error) {
    logger.warn({ error, event: "login_origin_rejected" }, "Login origin rejected");
    return NextResponse.json({ error: "요청 출처를 확인할 수 없습니다. 페이지를 새로고침해주세요." }, { status: 403 });
  }

  const ip = clientIp(request);
  try {
    checkLoginRateLimit(ip);
  } catch (error) {
    logger.warn({ error, event: "login_rate_limited", ip }, "Login rate limited");
    return NextResponse.json({ error: "로그인 시도가 너무 많습니다. 잠시 후 다시 시도해주세요." }, { status: 429 });
  }

  const parsed = credentials.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "아이디와 비밀번호를 올바르게 입력해주세요." }, { status: 400 });
  }

  let config: ReturnType<typeof getServerConfig>;
  try {
    config = getServerConfig();
  } catch (error) {
    logger.error({ error, event: "login_config_invalid" }, "Login configuration invalid");
    return NextResponse.json({ error: "Webmail 서버 설정이 완료되지 않았습니다. 관리자에게 문의해주세요." }, { status: 503 });
  }

  let identity: { username: string; email: string };
  try {
    identity = resolveImapUsername(parsed.data.login, config.MAIL_DOMAIN);
  } catch {
    return NextResponse.json({ error: "아이디 또는 이메일 주소 형식을 확인해주세요." }, { status: 400 });
  }

  let imapClient: Awaited<ReturnType<typeof connectImap>>;
  try {
    imapClient = await connectImap(identity.username, identity.email, parsed.data.password);
  } catch (error) {
    const details = imapErrorDetails(error);
    const temporarilyUnavailable = details.serverResponseCode === "UNAVAILABLE";
    const credentialsRejected = details.authenticationFailed && !temporarilyUnavailable;
    logger.warn({ error, event: credentialsRejected ? "login_credentials_rejected" : "login_imap_unavailable" }, "IMAP login failed");
    if (credentialsRejected) {
      return NextResponse.json({ error: "아이디 또는 비밀번호를 확인해주세요." }, { status: 401 });
    }
    return NextResponse.json(
      { error: temporarilyUnavailable ? "메일 서버의 인증 서비스가 일시적으로 응답하지 않습니다. 잠시 후 다시 시도해주세요." : "메일 서버에 연결할 수 없습니다. 잠시 후 다시 시도해주세요." },
      { status: temporarilyUnavailable ? 503 : 502, headers: temporarilyUnavailable ? { "Retry-After": "30" } : undefined },
    );
  }

  try {
    const session = await createSession(identity.username, identity.email, parsed.data.password);
    retainImapConnection(session, imapClient);
    return NextResponse.json({ ok: true });
  } catch (error) {
    await closeStandaloneImap(imapClient);
    logger.error({ error, event: "login_session_failure" }, "Session creation failed");
    return NextResponse.json({ error: "로그인 세션을 저장하지 못했습니다. 관리자에게 문의해주세요." }, { status: 503 });
  }
}
