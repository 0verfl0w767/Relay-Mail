export type MailAuthenticationStatus =
  | "pass"
  | "fail"
  | "softfail"
  | "neutral"
  | "none"
  | "temperror"
  | "permerror"
  | "policy"
  | "unknown";

export type MailAuthentication = {
  spf: MailAuthenticationStatus;
  dkim: MailAuthenticationStatus;
  dmarc: MailAuthenticationStatus;
  source: string | null;
};

type HeaderSource = { get(name: string): unknown };
type AuthenticationMethod = "spf" | "dkim" | "dmarc";

const supportedStatuses = new Set<MailAuthenticationStatus>([
  "pass", "fail", "softfail", "neutral", "none", "temperror", "permerror", "policy", "unknown",
]);

function headerValues(headers: HeaderSource, name: string) {
  const value = headers.get(name);
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return [];
}

function normalizeServerId(value: string) {
  return value.trim().toLowerCase().replace(/\.$/, "");
}

function authenticationServerId(value: string) {
  const match = value.match(/^\s*([a-z0-9](?:[a-z0-9.-]{0,252}[a-z0-9])?)(?:\s*\/\s*\d+)?\s*;/i);
  return match ? normalizeServerId(match[1]) : null;
}

function authenticationResult(value: string, method: AuthenticationMethod): MailAuthenticationStatus | null {
  const expression = new RegExp(`(?:^|;)\\s*${method}(?:\\s*\\/\\s*\\d+)?\\s*=\\s*([a-z]+)`, "i");
  const match = value.match(expression);
  if (!match) return null;
  const result = match[1].toLowerCase() as MailAuthenticationStatus;
  return supportedStatuses.has(result) ? result : "unknown";
}

export function parseMailAuthentication(headers: HeaderSource, trustedServerId: string): MailAuthentication {
  const trustedId = normalizeServerId(trustedServerId);
  const unknownAuthentication: MailAuthentication = { spf: "unknown", dkim: "unknown", dmarc: "unknown", source: null };
  if (!trustedId) return unknownAuthentication;

  let bestAuthentication = unknownAuthentication;
  let bestResultCount = -1;

  for (const value of headerValues(headers, "authentication-results")) {
    const serverId = authenticationServerId(value);
    if (serverId !== trustedId) continue;

    const authentication: MailAuthentication = { ...unknownAuthentication, source: serverId };
    let resultCount = 0;
    for (const method of ["spf", "dkim", "dmarc"] as const) {
      const result = authenticationResult(value, method);
      if (result) {
        authentication[method] = result;
        resultCount += 1;
      }
    }

    if (resultCount > bestResultCount) {
      bestAuthentication = authentication;
      bestResultCount = resultCount;
    }
    if (resultCount === 3) break;
  }

  return bestAuthentication;
}
