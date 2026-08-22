import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { ImapFlow, type FetchMessageObject, type ListResponse, type MessageAddressObject, type MessageStructureObject } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import sanitizeHtml from "sanitize-html";
import { getServerConfig } from "./config";
import { closeStandaloneImap, connectImap, withImap } from "./imap-pool";
import { logger } from "./logger";
import { parseMailAuthentication } from "./mail-auth";
import type { MailSession } from "./session";
import { sendWithSmtp } from "./smtp-pool";

const ARCHIVE_NAMES = ["Archive", "Archives", "INBOX.Archive", "INBOX/Archive", "보관함"];
const DRAFT_NAMES = ["Drafts", "Draft", "INBOX.Drafts", "INBOX/Drafts", "임시보관함"];
const JUNK_NAMES = ["Junk", "Spam", "INBOX.Junk", "INBOX/Junk", "스팸", "스팸함"];
const SENT_NAMES = ["Sent", "Sent Messages", "Sent Mail", "INBOX.Sent", "INBOX/Sent", "보낸편지함"];
const TRASH_NAMES = ["Trash", "INBOX.Trash", "INBOX/Trash", "휴지통"];
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const SPECIAL_MAILBOXES = [
  { specialUse: "\\Archive" as const, candidates: ARCHIVE_NAMES, fallback: "Archive" },
  { specialUse: "\\Drafts" as const, candidates: DRAFT_NAMES, fallback: "Drafts" },
  { specialUse: "\\Junk" as const, candidates: JUNK_NAMES, fallback: "Junk" },
  { specialUse: "\\Sent" as const, candidates: SENT_NAMES, fallback: "Sent" },
  { specialUse: "\\Trash" as const, candidates: TRASH_NAMES, fallback: "Trash" },
];

export type MessageAction = "read" | "unread" | "star" | "unstar" | "delete" | "archive" | "spam" | "restore" | "deletePermanent";
type UndoMovePayload = { account: string; source: string; destination: string; uids: number[]; expiresAt: number };

export type StoredAttachmentReference = {
  folder: string;
  uid: number;
  part: string;
  filename: string;
  contentType: string;
  size?: number;
};

export type UploadedAttachment = {
  filename: string;
  contentType: string;
  content: Buffer;
};

export type OutgoingMessageInput = {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  text?: string;
  html?: string;
  inReplyTo?: string;
  references?: string[];
  attachments?: UploadedAttachment[];
  attachmentRefs?: StoredAttachmentReference[];
  draft?: { folder: string; uid: number };
};

function withoutBccHeader(rawMessage: Buffer) {
  const crlfSeparator = rawMessage.indexOf(Buffer.from("\r\n\r\n"));
  const lfSeparator = rawMessage.indexOf(Buffer.from("\n\n"));
  const separatorIndex = crlfSeparator >= 0 ? crlfSeparator : lfSeparator;
  if (separatorIndex < 0) return rawMessage;
  const newline = crlfSeparator >= 0 ? "\r\n" : "\n";
  const separatorSize = newline.length * 2;
  const lines = rawMessage.subarray(0, separatorIndex).toString("utf8").split(newline);
  const kept: string[] = [];
  let skipping = false;
  for (const line of lines) {
    if (/^bcc:/i.test(line)) {
      skipping = true;
      continue;
    }
    if (skipping && /^[ \t]/.test(line)) continue;
    skipping = false;
    kept.push(line);
  }
  return Buffer.concat([Buffer.from(`${kept.join(newline)}${newline}${newline}`, "utf8"), rawMessage.subarray(separatorIndex + separatorSize)]);
}

function attachmentNodes(node?: MessageStructureObject): MessageStructureObject[] {
  if (!node) return [];
  const children = node.childNodes?.flatMap((child) => attachmentNodes(child)) ?? [];
  const disposition = node.disposition?.toLowerCase();
  const filename = node.dispositionParameters?.filename ?? node.parameters?.name;
  return node.part && (disposition === "attachment" || disposition === "inline" || Boolean(filename)) ? [node, ...children] : children;
}

const mailColor = /^(?:#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]{1,24})(?:\s*!important)?$/i;
const mailLength = /^(?:auto|0|-?\d+(?:\.\d+)?(?:px|pt|em|rem|%|vh|vw))(?:\s*!important)?$/i;
const mailBorder = /^(?:none|0|\d+(?:\.\d+)?(?:px|pt)\s+(?:solid|dashed|dotted|double)\s+(?:#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]{1,24}))(?:\s*!important)?$/i;

function sanitizeRichMailBody(value: string) {
  return sanitizeHtml(value, {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat(["center", "font", "img", "table", "thead", "tbody", "tfoot", "tr", "th", "td"]),
    allowedAttributes: {
      "*": ["align", "dir", "style"],
      a: ["href", "title", "target", "rel"],
      font: ["color", "face", "size"],
      img: ["src", "alt", "title", "width", "height", "loading", "referrerpolicy"],
      table: ["width", "height", "border", "cellpadding", "cellspacing", "bgcolor"],
      td: ["width", "height", "colspan", "rowspan", "bgcolor", "valign"],
      th: ["width", "height", "colspan", "rowspan", "bgcolor", "valign"],
    },
    allowedSchemes: ["http", "https", "mailto", "data"],
    allowedSchemesByTag: { img: ["http", "https", "data"] },
    allowedStyles: {
      "*": {
        color: [mailColor],
        "background-color": [mailColor],
        width: [mailLength],
        "min-width": [mailLength],
        "max-width": [mailLength],
        height: [mailLength],
        "min-height": [mailLength],
        "max-height": [mailLength],
        margin: [/^[\d\s.%a-z-]+(?:\s*!important)?$/i],
        "margin-top": [mailLength],
        "margin-right": [mailLength],
        "margin-bottom": [mailLength],
        "margin-left": [mailLength],
        padding: [/^[\d\s.%a-z-]+(?:\s*!important)?$/i],
        "padding-top": [mailLength],
        "padding-right": [mailLength],
        "padding-bottom": [mailLength],
        "padding-left": [mailLength],
        "font-size": [mailLength],
        "font-family": [/^[\w\s,"'-]{1,120}(?:\s*!important)?$/],
        "font-weight": [/^(?:normal|bold|[1-9]00)(?:\s*!important)?$/i],
        "font-style": [/^(?:normal|italic|oblique)(?:\s*!important)?$/i],
        "line-height": [/^(?:normal|\d+(?:\.\d+)?(?:px|pt|em|rem|%)?)(?:\s*!important)?$/i],
        "letter-spacing": [mailLength],
        "text-align": [/^(?:left|right|center|justify)(?:\s*!important)?$/i],
        "text-decoration": [/^(?:none|underline|line-through)(?:\s*!important)?$/i],
        "vertical-align": [/^(?:baseline|middle|top|bottom|text-top|text-bottom)(?:\s*!important)?$/i],
        display: [/^(?:none|block|inline|inline-block|table|table-row|table-cell)(?:\s*!important)?$/i],
        "border-collapse": [/^(?:collapse|separate)(?:\s*!important)?$/i],
        "border-spacing": [/^[\d\s.%a-z-]+(?:\s*!important)?$/i],
        border: [mailBorder],
        "border-top": [mailBorder],
        "border-right": [mailBorder],
        "border-bottom": [mailBorder],
        "border-left": [mailBorder],
        "border-radius": [mailLength],
        "white-space": [/^(?:normal|nowrap|pre|pre-wrap|pre-line)(?:\s*!important)?$/i],
      },
    },
    transformTags: {
      a: (_tagName, attributes) => ({ tagName: "a", attribs: { ...attributes, target: "_blank", rel: "noopener noreferrer" } }),
      img: (_tagName, attributes) => ({ tagName: "img", attribs: { ...attributes, loading: "lazy", referrerpolicy: "no-referrer" } }),
    },
    disallowedTagsMode: "discard",
  });
}

function sanitizeRichMailHtml(value: string) {
  const body = sanitizeRichMailBody(value);
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src http: https: data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'"><style>html{color-scheme:light}body{margin:0;padding:20px;background:#fff;color:#202124;font:14px/1.6 Arial,sans-serif;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}a{color:#1769d2}</style></head><body>${body}</body></html>`;
}

function addressText(value: { text?: string } | Array<{ text?: string }> | undefined) {
  return Array.isArray(value) ? value.map((item) => item.text ?? "").filter(Boolean).join(", ") : value?.text ?? "";
}

function addressValues(value: { value?: Array<{ address?: string }> } | Array<{ value?: Array<{ address?: string }> }> | undefined) {
  const values = Array.isArray(value) ? value.flatMap((item) => item.value ?? []) : value?.value ?? [];
  return values.map((item) => item.address ?? "").filter(Boolean);
}

function findSpecialMailbox(
  folders: ListResponse[],
  specialUse: "\\Archive" | "\\Drafts" | "\\Junk" | "\\Sent" | "\\Trash",
  candidates: string[],
) {
  const special = folders.find((folder) => folder.specialUse?.toLowerCase() === specialUse.toLowerCase());
  if (special) return special.path;
  const candidateSet = new Set(candidates.map((value) => value.toLowerCase()));
  const named = folders.find((folder) => candidateSet.has(folder.path.toLowerCase()) || candidateSet.has(folder.name.toLowerCase()));
  return named?.path;
}

function normalizeThreadSubject(value: string) {
  return value.replace(/^\s*(?:(?:re|fw|fwd|답장|전달)\s*:\s*)+/i, "").trim().toLowerCase();
}

function messageSummary(message: FetchMessageObject) {
  const from = message.envelope?.from?.[0];
  const subject = message.envelope?.subject ?? "(No subject)";
  return {
    uid: message.uid,
    sender: from?.name ?? from?.address ?? "Unknown sender",
    email: from?.address ?? "",
    subject,
    receivedAt: message.internalDate ?? message.envelope?.date ?? null,
    unread: !message.flags?.has("\\Seen"),
    starred: message.flags?.has("\\Flagged") ?? false,
    messageId: message.envelope?.messageId ?? null,
    inReplyTo: message.envelope?.inReplyTo ?? null,
    threadSubject: normalizeThreadSubject(subject),
  };
}

function contactAddresses(values: Array<MessageAddressObject[] | undefined>) {
  return values.flatMap((items) => items ?? []).filter((item): item is MessageAddressObject & { address: string } => Boolean(item.address));
}

async function resolveSpecialMailbox(
  client: ImapFlow,
  specialUse: "\\Archive" | "\\Drafts" | "\\Junk" | "\\Sent" | "\\Trash",
  candidates: string[],
  fallback: string,
) {
  const folders = await client.list();
  const existing = findSpecialMailbox(folders, specialUse, candidates);
  if (existing) return existing;
  await client.mailboxCreate(fallback);
  return fallback;
}

async function resolveInbox(client: ImapFlow) {
  const folders = await client.list();
  const inbox = folders.find((folder) => folder.specialUse?.toLowerCase() === "\\inbox" || folder.path.toUpperCase() === "INBOX");
  if (!inbox) throw new Error("The Inbox mailbox is not available");
  return inbox.path;
}

function signUndoMove(session: MailSession, payload: Omit<UndoMovePayload, "account" | "expiresAt">) {
  const encoded = Buffer.from(JSON.stringify({ ...payload, account: session.email, expiresAt: Date.now() + 30_000 }), "utf8").toString("base64url");
  const signature = createHmac("sha256", getServerConfig().SESSION_SECRET).update(`relay:undo:v1:${encoded}`).digest("base64url");
  return `${encoded}.${signature}`;
}

function verifyUndoMove(session: MailSession, token: string): UndoMovePayload {
  const [encoded, supplied] = token.split(".");
  if (!encoded || !supplied) throw new Error("Invalid undo token");
  const expected = createHmac("sha256", getServerConfig().SESSION_SECRET).update(`relay:undo:v1:${encoded}`).digest();
  const suppliedBuffer = Buffer.from(supplied, "base64url");
  if (suppliedBuffer.length !== expected.length || !timingSafeEqual(suppliedBuffer, expected)) throw new Error("Invalid undo token");
  const value = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<UndoMovePayload>;
  const validUids = Array.isArray(value.uids) && value.uids.length > 0 && value.uids.length <= 100 && value.uids.every((uid) => Number.isInteger(uid) && uid > 0);
  if (value.account !== session.email || typeof value.source !== "string" || !value.source || typeof value.destination !== "string" || !value.destination || !validUids || typeof value.expiresAt !== "number" || value.expiresAt < Date.now()) {
    throw new Error("Invalid or expired undo token");
  }
  return value as UndoMovePayload;
}

export async function listFolders(session: MailSession, includeStatus = true) {
  return withImap(session, async (client) => {
    const listOptions = includeStatus ? { statusQuery: { messages: true, unseen: true } } as const : undefined;
    let folders = await client.list(listOptions);
    const missingMailboxes = SPECIAL_MAILBOXES.filter((mailbox) => !findSpecialMailbox(folders, mailbox.specialUse, mailbox.candidates));

    if (missingMailboxes.length) {
      for (const mailbox of missingMailboxes) {
        try {
          await client.mailboxCreate(mailbox.fallback);
        } catch (error) {
          logger.warn({ error, event: "mailbox_ensure_failed", mailbox: mailbox.fallback, account: session.email }, "Could not ensure special mailbox");
        }
      }
      folders = await client.list(listOptions);
    }

    return folders
      .filter((folder) => !folder.flags.has("\\Noselect"))
      .map((folder) => ({ path: folder.path, name: folder.name, specialUse: folder.specialUse ?? null, total: folder.status?.messages ?? 0, unread: folder.status?.unseen ?? 0 }));
  });
}

export async function listMessages(session: MailSession, folder: string, page: number, limit: number, search?: string) {
  return withImap(session, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const mailbox = client.mailbox;
      if (!mailbox || mailbox.exists === 0) return { messages: [], total: 0 };
      const searchResult = search ? await client.search({ text: search }, { uid: true }) : null;
      if (search && searchResult === false) throw new Error("IMAP search failed");
      const searched = searchResult === false ? null : searchResult;
      const total = searched?.length ?? mailbox.exists;
      const offset = (page - 1) * limit;
      if (offset >= total) return { messages: [], total };

      let range: string | number[];
      let useUid = false;
      if (searched) {
        range = searched.slice(Math.max(0, total - offset - limit), total - offset);
        useUid = true;
      } else {
        const end = mailbox.exists - offset;
        const start = Math.max(1, end - limit + 1);
        range = `${start}:${end}`;
      }

      const items = [];
      for await (const message of client.fetch(range, { uid: true, flags: true, envelope: true, internalDate: true }, { uid: useUid })) {
        items.push(messageSummary(message));
      }
      return { messages: items.reverse(), total };
    } finally {
      lock.release();
    }
  }, "list_messages");
}

export async function listThreadMessages(session: MailSession, folder: string, uid: number) {
  return withImap(session, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const target = await client.fetchOne(uid, { uid: true, flags: true, envelope: true, internalDate: true }, { uid: true });
      if (!target) return [];
      const targetSummary = messageSummary(target);
      if (!targetSummary.threadSubject || targetSummary.threadSubject === "(no subject)") return [targetSummary];
      const matches = await client.search({ subject: targetSummary.threadSubject }, { uid: true });
      if (!matches || !matches.length) return [targetSummary];
      const candidates = matches.slice(-100);
      const items: ReturnType<typeof messageSummary>[] = [];
      for await (const message of client.fetch(candidates, { uid: true, flags: true, envelope: true, internalDate: true }, { uid: true })) {
        const summary = messageSummary(message);
        if (summary.threadSubject === targetSummary.threadSubject) items.push(summary);
      }
      return items.sort((left, right) => new Date(left.receivedAt ?? 0).getTime() - new Date(right.receivedAt ?? 0).getTime()).slice(-30);
    } finally {
      lock.release();
    }
  }, "list_thread_messages");
}

export async function listRecentContacts(session: MailSession, limit = 100) {
  return withImap(session, async (client) => {
    const folders = await client.list();
    const inbox = folders.find((folder) => folder.path.toUpperCase() === "INBOX" || folder.specialUse?.toLowerCase() === "\\inbox")?.path;
    const sent = findSpecialMailbox(folders, "\\Sent", SENT_NAMES);
    const contacts = new Map<string, { name: string; email: string; seenAt: number }>();
    const ownAddress = session.email.toLowerCase();

    for (const path of [...new Set([inbox, sent].filter((value): value is string => Boolean(value)))]) {
      const lock = await client.getMailboxLock(path, { readOnly: true });
      try {
        const mailbox = client.mailbox;
        if (!mailbox || !mailbox.exists) continue;
        const end = mailbox.exists;
        const start = Math.max(1, end - 74);
        for await (const message of client.fetch(`${start}:${end}`, { envelope: true, internalDate: true })) {
          const addresses = contactAddresses([
            message.envelope?.from,
            message.envelope?.replyTo,
            message.envelope?.to,
            message.envelope?.cc,
          ]);
          const seenAt = new Date(message.internalDate ?? message.envelope?.date ?? 0).getTime();
          for (const address of addresses) {
            const email = address.address.trim();
            const key = email.toLowerCase();
            if (!key || key === ownAddress) continue;
            const previous = contacts.get(key);
            if (!previous || seenAt >= previous.seenAt) contacts.set(key, { name: address.name?.trim() ?? "", email, seenAt });
          }
        }
      } finally {
        lock.release();
      }
    }

    return [...contacts.values()]
      .sort((left, right) => right.seenAt - left.seenAt)
      .slice(0, limit)
      .map(({ name, email }) => ({ name, email }));
  }, "list_recent_contacts");
}

export async function getMailboxQuota(session: MailSession) {
  return withImap(session, async (client) => {
    const quota = await client.getQuota("INBOX");
    if (!quota) return null;

    // ImapFlow 1.0.x declares `used` in its types, but some releases return
    // `usage` at runtime. Normalize both shapes so Dovecot QUOTA works across
    // those releases. The runtime also uses `message` for the MESSAGE resource.
    const runtimeQuota = quota as typeof quota & {
      storage?: { used?: number; usage?: number; limit?: number };
      message?: { used?: number; usage?: number; limit?: number };
      messages?: { used?: number; usage?: number; limit?: number };
    };
    const normalizeResource = (resource?: { used?: number; usage?: number; limit?: number }) => {
      const used = resource?.used ?? resource?.usage;
      const limit = resource?.limit;
      return Number.isFinite(used) && Number.isFinite(limit) ? { used: used as number, limit: limit as number } : undefined;
    };

    return {
      path: quota.path,
      storage: normalizeResource(runtimeQuota.storage),
      messages: normalizeResource(runtimeQuota.messages ?? runtimeQuota.message),
    };
  }, "get_mailbox_quota");
}

export async function getMessage(session: MailSession, folder: string, uid: number) {
  return withImap(session, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const message = await client.fetchOne(uid, { source: true, bodyStructure: true }, { uid: true });
      if (!message || !message.source) return null;
      const parsed = await simpleParser(message.source);
      const nodes = attachmentNodes(message.bodyStructure);
      const html = typeof parsed.html === "string" ? sanitizeRichMailBody(parsed.html) : null;
      const references = Array.isArray(parsed.references) ? parsed.references : parsed.references ? [parsed.references] : [];
      const config = getServerConfig();
      const trustedAuthServerId = config.MAIL_AUTH_AUTHSERV_ID?.trim() || config.IMAP_HOST;
      return {
        uid,
        subject: parsed.subject ?? "(No subject)",
        from: addressText(parsed.from),
        to: addressText(parsed.to),
        cc: addressText(parsed.cc),
        date: parsed.date ?? null,
        text: parsed.text ?? "",
        html,
        hasHtml: typeof parsed.html === "string",
        messageId: parsed.messageId ?? null,
        inReplyTo: parsed.inReplyTo ?? null,
        references,
        fromAddresses: addressValues(parsed.from),
        replyToAddresses: addressValues(parsed.replyTo),
        toAddresses: addressValues(parsed.to),
        ccAddresses: addressValues(parsed.cc),
        bccAddresses: addressValues(parsed.bcc),
        authentication: parseMailAuthentication(parsed.headers, trustedAuthServerId),
        attachments: parsed.attachments.map((item, index) => ({ index, part: nodes[index]?.part ?? null, filename: item.filename ?? `attachment-${index + 1}`, contentType: item.contentType, size: item.size, contentId: item.cid })),
      };
    } finally {
      lock.release();
    }
  });
}

export async function getRichMessageHtml(session: MailSession, folder: string, uid: number) {
  return withImap(session, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const message = await client.fetchOne(uid, { source: true }, { uid: true });
      if (!message || !message.source) return null;
      const parsed = await simpleParser(message.source);
      return typeof parsed.html === "string" ? sanitizeRichMailHtml(parsed.html) : null;
    } finally {
      lock.release();
    }
  });
}

export async function updateMessages(session: MailSession, folder: string, uids: number[], action: MessageAction) {
  if (!uids.length) throw new Error("At least one message is required");
  return withImap(session, async (client) => {
    if (action === "deletePermanent") {
      const folders = await client.list();
      const mailbox = folders.find((item) => item.path === folder);
      const trashNames = new Set(TRASH_NAMES.map((value) => value.toLowerCase()));
      const isTrash = mailbox?.specialUse?.toLowerCase() === "\\trash"
        || Boolean(mailbox && (trashNames.has(mailbox.path.toLowerCase()) || trashNames.has(mailbox.name.toLowerCase())));
      if (!mailbox || !isTrash) throw new Error("Permanent deletion is only allowed in the Trash mailbox");
    }
    let target: string | undefined;
    if (action === "delete") target = await resolveSpecialMailbox(client, "\\Trash", TRASH_NAMES, "Trash");
    if (action === "archive") target = await resolveSpecialMailbox(client, "\\Archive", ARCHIVE_NAMES, "Archive");
    if (action === "spam") target = await resolveSpecialMailbox(client, "\\Junk", JUNK_NAMES, "Junk");
    if (action === "restore") target = await resolveInbox(client);
    const lock = await client.getMailboxLock(folder);
    try {
      if (action === "read") {
        await client.messageFlagsAdd(uids, ["\\Seen"], { uid: true });
        return { count: uids.length };
      }
      if (action === "unread") {
        await client.messageFlagsRemove(uids, ["\\Seen"], { uid: true });
        return { count: uids.length };
      }
      if (action === "star") {
        await client.messageFlagsAdd(uids, ["\\Flagged"], { uid: true });
        return { count: uids.length };
      }
      if (action === "unstar") {
        await client.messageFlagsRemove(uids, ["\\Flagged"], { uid: true });
        return { count: uids.length };
      }
      if (action === "deletePermanent") {
        const deleted = await client.messageDelete(uids, { uid: true });
        if (!deleted) throw new Error("IMAP permanent deletion failed");
        return { count: uids.length };
      }

      if (!target) throw new Error("The requested mailbox action has no destination");
      const moved = await client.messageMove(uids, target, { uid: true });
      if (!moved) throw new Error("IMAP move failed");
      const movedUids = moved.uidMap
        ? uids.map((uid) => moved.uidMap?.get(uid)).filter((uid): uid is number => typeof uid === "number")
        : [];
      const undoToken = movedUids.length === uids.length
        ? signUndoMove(session, { source: folder, destination: moved.destination, uids: movedUids })
        : undefined;
      return { count: uids.length, undoToken };
    } finally {
      lock.release();
    }
  });
}

export async function updateMessage(session: MailSession, folder: string, uid: number, action: MessageAction) {
  return updateMessages(session, folder, [uid], action);
}

export async function undoMessageMove(session: MailSession, token: string) {
  const payload = verifyUndoMove(session, token);
  return withImap(session, async (client) => {
    const lock = await client.getMailboxLock(payload.destination);
    try {
      const moved = await client.messageMove(payload.uids, payload.source, { uid: true });
      if (!moved) throw new Error("IMAP undo failed");
      return { count: payload.uids.length };
    } finally {
      lock.release();
    }
  });
}

export async function emptyTrash(session: MailSession, folder: string) {
  return withImap(session, async (client) => {
    const folders = await client.list();
    const mailbox = folders.find((item) => item.path === folder);
    const trashNames = new Set(TRASH_NAMES.map((value) => value.toLowerCase()));
    const isTrash = mailbox?.specialUse?.toLowerCase() === "\\trash"
      || Boolean(mailbox && (trashNames.has(mailbox.path.toLowerCase()) || trashNames.has(mailbox.name.toLowerCase())));
    if (!mailbox || !isTrash) throw new Error("Only the Trash mailbox can be emptied");

    const lock = await client.getMailboxLock(folder);
    try {
      const count = client.mailbox && client.mailbox.exists ? client.mailbox.exists : 0;
      if (!count) return { count: 0 };
      const deleted = await client.messageDelete("1:*", { uid: false });
      if (!deleted) throw new Error("IMAP trash cleanup failed");
      return { count };
    } finally {
      lock.release();
    }
  });
}

async function loadStoredAttachments(session: MailSession, references: StoredAttachmentReference[]) {
  if (!references.length) return [];
  return withImap(session, async (client) => {
    const loaded: UploadedAttachment[] = [];
    const groups = new Map<string, StoredAttachmentReference[]>();
    for (const reference of references) {
      const key = `${reference.folder}\u0000${reference.uid}`;
      groups.set(key, [...(groups.get(key) ?? []), reference]);
    }
    for (const items of groups.values()) {
      const first = items[0];
      const lock = await client.getMailboxLock(first.folder, { readOnly: true });
      try {
        const result = await client.downloadMany(String(first.uid), items.map((item) => item.part), { uid: true });
        for (const item of items) {
          const downloaded = result[item.part];
          if (!downloaded?.content) throw new Error(`Attachment part ${item.part} is not available`);
          loaded.push({ filename: downloaded.meta.filename ?? item.filename, contentType: downloaded.meta.contentType ?? item.contentType, content: downloaded.content });
        }
      } finally {
        lock.release();
      }
    }
    return loaded;
  });
}

async function compileMessage(session: MailSession, input: OutgoingMessageInput) {
  const storedAttachments = await loadStoredAttachments(session, input.attachmentRefs ?? []);
  const attachments = [...storedAttachments, ...(input.attachments ?? [])];
  const totalAttachmentBytes = attachments.reduce((sum, item) => sum + item.content.byteLength, 0);
  if (totalAttachmentBytes > MAX_ATTACHMENT_BYTES) throw new Error("Attachments exceed the 25 MB limit");
  const compiler = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
  const compiled = await compiler.sendMail({
    from: session.email,
    to: input.to.length ? input.to : undefined,
    cc: input.cc?.length ? input.cc : undefined,
    bcc: input.bcc?.length ? input.bcc : undefined,
    subject: input.subject,
    text: input.text,
    html: input.html,
    attachDataUrls: Boolean(input.html),
    inReplyTo: input.inReplyTo,
    references: input.references,
    attachments: attachments.map((item) => ({ filename: item.filename, contentType: item.contentType, content: item.content })),
  });
  if (!Buffer.isBuffer(compiled.message)) throw new Error("Failed to compile message");
  return { compiled, rawMessage: compiled.message, attachments };
}

async function deleteDraft(session: MailSession, draft?: { folder: string; uid: number }) {
  if (!draft) return;
  await withImap(session, async (client) => {
    const lock = await client.getMailboxLock(draft.folder);
    try {
      await client.messageDelete(draft.uid, { uid: true });
    } finally {
      lock.release();
    }
  });
}

export async function sendMessage(session: MailSession, input: OutgoingMessageInput) {
  const { compiled, rawMessage } = await compileMessage(session, input);
  const deliveryMessage = withoutBccHeader(rawMessage);
  const result = await sendWithSmtp(session, { envelope: compiled.envelope, raw: deliveryMessage });
  let sentSaved = false;
  let sentFolder: string | null = null;
  try {
    sentFolder = await withImap(session, async (client) => {
      const path = await resolveSpecialMailbox(client, "\\Sent", SENT_NAMES, "Sent");
      await client.append(path, rawMessage, ["\\Seen"], new Date());
      return path;
    });
    sentSaved = true;
  } catch (error) {
    logger.warn({ error, event: "sent_append_failed", account: session.email }, "Mail delivered but could not be saved to the Sent mailbox");
  }
  try {
    await deleteDraft(session, input.draft);
  } catch (error) {
    logger.warn({ error, event: "sent_draft_cleanup_failed", account: session.email }, "Mail delivered but its draft could not be removed");
  }
  return { ...result, sentSaved, sentFolder };
}

export async function saveDraft(session: MailSession, input: OutgoingMessageInput) {
  const { compiled, rawMessage, attachments } = await compileMessage(session, input);
  return withImap(session, async (client) => {
    const folder = await resolveSpecialMailbox(client, "\\Drafts", DRAFT_NAMES, "Drafts");
    const appended = await client.append(folder, rawMessage, ["\\Draft", "\\Seen"], new Date());
    let uid = appended && appended.uid ? Number(appended.uid) : null;
    if (!uid && compiled.messageId) {
      const searchLock = await client.getMailboxLock(folder, { readOnly: true });
      try {
        const matches = await client.search({ header: { "Message-ID": compiled.messageId } }, { uid: true });
        uid = matches ? matches.at(-1) ?? null : null;
      } finally {
        searchLock.release();
      }
    }
    if (!uid) throw new Error("Draft was appended without a retrievable UID");
    if (input.draft && !(input.draft.folder === folder && input.draft.uid === uid)) {
      const oldLock = await client.getMailboxLock(input.draft.folder);
      try {
        await client.messageDelete(input.draft.uid, { uid: true });
      } finally {
        oldLock.release();
      }
    }
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const saved = await client.fetchOne(uid, { bodyStructure: true }, { uid: true });
      const nodes = saved ? attachmentNodes(saved.bodyStructure) : [];
      return {
        folder,
        uid,
        attachments: attachments.map((item, index) => ({ folder, uid, part: nodes[index]?.part ?? "", filename: item.filename, contentType: item.contentType, size: item.content.byteLength })).filter((item) => item.part),
      };
    } finally {
      lock.release();
    }
  });
}

export async function removeDraft(session: MailSession, folder: string, uid: number) {
  await deleteDraft(session, { folder, uid });
}

async function openDownloadStream(session: MailSession, folder: string, uid: number, part?: string) {
  const client = await connectImap(session.username ?? session.email, session.email, session.password);
  const lock = await client.getMailboxLock(folder, { readOnly: true });
  try {
    const result = await client.download(String(uid), part, { uid: true, chunkSize: 64 * 1024 });
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      lock.release();
      void closeStandaloneImap(client);
    };
    result.content.once("end", cleanup);
    result.content.once("error", cleanup);
    result.content.once("close", cleanup);
    return result;
  } catch (error) {
    lock.release();
    await closeStandaloneImap(client);
    throw error;
  }
}

export async function openAttachmentStream(session: MailSession, folder: string, uid: number, part: string) {
  return openDownloadStream(session, folder, uid, part);
}

export async function openRawMessageStream(session: MailSession, folder: string, uid: number) {
  return openDownloadStream(session, folder, uid);
}
