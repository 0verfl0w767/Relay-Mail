"use client";

import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type ButtonHTMLAttributes, type ClipboardEvent, type DragEvent, type FormEvent } from "react";
import {
  Archive, ArrowLeft, Bell, BellOff, Bold, Check, ChevronLeft, ChevronRight, Download, Eye, FileDown,
  Forward, HardDrive, Inbox, LoaderCircle, LogOut, Mail, MailCheck, Menu, Paperclip, PenLine, Printer,
  PanelLeftClose, PanelLeftOpen, RefreshCw, Reply, ReplyAll, RotateCcw, Save, Search, Send, ShieldAlert,
  Italic, Link2, List as ListIcon, ListOrdered, Quote, RemoveFormatting, SlidersHorizontal, Star, Trash2, TriangleAlert, Underline, X,
} from "lucide-react";
import { useRouter } from "next/navigation";

const PAGE_SIZE = 50;
const FOLDER_PLACEHOLDERS: Folder[] = [
  { path: "INBOX", name: "Inbox", specialUse: "\\Inbox", total: 0, unread: 0 },
  { path: "Sent", name: "Sent", specialUse: "\\Sent", total: 0, unread: 0 },
  { path: "Drafts", name: "Drafts", specialUse: "\\Drafts", total: 0, unread: 0 },
  { path: "Archive", name: "Archive", specialUse: "\\Archive", total: 0, unread: 0 },
  { path: "Junk", name: "Junk", specialUse: "\\Junk", total: 0, unread: 0 },
  { path: "Trash", name: "Trash", specialUse: "\\Trash", total: 0, unread: 0 },
];
type Filter = "all" | "unread";
type ComposeMode = "new" | "reply" | "replyAll" | "forward" | "draft";
type MessageAction = "read" | "unread" | "star" | "unstar" | "delete" | "archive" | "spam" | "restore" | "deletePermanent";
type MailboxMoveAction = "delete" | "archive" | "spam" | "restore";
type Folder = { path: string; name: string; specialUse: string | null; total: number; unread: number };
type MessageSummary = {
  uid: number;
  sender: string;
  email: string;
  subject: string;
  receivedAt: string | null;
  unread: boolean;
  starred: boolean;
  messageId: string | null;
  inReplyTo: string | null;
  threadSubject: string;
};
type MessageAttachment = {
  index: number;
  part: string | null;
  filename: string;
  contentType: string;
  size: number;
  contentId?: string;
};
type MailAuthenticationStatus = "pass" | "fail" | "softfail" | "neutral" | "none" | "temperror" | "permerror" | "policy" | "unknown";
type MailAuthentication = {
  spf: MailAuthenticationStatus;
  dkim: MailAuthenticationStatus;
  dmarc: MailAuthenticationStatus;
  source: string | null;
};
type MessageDetail = {
  uid: number;
  subject: string;
  from: string;
  to: string;
  cc: string;
  date: string | null;
  text: string;
  html: string | null;
  hasHtml: boolean;
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  fromAddresses: string[];
  replyToAddresses: string[];
  toAddresses: string[];
  ccAddresses: string[];
  bccAddresses: string[];
  authentication: MailAuthentication;
  attachments: MessageAttachment[];
};
type StoredAttachment = {
  folder: string;
  uid: number;
  part: string;
  filename: string;
  contentType: string;
  size?: number;
};
type DraftReference = { folder: string; uid: number };
type Contact = { name: string; email: string };
type MailboxQuota = { storage?: { used: number; limit: number }; messages?: { used: number; limit: number } };
type OriginalMessage = { from: string; to: string; cc: string; sent: string; subject: string; text: string; html: string | null };
type ToastState = { message: string; undo?: () => Promise<void> };
type ActionResult = { undoToken?: string };
type ComposerSeed = {
  id: string;
  mode: ComposeMode;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  message: string;
  messageHtml?: string;
  inReplyTo?: string;
  references?: string[];
  attachments?: StoredAttachment[];
  draft?: DraftReference;
  original?: OriginalMessage;
};

const tones = ["coral", "sage", "ink", "gold", "sky"] as const;

function IconButton({ label, tooltipSide = "bottom", className = "", children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; tooltipSide?: "top" | "bottom" }) {
  const tooltipId = useId();
  return <button type="button" {...props} className={`${className} tooltip-trigger`.trim()} aria-label={label} aria-describedby={tooltipId} title={label}>
    {children}<span id={tooltipId} className={`tooltip-bubble ${tooltipSide}`} role="tooltip">{label}</span>
  </button>;
}

function folderKind(folder?: Folder) {
  if (!folder) return "other";
  const special = folder.specialUse?.toLowerCase();
  const value = `${folder.path} ${folder.name}`.toLowerCase();
  if (folder.path.toUpperCase() === "INBOX" || special === "\\inbox") return "inbox";
  if (special === "\\sent" || /(^|[./ ])sent( messages| mail)?$/.test(value) || value.includes("보낸편지함")) return "sent";
  if (special === "\\trash" || /(^|[./ ])trash$/.test(value) || value.includes("휴지통")) return "trash";
  if (special === "\\archive" || /(^|[./ ])archives?$/.test(value) || value.includes("보관함")) return "archive";
  if (special === "\\junk" || /(^|[./ ])junk|spam/.test(value) || value.includes("스팸")) return "junk";
  if (special === "\\drafts" || /(^|[./ ])drafts?$/.test(value) || value.includes("임시보관")) return "drafts";
  return "other";
}

function folderLabel(folder: Folder) {
  const kind = folderKind(folder);
  if (kind === "inbox") return "받은편지함";
  if (kind === "sent") return "보낸편지함";
  if (kind === "trash") return "휴지통";
  if (kind === "archive") return "보관함";
  if (kind === "junk") return "스팸함";
  if (kind === "drafts") return "임시보관함";
  return folder.name || folder.path;
}

function folderIcon(folder: Folder) {
  const kind = folderKind(folder);
  if (kind === "sent") return Send;
  if (kind === "trash") return Trash2;
  if (kind === "archive") return Archive;
  if (kind === "junk") return ShieldAlert;
  if (kind === "drafts") return Save;
  return Inbox;
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? `${parts[0][0]}${parts.at(-1)?.[0] ?? ""}` : name.slice(0, 2)).toUpperCase();
}

function formatDate(value: string | null, detailed = false) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ko-KR", detailed ? { dateStyle: "medium", timeStyle: "short" } : { month: "short", day: "numeric" }).format(date);
}

function sizeText(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function previewableAttachment(contentType: string) {
  return /^(?:image\/(?:avif|gif|jpeg|png|webp)|application\/pdf|text\/plain)(?:;|$)/i.test(contentType);
}

function normalizedAddress(value: string) {
  return value.trim().toLowerCase();
}

function replyAddressDiffers(message: MessageDetail) {
  if (!message.replyToAddresses.length || !message.fromAddresses.length) return false;
  const from = new Set(message.fromAddresses.map(normalizedAddress));
  return message.replyToAddresses.some((address) => !from.has(normalizedAddress(address)));
}

function hasAuthenticationRisk(authentication: MailAuthentication) {
  return [authentication.spf, authentication.dkim, authentication.dmarc].some((status) => ["fail", "softfail", "temperror", "permerror", "policy"].includes(status));
}

const authenticationStatusLabel: Record<MailAuthenticationStatus, string> = {
  pass: "통과",
  fail: "실패",
  softfail: "부분 실패",
  neutral: "중립",
  none: "없음",
  temperror: "일시 오류",
  permerror: "영구 오류",
  policy: "정책 제한",
  unknown: "확인 안 됨",
};

function authenticationTone(status: MailAuthenticationStatus) {
  if (status === "pass") return "pass";
  if (status === "fail") return "fail";
  if (status === "softfail" || status === "temperror" || status === "permerror" || status === "policy") return "warning";
  return "unknown";
}

function MailAuthenticationBadges({ authentication }: { authentication: MailAuthentication }) {
  return <span className="mail-auth-badges" aria-label="메일 인증 결과">
    {(["spf", "dkim", "dmarc"] as const).map((method) => {
      const status = authentication[method];
      const label = authenticationStatusLabel[status];
      const source = authentication.source ? ` · 판정 서버: ${authentication.source}` : " · 신뢰할 수 있는 판정 결과가 없습니다.";
      return <span key={method} className={`mail-auth-badge ${authenticationTone(status)}`} title={`${method.toUpperCase()} ${label}${source}`}>
        <span>{method.toUpperCase()}</span><strong>{label}</strong>
      </span>;
    })}
  </span>;
}

function subjectWithPrefix(subject: string, prefix: "Re" | "Fwd") {
  const expression = prefix === "Re" ? /^re\s*:/i : /^(fwd?|전달)\s*:/i;
  return expression.test(subject) ? subject : `${prefix}: ${subject}`;
}

function uniqueAddresses(addresses: string[], excluded: string[] = []) {
  const blocked = new Set(excluded.map((item) => item.toLowerCase()));
  const seen = new Set<string>();
  return addresses.filter((address) => {
    const normalized = address.trim().toLowerCase();
    if (!normalized || blocked.has(normalized) || seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  });
}

function originalMessageText(original: OriginalMessage) {
  return `-----Original Message-----\nFrom: ${original.from}\nTo: ${original.to}\nCc: ${original.cc}\nSent: ${original.sent}\nSubject: ${original.subject}\n\n${original.text}`;
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

function plainTextHtml(message: string) {
  return `<div style="white-space:pre-wrap">${escapeHtml(message)}</div>`;
}

function composedHtml(messageHtml: string, original: OriginalMessage) {
  const body = original.html ?? `<div style="white-space:pre-wrap">${escapeHtml(original.text)}</div>`;
  return `${messageHtml}<br><div style="margin-top:20px;border-top:1px solid #d8dee8;padding-top:18px"><div style="margin-bottom:12px;font-weight:600">-----Original Message-----</div><div><strong>From:</strong> ${escapeHtml(original.from)}</div><div><strong>To:</strong> ${escapeHtml(original.to)}</div><div><strong>Cc:</strong> ${escapeHtml(original.cc)}</div><div><strong>Sent:</strong> ${escapeHtml(original.sent)}</div><div><strong>Subject:</strong> ${escapeHtml(original.subject)}</div><div style="margin-top:20px">${body}</div></div>`;
}

type ComposerHandle = { close: () => Promise<boolean> };

function attachmentReferences(folder: string, uid: number, attachments: MessageAttachment[]) {
  return attachments.filter((item): item is MessageAttachment & { part: string } => Boolean(item.part)).map((item) => ({
    folder,
    uid,
    part: item.part,
    filename: item.filename,
    contentType: item.contentType,
    size: item.size,
  }));
}

export function ImapMailWorkspace({ accountEmail, brandName }: { accountEmail: string; brandName: string }) {
  const router = useRouter();
  const [folders, setFolders] = useState<Folder[]>([]);
  const [folderPath, setFolderPath] = useState("");
  const [messages, setMessages] = useState<MessageSummary[]>([]);
  const [selectedUid, setSelectedUid] = useState<number | null>(null);
  const [detail, setDetail] = useState<MessageDetail | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [readerLoading, setReaderLoading] = useState(false);
  const [error, setError] = useState("");
  const [composer, setComposer] = useState<ComposerSeed | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [mobileReader, setMobileReader] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [mobileSearch, setMobileSearch] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [folderStatusPending, setFolderStatusPending] = useState(false);
  const [messageListCollapsed, setMessageListCollapsed] = useState(false);
  const [selectedUids, setSelectedUids] = useState<Set<number>>(() => new Set());
  const [threadMessages, setThreadMessages] = useState<MessageSummary[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contactsLoaded, setContactsLoaded] = useState(false);
  const [quota, setQuota] = useState<MailboxQuota | null>(null);
  const [desktopNotifications, setDesktopNotifications] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const composerRef = useRef<ComposerHandle>(null);
  const toastTimer = useRef<number | null>(null);
  const eventRefreshTimer = useRef<number | null>(null);
  const readerRequest = useRef(0);
  const viewRef = useRef({ folderPath: "", page: 1, query: "" });

  const handleUnauthorized = useCallback((response: Response) => {
    if (response.status !== 401) return false;
    router.replace("/login");
    router.refresh();
    return true;
  }, [router]);

  const loadMessages = useCallback(async (path: string, nextPage = 1, search = "", background = false) => {
    if (!path) return;
    if (!background) {
      setLoading(true);
      setError("");
      setSelectedUid(null);
      setDetail(null);
      setThreadMessages([]);
      setSelectedUids(new Set());
    }
    try {
      const params = new URLSearchParams({ folder: path, page: String(nextPage), limit: String(PAGE_SIZE) });
      if (search.trim()) params.set("q", search.trim());
      const response = await fetch(`/api/mail/messages?${params}`, { cache: "no-store" });
      if (handleUnauthorized(response)) return;
      if (!response.ok) throw new Error("메일 목록을 불러오지 못했습니다.");
      const body = await response.json() as { messages: MessageSummary[]; total: number; page: number };
      setMessages(body.messages);
      setTotal(body.total);
      setPage(body.page);
    } catch (cause) {
      if (!background) setError(cause instanceof Error ? cause.message : "메일 목록을 불러오지 못했습니다.");
    } finally {
      if (!background) setLoading(false);
    }
  }, [handleUnauthorized]);

  const loadQuota = useCallback(async () => {
    try {
      const response = await fetch("/api/mail/quota", { cache: "no-store" });
      if (handleUnauthorized(response) || !response.ok) return;
      const body = await response.json() as { quota: MailboxQuota | null };
      setQuota(body.quota);
    } catch {
      // QUOTA support is optional and should not block the mailbox UI.
    }
  }, [handleUnauthorized]);

  const loadContacts = useCallback(async () => {
    if (contactsLoaded) return;
    try {
      const response = await fetch("/api/mail/contacts", { cache: "no-store" });
      if (handleUnauthorized(response) || !response.ok) return;
      const body = await response.json() as { contacts: Contact[] };
      setContacts(body.contacts);
      setContactsLoaded(true);
    } catch {
      // Address completion is optional; manual recipient entry remains available.
    }
  }, [contactsLoaded, handleUnauthorized]);

  const loadFolderStatuses = useCallback(async () => {
    try {
      const response = await fetch("/api/mail/folders", { cache: "no-store" });
      if (handleUnauthorized(response) || !response.ok) return;
      const body = await response.json() as { folders: Folder[] };
      setFolders(body.folders);
    } catch {
      // Folder names and messages are already usable; counts can retry on refresh.
    }
  }, [handleUnauthorized]);

  const loadFolders = useCallback(async (progressive = false) => {
    setError("");
    try {
      const response = await fetch(progressive ? "/api/mail/folders?status=false" : "/api/mail/folders", { cache: "no-store" });
      if (handleUnauthorized(response)) return;
      if (!response.ok) throw new Error("메일함을 불러오지 못했습니다.");
      const body = await response.json() as { folders: Folder[] };
      setFolders(body.folders);
      const inbox = body.folders.find((item) => folderKind(item) === "inbox") ?? body.folders[0];
      if (inbox) setFolderPath((current) => current || inbox.path);
      if (progressive) setFolderStatusPending(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "메일함을 불러오지 못했습니다.");
      setLoading(false);
    }
  }, [handleUnauthorized]);

  useEffect(() => { void loadFolders(true); void loadQuota(); }, [loadFolders, loadQuota]);
  useEffect(() => {
    if (composer) void loadContacts();
  }, [composer, loadContacts]);
  useEffect(() => {
    try {
      setMessageListCollapsed(window.localStorage.getItem("webmail:message-list-collapsed") === "1");
      setDesktopNotifications("Notification" in window && Notification.permission === "granted" && window.localStorage.getItem("webmail:desktop-notifications") !== "0");
    } catch {
      setMessageListCollapsed(false);
      setDesktopNotifications(false);
    }
  }, []);
  useEffect(() => {
    if (!folderPath) return;
    const timer = window.setTimeout(() => void loadMessages(folderPath, 1, query), query ? 350 : 0);
    return () => window.clearTimeout(timer);
  }, [folderPath, loadMessages, query]);

  useEffect(() => {
    if (!folderStatusPending || loading || !folderPath) return;
    setFolderStatusPending(false);
    void loadFolderStatuses();
  }, [folderPath, folderStatusPending, loadFolderStatuses, loading]);

  useEffect(() => {
    viewRef.current = { folderPath, page, query };
  }, [folderPath, page, query]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editing = target?.matches("input, textarea, select, [contenteditable='true']");
      if (event.key === "/" && !editing) {
        event.preventDefault();
        searchInput.current?.focus();
      }
      if (event.key === "Escape" && document.activeElement === searchInput.current) {
        searchInput.current?.blur();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => () => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
  }, []);

  const visibleMessages = useMemo(() => messages.filter((message) => filter === "all" || message.unread), [filter, messages]);
  const selected = messages.find((message) => message.uid === selectedUid) ?? threadMessages.find((message) => message.uid === selectedUid) ?? null;
  const currentFolder = folders.find((item) => item.path === folderPath);
  const displayedFolders = folders.length ? folders : FOLDER_PLACEHOLDERS;
  const currentKind = folderKind(currentFolder);
  const inboxPath = folders.find((item) => folderKind(item) === "inbox")?.path;
  const archivePath = folders.find((item) => folderKind(item) === "archive")?.path;
  const trashPath = folders.find((item) => folderKind(item) === "trash")?.path;
  const junkPath = folders.find((item) => folderKind(item) === "junk")?.path;
  const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const selectedMessages = messages.filter((message) => selectedUids.has(message.uid));
  const visibleUids = visibleMessages.map((message) => message.uid);
  const allVisibleSelected = visibleUids.length > 0 && visibleUids.every((uid) => selectedUids.has(uid));
  const quotaPercent = quota?.storage?.limit ? Math.min(100, Math.round((quota.storage.used / quota.storage.limit) * 100)) : null;

  const flash = useCallback((message: string, undo?: () => Promise<void>) => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToast({ message, undo });
    toastTimer.current = window.setTimeout(() => setToast(null), undo ? 6500 : 3000);
  }, []);

  useEffect(() => {
    if (!folderPath) return;
    const source = new EventSource(`/api/mail/events?folder=${encodeURIComponent(folderPath)}`);
    const onMailbox = (rawEvent: Event) => {
      let event: { type: "exists" | "expunge" | "flags"; count?: number; previousCount?: number };
      try {
        event = JSON.parse((rawEvent as MessageEvent<string>).data) as typeof event;
      } catch {
        return;
      }
      const newCount = event.type === "exists" && typeof event.count === "number" && typeof event.previousCount === "number" ? event.count - event.previousCount : 0;
      if (newCount > 0) {
        flash(newCount === 1 ? "새 메일이 도착했습니다." : `새 메일 ${newCount}개가 도착했습니다.`);
        if (desktopNotifications && document.visibilityState !== "visible" && "Notification" in window && Notification.permission === "granted") {
          new Notification(brandName, { body: newCount === 1 ? "새 메일이 도착했습니다." : `새 메일 ${newCount}개가 도착했습니다.` });
        }
      }
      if (eventRefreshTimer.current) window.clearTimeout(eventRefreshTimer.current);
      eventRefreshTimer.current = window.setTimeout(() => {
        const view = viewRef.current;
        void loadMessages(view.folderPath, view.page, view.query, true);
        void loadFolderStatuses();
      }, 250);
    };
    source.addEventListener("mailbox", onMailbox);
    return () => {
      source.removeEventListener("mailbox", onMailbox);
      source.close();
      if (eventRefreshTimer.current) window.clearTimeout(eventRefreshTimer.current);
    };
  }, [brandName, desktopNotifications, flash, folderPath, loadFolderStatuses, loadMessages]);

  function newComposer() {
    setComposer({ id: crypto.randomUUID(), mode: "new", to: [], cc: [], bcc: [], subject: "", message: "" });
  }

  function toggleMessageList() {
    setMessageListCollapsed((current) => {
      const next = !current;
      try {
        window.localStorage.setItem("webmail:message-list-collapsed", next ? "1" : "0");
      } catch {
        // The UI still works when storage is unavailable.
      }
      return next;
    });
  }

  function replyTargets(message: MessageDetail) {
    const fromMe = message.fromAddresses.some((address) => address.toLowerCase() === accountEmail.toLowerCase());
    return fromMe ? message.toAddresses : (message.replyToAddresses.length ? message.replyToAddresses : message.fromAddresses);
  }

  function openReply(mode: "reply" | "replyAll" | "forward") {
    if (!detail || !selected) return;
    const timestamp = formatDate(detail.date, true);
    const references = uniqueAddresses([...detail.references, ...(detail.messageId ? [detail.messageId] : [])]);
    const original = { from: detail.from, to: detail.to, cc: detail.cc, sent: timestamp, subject: detail.subject, text: detail.text, html: detail.html };
    if (mode === "forward") {
      setComposer({
        id: crypto.randomUUID(),
        mode,
        to: [],
        cc: [],
        bcc: [],
        subject: subjectWithPrefix(detail.subject, "Fwd"),
        message: "",
        original,
        attachments: attachmentReferences(folderPath, selected.uid, detail.attachments),
      });
      return;
    }
    const primary = uniqueAddresses(replyTargets(detail), [accountEmail]);
    const to = mode === "replyAll" ? uniqueAddresses([...primary, ...detail.toAddresses], [accountEmail]) : primary;
    const cc = mode === "replyAll" ? uniqueAddresses(detail.ccAddresses, [accountEmail, ...to]) : [];
    setComposer({
      id: crypto.randomUUID(),
      mode,
      to,
      cc,
      bcc: [],
      subject: subjectWithPrefix(detail.subject, "Re"),
      message: "",
      inReplyTo: detail.messageId ?? undefined,
      references,
      original,
    });
  }

  async function chooseMessage(message: MessageSummary) {
    if (composer) {
      const closed = await composerRef.current?.close();
      if (closed === false) return;
      setComposer(null);
    }
    const requestId = ++readerRequest.current;
    setSelectedUid(message.uid);
    setMobileReader(true);
    setReaderLoading(true);
    setDetail(null);
    setThreadMessages([]);
    setMessages((items) => items.map((item) => item.uid === message.uid ? { ...item, unread: false } : item));
    try {
      const response = await fetch(`/api/mail/messages/${message.uid}?folder=${encodeURIComponent(folderPath)}`, { cache: "no-store" });
      if (handleUnauthorized(response)) return;
      if (!response.ok) throw new Error("메일을 열지 못했습니다.");
      const body = await response.json() as { message: MessageDetail };
      if (readerRequest.current !== requestId) return;
      setDetail(body.message);
      const threadParams = new URLSearchParams({ folder: folderPath, uid: String(message.uid) });
      void fetch(`/api/mail/threads?${threadParams}`, { cache: "no-store" }).then(async (threadResponse) => {
        if (!threadResponse.ok || readerRequest.current !== requestId) return;
        const threadBody = await threadResponse.json() as { messages: MessageSummary[] };
        if (readerRequest.current === requestId) setThreadMessages(threadBody.messages);
      }).catch(() => undefined);
      if (message.unread) {
        void requestMessageAction(folderPath, [message.uid], "read").then((result) => {
          if (result) void loadFolders();
          else setMessages((items) => items.map((item) => item.uid === message.uid ? { ...item, unread: true } : item));
        });
      }
      if (folderKind(currentFolder) === "drafts") {
        setComposer({
          id: crypto.randomUUID(),
          mode: "draft",
          to: body.message.toAddresses,
          cc: body.message.ccAddresses,
          bcc: body.message.bccAddresses,
          subject: body.message.subject === "(No subject)" ? "" : body.message.subject,
          message: body.message.text,
          messageHtml: body.message.html ?? undefined,
          inReplyTo: body.message.inReplyTo ?? undefined,
          references: body.message.references,
          attachments: attachmentReferences(folderPath, message.uid, body.message.attachments),
          draft: { folder: folderPath, uid: message.uid },
        });
        setMobileReader(false);
      }
    } catch (cause) {
      if (readerRequest.current === requestId) setError(cause instanceof Error ? cause.message : "메일을 열지 못했습니다.");
    } finally {
      if (readerRequest.current === requestId) setReaderLoading(false);
    }
  }

  async function requestMessageAction(sourceFolder: string, uids: number[], action: MessageAction): Promise<ActionResult | null> {
    try {
      const response = await fetch("/api/mail/actions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ folder: sourceFolder, uids, action }),
      });
      if (handleUnauthorized(response)) return null;
      if (!response.ok) throw new Error("요청을 처리하지 못했습니다.");
      return await response.json() as ActionResult;
    } catch (cause) {
      flash(cause instanceof Error ? cause.message : "요청을 처리하지 못했습니다.");
      return null;
    }
  }

  function removeFromCurrent(uids: number[]) {
    const removed = new Set(uids);
    setMessages((items) => items.filter((item) => !removed.has(item.uid)));
    setSelectedUids((items) => new Set([...items].filter((uid) => !removed.has(uid))));
    if (selectedUid !== null && removed.has(selectedUid)) {
      setSelectedUid(null);
      setDetail(null);
      setMobileReader(false);
    }
    setTotal((value) => Math.max(0, value - removed.size));
  }

  async function performMailboxAction(uids: number[], action: MailboxMoveAction, message: string) {
    if (!uids.length) return;
    const sourceFolder = folderPath;
    const result = await requestMessageAction(sourceFolder, uids, action);
    if (!result) return;
    removeFromCurrent(uids);
    await loadFolders();

    const undo = result.undoToken
      ? async () => {
          try {
            const response = await fetch("/api/mail/undo", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ token: result.undoToken }),
            });
            if (handleUnauthorized(response)) return;
            if (!response.ok) throw new Error("실행 취소 시간이 지났거나 메일을 되돌릴 수 없습니다.");
            await loadFolders();
            const view = viewRef.current;
            if (view.folderPath) await loadMessages(view.folderPath, view.page, view.query);
            flash("이동을 되돌렸습니다.");
          } catch (cause) {
            flash(cause instanceof Error ? cause.message : "메일을 되돌리지 못했습니다.");
          }
        }
      : undefined;
    flash(message, undo);
  }

  async function updateFlags(uids: number[], action: "read" | "unread" | "star" | "unstar") {
    if (!uids.length) return;
    const result = await requestMessageAction(folderPath, uids, action);
    if (!result) return;
    const changed = new Set(uids);
    setMessages((items) => items.map((item) => changed.has(item.uid) ? {
      ...item,
      ...(action === "read" || action === "unread" ? { unread: action === "unread" } : {}),
      ...(action === "star" || action === "unstar" ? { starred: action === "star" } : {}),
    } : item));
    await loadFolders();
    flash(action === "read" ? "읽음으로 표시했습니다." : action === "unread" ? "읽지 않음으로 표시했습니다." : action === "star" ? "중요 표시했습니다." : "중요 표시를 해제했습니다.");
  }

  async function permanentlyDelete(uids: number[]) {
    if (!uids.length) return;
    const label = uids.length === 1 ? "이 메일을" : `선택한 메일 ${uids.length}개를`;
    if (!window.confirm(`${label} 영구삭제할까요? 이 작업은 되돌릴 수 없습니다.`)) return;
    const result = await requestMessageAction(folderPath, uids, "deletePermanent");
    if (!result) return;
    removeFromCurrent(uids);
    await loadFolders();
    flash(`${uids.length}개 메일을 영구삭제했습니다.`);
  }

  async function emptyCurrentTrash() {
    if (currentKind !== "trash" || total === 0) return;
    if (!window.confirm(`휴지통의 메일 ${total}개를 모두 영구삭제할까요? 이 작업은 되돌릴 수 없습니다.`)) return;
    try {
      const response = await fetch("/api/mail/trash", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ folder: folderPath }),
      });
      if (handleUnauthorized(response)) return;
      if (!response.ok) throw new Error("휴지통을 비우지 못했습니다.");
      setMessages([]);
      setSelectedUids(new Set());
      setSelectedUid(null);
      setDetail(null);
      setTotal(0);
      await loadFolders();
      flash("휴지통을 비웠습니다.");
    } catch (cause) {
      flash(cause instanceof Error ? cause.message : "휴지통을 비우지 못했습니다.");
    }
  }

  function toggleMessage(uid: number) {
    setSelectedUids((items) => {
      const next = new Set(items);
      if (next.has(uid)) next.delete(uid); else next.add(uid);
      return next;
    });
  }

  function toggleVisibleMessages() {
    setSelectedUids((items) => {
      const next = new Set(items);
      if (allVisibleSelected) visibleUids.forEach((uid) => next.delete(uid)); else visibleUids.forEach((uid) => next.add(uid));
      return next;
    });
  }

  async function updateSelected(action: "unread" | "star" | "unstar", target = selected) {
    if (target) await updateFlags([target.uid], action);
  }

  function openMobileSearch() {
    if (!window.matchMedia("(max-width: 700px)").matches) return;
    setMobileSearch(true);
    window.setTimeout(() => searchInput.current?.focus(), 0);
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  function refreshCurrent() {
    void loadFolders();
    void loadMessages(folderPath, page, query);
  }

  async function toggleDesktopNotifications() {
    if (!("Notification" in window)) {
      flash("이 브라우저는 알림을 지원하지 않습니다.");
      return;
    }
    if (desktopNotifications) {
      setDesktopNotifications(false);
      window.localStorage.setItem("webmail:desktop-notifications", "0");
      flash("새 메일 알림을 껐습니다.");
      return;
    }
    const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    if (permission !== "granted") {
      flash("브라우저 설정에서 알림 권한을 허용해주세요.");
      return;
    }
    setDesktopNotifications(true);
    window.localStorage.setItem("webmail:desktop-notifications", "1");
    flash("새 메일 알림을 켰습니다.");
  }

  function downloadRawMessage() {
    if (!selected) return;
    const link = document.createElement("a");
    link.href = `/api/mail/messages/${selected.uid}/raw?folder=${encodeURIComponent(folderPath)}`;
    link.download = `message-${selected.uid}.eml`;
    link.click();
  }

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || composer) return;
      const target = event.target as HTMLElement | null;
      if (target?.matches("input, textarea, select, [contenteditable='true']")) return;
      const key = event.key.toLowerCase();
      if (key === "j" || key === "k") {
        if (!visibleMessages.length) return;
        event.preventDefault();
        const currentIndex = visibleMessages.findIndex((message) => message.uid === selectedUid);
        const nextIndex = key === "j" ? Math.min(visibleMessages.length - 1, currentIndex < 0 ? 0 : currentIndex + 1) : Math.max(0, currentIndex < 0 ? visibleMessages.length - 1 : currentIndex - 1);
        void chooseMessage(visibleMessages[nextIndex]);
      } else if (key === "r" && detail) {
        event.preventDefault();
        openReply("reply");
      } else if (key === "e" && selected && archivePath && currentKind !== "archive" && currentKind !== "trash" && currentKind !== "drafts") {
        event.preventDefault();
        void performMailboxAction([selected.uid], "archive", "보관했습니다.");
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  });

  return <main className={`workspace-shell ${mobileReader || composer ? "mobile-reader-open" : ""} ${messageListCollapsed ? "message-list-collapsed" : ""}`}>
    <header className="topbar">
      <div className="brand-lockup"><span className="brand-mark"><Mail size={18} /></span><span>{brandName}</span></div>
      <IconButton className="mobile-menu" label={mobileMenu ? "메뉴 닫기" : "메뉴 열기"} onClick={() => setMobileMenu((value) => !value)}><Menu size={20} /></IconButton>
      <label className={`searchbox ${mobileSearch ? "mobile-expanded" : ""}`} onClick={openMobileSearch}><Search size={18} /><input ref={searchInput} aria-label="메일 검색" placeholder="현재 메일함 전체 검색" value={query} onChange={(event) => setQuery(event.target.value)} />{query || mobileSearch ? <IconButton label={mobileSearch ? "검색 닫기" : "검색어 지우기"} onClick={(event) => { event.preventDefault(); event.stopPropagation(); setQuery(""); setMobileSearch(false); }}><X size={14} /></IconButton> : <kbd>/</kbd>}</label>
      <div className="topbar-actions"><IconButton className="icon-button" label={desktopNotifications ? "새 메일 알림 끄기" : "새 메일 알림 켜기"} onClick={() => void toggleDesktopNotifications()}>{desktopNotifications ? <Bell size={18} /> : <BellOff size={18} />}</IconButton><IconButton className="icon-button" label="새로고침" onClick={refreshCurrent}><RefreshCw size={18} /></IconButton><IconButton className="icon-button" label="로그아웃" onClick={() => void logout()}><LogOut size={18} /></IconButton><div className="profile-block"><div><strong>{accountEmail.split("@")[0]}</strong><small>{accountEmail}</small></div><span className="avatar">{initials(accountEmail)}</span></div></div>
    </header>

    {mobileMenu ? <button className="mobile-menu-backdrop" aria-label="메뉴 닫기" onClick={() => setMobileMenu(false)} /> : null}
    <aside className={`sidebar ${mobileMenu ? "mobile-open" : ""}`}>
      <button className="compose-button" onClick={() => { newComposer(); setMobileMenu(false); }}><PenLine size={18} /> 새 메일</button>
      <nav aria-label="메일함" aria-busy={!folders.length}><p className="nav-label">메일함</p>{displayedFolders.map((item) => { const Icon = folderIcon(item); const placeholder = !folders.length; const active = folderPath === item.path || (placeholder && folderKind(item) === "inbox"); return <button key={item.path} disabled={placeholder} className={`nav-item${active ? " active" : ""}${placeholder ? " placeholder" : ""}`} onClick={() => { setFolderPath(item.path); setMobileReader(false); setMobileMenu(false); }}><Icon size={17} /><span>{folderLabel(item)}</span>{item.unread ? <b>{item.unread}</b> : null}</button>; })}</nav>
      {quota?.storage && quotaPercent !== null ? <div className="quota-block" title={`${sizeText(quota.storage.used)} / ${sizeText(quota.storage.limit)}`}><div><span><HardDrive size={13} />저장 공간</span><strong>{quotaPercent}%</strong></div><progress max={100} value={quotaPercent} aria-label={`메일함 저장 공간 ${quotaPercent}% 사용`} /><small>{sizeText(quota.storage.used)} / {sizeText(quota.storage.limit)}</small></div> : null}
    </aside>

    <section id="message-list" className="message-list" aria-label="메일 목록">
      <div className="list-heading"><div><h1>{currentFolder ? folderLabel(currentFolder) : "메일함"}</h1><p>{query ? `검색 결과 ${total}개` : `메일 ${total}개`}</p></div><div className="list-actions">{currentKind === "trash" && total > 0 ? <button className="empty-trash-button" onClick={() => void emptyCurrentTrash()}><Trash2 size={14} />휴지통 비우기</button> : null}<IconButton className="collapse-list-button" label="메일 목록 접기" aria-controls="message-list" aria-expanded={true} onClick={toggleMessageList}><PanelLeftClose size={17} /></IconButton><IconButton label="새로고침" onClick={refreshCurrent}><RefreshCw size={17} /></IconButton><IconButton label={filtersOpen ? "필터 숨기기" : "필터 보기"} onClick={() => setFiltersOpen((value) => !value)}><SlidersHorizontal size={17} /></IconButton></div></div>
      {filtersOpen ? <div className="filter-row">{([["all", "전체"], ["unread", "읽지 않음"]] as const).map(([key, label]) => <button key={key} className={filter === key ? "selected" : ""} onClick={() => setFilter(key)}>{label}</button>)}</div> : null}
      {visibleMessages.length ? <div className={`selection-toolbar ${selectedUids.size ? "has-selection" : ""}`}>
        <label><input type="checkbox" checked={allVisibleSelected} onChange={toggleVisibleMessages} />{selectedUids.size ? `${selectedUids.size}개 선택` : "현재 목록 선택"}</label>
        {selectedUids.size ? <div className="bulk-actions">
          <IconButton label="읽음으로 표시" tooltipSide="top" onClick={() => void updateFlags([...selectedUids], "read")}><MailCheck size={16} /></IconButton>
          <IconButton label="읽지 않음으로 표시" tooltipSide="top" onClick={() => void updateFlags([...selectedUids], "unread")}><Mail size={16} /></IconButton>
          <IconButton label={selectedMessages.every((item) => item.starred) ? "중요 표시 해제" : "중요 표시"} tooltipSide="top" onClick={() => void updateFlags([...selectedUids], selectedMessages.every((item) => item.starred) ? "unstar" : "star")}><Star size={16} fill={selectedMessages.every((item) => item.starred) ? "currentColor" : "none"} /></IconButton>
          {(currentKind === "archive" || currentKind === "trash" || currentKind === "junk") && inboxPath ? <IconButton label={currentKind === "junk" ? "스팸 아님 · 받은편지함으로 이동" : "받은편지함으로 복원"} tooltipSide="top" onClick={() => void performMailboxAction([...selectedUids], "restore", "받은편지함으로 옮겼습니다.")}><RotateCcw size={16} /></IconButton> : null}
          {currentKind !== "archive" && currentKind !== "trash" && currentKind !== "drafts" && archivePath ? <IconButton label="보관" tooltipSide="top" onClick={() => void performMailboxAction([...selectedUids], "archive", "보관했습니다.")}><Archive size={16} /></IconButton> : null}
          {currentKind !== "junk" && currentKind !== "trash" && currentKind !== "drafts" && currentKind !== "sent" && junkPath ? <IconButton label="스팸으로 이동" tooltipSide="top" onClick={() => void performMailboxAction([...selectedUids], "spam", "스팸함으로 옮겼습니다.")}><ShieldAlert size={16} /></IconButton> : null}
          {currentKind === "trash" ? <IconButton label="영구삭제" tooltipSide="top" onClick={() => void permanentlyDelete([...selectedUids])}><Trash2 size={16} /></IconButton> : trashPath ? <IconButton label="휴지통으로 이동" tooltipSide="top" onClick={() => void performMailboxAction([...selectedUids], "delete", "휴지통으로 옮겼습니다.")}><Trash2 size={16} /></IconButton> : null}
        </div> : null}
      </div> : null}
      <div className="messages">{loading ? <div className="empty-list"><LoaderCircle className="spin" size={24} /><strong>메일을 불러오는 중입니다</strong></div> : error ? <div className="empty-list"><Mail size={24} /><strong>{error}</strong><button onClick={refreshCurrent}>다시 시도</button></div> : visibleMessages.length ? visibleMessages.map((message, index) => <article key={message.uid} className={`message-card ${selectedUid === message.uid ? "selected" : ""} ${selectedUids.has(message.uid) ? "selected-for-bulk" : ""}`} onClick={() => void chooseMessage(message)} onKeyDown={(event) => { if (event.currentTarget !== event.target) return; if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void chooseMessage(message); } }} tabIndex={0}><input className="message-select" type="checkbox" checked={selectedUids.has(message.uid)} aria-label={`${message.subject} 선택`} onClick={(event) => event.stopPropagation()} onChange={() => toggleMessage(message.uid)} /><span className={`sender-avatar ${tones[index % tones.length]}`}>{initials(message.sender)}</span><div className="message-copy"><div className="message-meta"><strong>{message.sender}</strong><time>{formatDate(message.receivedAt)}</time></div><h2>{message.subject}</h2><p>{message.email}</p></div><IconButton className={`star-button ${message.starred ? "is-starred" : ""}`} label={message.starred ? "중요 표시 해제" : "중요 표시"} tooltipSide="top" onClick={(event) => { event.stopPropagation(); void updateSelected(message.starred ? "unstar" : "star", message); }}><Star size={13} fill={message.starred ? "currentColor" : "none"} /></IconButton>{message.unread ? <span className="unread-dot" /> : null}</article>) : <div className="empty-list"><Mail size={24} /><strong>{query ? "검색 결과가 없습니다" : "메일이 없습니다"}</strong><span>현재 메일함이나 필터를 확인해보세요.</span></div>}</div>
      <div className="list-pagination"><IconButton label="이전 페이지" tooltipSide="top" disabled={page <= 1 || loading} onClick={() => void loadMessages(folderPath, page - 1, query)}><ChevronLeft size={16} /></IconButton><span>{page} / {maxPage}</span><IconButton label="다음 페이지" tooltipSide="top" disabled={page >= maxPage || loading} onClick={() => void loadMessages(folderPath, page + 1, query)}><ChevronRight size={16} /></IconButton></div>
    </section>

    <article className="reader">{messageListCollapsed ? <IconButton className="reader-list-toggle" label="메일 목록 펼치기" aria-controls="message-list" aria-expanded={false} onClick={toggleMessageList}><PanelLeftOpen size={18} /></IconButton> : null}{composer ? <RealComposer ref={composerRef} key={composer.id} seed={composer} contacts={contacts} onClose={() => setComposer(null)} onSent={(sentSaved) => { setComposer(null); refreshCurrent(); flash(sentSaved ? "메일을 보내고 보낸편지함에 저장했습니다." : "메일은 보냈지만 보낸편지함에 저장하지 못했습니다."); }} onDraftSaved={() => { void loadFolders(); if (folderKind(currentFolder) === "drafts") void loadMessages(folderPath, page, query); }} /> : readerLoading ? <div className="empty-reader"><LoaderCircle className="spin" size={28} /><p>메일을 여는 중입니다.</p></div> : selected && detail ? <><div className="reader-toolbar"><div>
      <IconButton className="back-button" label="목록으로" onClick={() => setMobileReader(false)}><ArrowLeft size={18} /></IconButton>
      <IconButton label="답장" onClick={() => openReply("reply")}><Reply size={18} /></IconButton><IconButton label="전체 답장" onClick={() => openReply("replyAll")}><ReplyAll size={18} /></IconButton><IconButton label="전달" onClick={() => openReply("forward")}><Forward size={18} /></IconButton>
      {(currentKind === "archive" || currentKind === "trash" || currentKind === "junk") && inboxPath ? <IconButton label={currentKind === "junk" ? "스팸 아님 · 받은편지함으로 이동" : "받은편지함으로 복원"} onClick={() => void performMailboxAction([selected.uid], "restore", "받은편지함으로 옮겼습니다.")}><RotateCcw size={18} /></IconButton> : null}
      {currentKind !== "archive" && currentKind !== "trash" && currentKind !== "drafts" && archivePath ? <IconButton label="보관" onClick={() => void performMailboxAction([selected.uid], "archive", "보관했습니다.")}><Archive size={18} /></IconButton> : null}
      {currentKind !== "junk" && currentKind !== "trash" && currentKind !== "drafts" && currentKind !== "sent" && junkPath ? <IconButton label="스팸으로 이동" onClick={() => void performMailboxAction([selected.uid], "spam", "스팸함으로 옮겼습니다.")}><ShieldAlert size={18} /></IconButton> : null}
      {currentKind === "trash" ? <IconButton label="영구삭제" onClick={() => void permanentlyDelete([selected.uid])}><Trash2 size={18} /></IconButton> : trashPath ? <IconButton label="휴지통으로 이동" onClick={() => void performMailboxAction([selected.uid], "delete", "휴지통으로 옮겼습니다.")}><Trash2 size={18} /></IconButton> : null}
    </div><div><IconButton label="인쇄" onClick={() => window.print()}><Printer size={18} /></IconButton><IconButton label="원본 EML 다운로드" onClick={downloadRawMessage}><FileDown size={18} /></IconButton><IconButton label="읽지 않음으로 표시" onClick={() => void updateSelected("unread")}><Mail size={18} /></IconButton><IconButton label={selected.starred ? "중요 표시 해제" : "중요 표시"} onClick={() => void updateSelected(selected.starred ? "unstar" : "star")}><Star size={18} fill={selected.starred ? "currentColor" : "none"} /></IconButton></div></div><div className="reader-content"><span className="eyebrow">{currentFolder ? folderLabel(currentFolder) : "메일"}</span><h2>{detail.subject}</h2><div className="sender-line"><span className="sender-avatar sky">{initials(selected.sender)}</span><div><div className="sender-name-row"><strong>{selected.sender}</strong><MailAuthenticationBadges authentication={detail.authentication} /></div><p>{detail.from} · {detail.to || "나에게"}</p></div><time>{formatDate(detail.date, true)}</time></div>{hasAuthenticationRisk(detail.authentication) ? <div className="mail-warning danger"><TriangleAlert size={16} /><span><strong>발신자 인증을 통과하지 못한 항목이 있습니다.</strong>링크나 첨부파일을 열기 전에 보낸 사람을 확인하세요.</span></div> : null}{replyAddressDiffers(detail) ? <div className="mail-warning"><TriangleAlert size={16} /><span><strong>보낸 사람과 답장 주소가 다릅니다.</strong>답장 전 실제 수신 주소를 확인하세요.</span></div> : null}{threadMessages.length > 1 ? <section className="thread-strip" aria-label="같은 대화의 메일"><strong>대화 {threadMessages.length}개</strong><div>{threadMessages.map((message) => <button key={message.uid} className={message.uid === selected.uid ? "active" : ""} onClick={() => void chooseMessage(message)}><span>{message.sender}</span><time>{formatDate(message.receivedAt, true)}</time></button>)}</div></section> : null}{detail.html ? <div className="mail-body rich-mail-body" dangerouslySetInnerHTML={{ __html: detail.html }} /> : <div className="mail-body">{detail.text.split(/\n{2,}/).map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div>}{detail.attachments.map((attachment) => {
      if (!attachment.part) return <div className="attachment-card" key={attachment.index}><span><Paperclip size={18} /></span><span><strong>{attachment.filename}</strong><small>{sizeText(attachment.size)} · 다운로드 정보 없음</small></span></div>;
      const attachmentUrl = `/api/mail/messages/${selected.uid}/attachments/${encodeURIComponent(attachment.part)}?folder=${encodeURIComponent(folderPath)}`;
      return <div className="attachment-card" key={attachment.index}><span><Paperclip size={18} /></span><span><strong>{attachment.filename}</strong><small>{sizeText(attachment.size)} · {attachment.contentType}</small></span><span className="attachment-actions">{previewableAttachment(attachment.contentType) ? <a href={`${attachmentUrl}&preview=1`} target="_blank" rel="noopener noreferrer" aria-label={`${attachment.filename} 미리보기`} title="미리보기"><Eye size={16} /></a> : null}<a href={attachmentUrl} download={attachment.filename} aria-label={`${attachment.filename} 다운로드`} title="다운로드"><Download size={16} /></a></span></div>;
    })}<div className="reader-actions"><button onClick={() => openReply("reply")}><Reply size={15} />답장</button><button onClick={() => openReply("replyAll")}><ReplyAll size={15} />전체답장</button><button onClick={() => openReply("forward")}><Forward size={15} />전달</button></div></div></> : <div className="empty-reader"><Mail size={28} /><p>읽을 메일을 선택하세요.</p></div>}</article>

    {toast ? <div className="toast" role="status"><Check size={16} /><span>{toast.message}</span>{toast.undo ? <button onClick={() => { const action = toast.undo; setToast(null); void action?.(); }}><RotateCcw size={14} />실행 취소</button> : null}</div> : null}
  </main>;
}

const RealComposer = forwardRef<ComposerHandle, { seed: ComposerSeed; contacts: Contact[]; onClose: () => void; onSent: (sentSaved: boolean) => void; onDraftSaved: () => void }>(function RealComposer({ seed, contacts, onClose, onSent, onDraftSaved }, ref) {
  const [to, setTo] = useState(seed.to.join(", "));
  const [cc, setCc] = useState(seed.cc.join(", "));
  const [bcc, setBcc] = useState(seed.bcc.join(", "));
  const [subject, setSubject] = useState(seed.subject);
  const [message, setMessage] = useState(seed.message);
  const [showCc, setShowCc] = useState(seed.cc.length > 0);
  const [showBcc, setShowBcc] = useState(seed.bcc.length > 0);
  const [files, setFiles] = useState<File[]>([]);
  const [storedAttachments, setStoredAttachments] = useState<StoredAttachment[]>(seed.attachments ?? []);
  const [draft, setDraft] = useState<DraftReference | undefined>(seed.draft);
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [status, setStatus] = useState(seed.mode === "draft" ? "임시보관됨" : "");
  const [error, setError] = useState("");
  const [activeRecipient, setActiveRecipient] = useState<"to" | "cc" | "bcc" | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const messageHtml = useRef(seed.messageHtml ?? (seed.message ? plainTextHtml(seed.message) : ""));
  const revision = useRef(0);
  const savePromise = useRef<Promise<boolean> | null>(null);
  const fieldId = useId();

  const splitAddresses = useCallback((value: string) => value.split(/[;,]/).map((item) => item.trim()).filter(Boolean), []);
  function recipientSuggestions(value: string) {
    const query = value.split(/[;,]/).at(-1)?.trim().toLowerCase() ?? "";
    if (!query) return [];
    return contacts.filter((contact) => contact.email.toLowerCase().includes(query) || contact.name.toLowerCase().includes(query)).slice(0, 6);
  }
  function selectContact(field: "to" | "cc" | "bcc", value: string, contact: Contact) {
    const separator = Math.max(value.lastIndexOf(","), value.lastIndexOf(";"));
    const prefix = separator >= 0 ? `${value.slice(0, separator + 1)} ` : "";
    const next = `${prefix}${contact.email}, `;
    if (field === "to") setTo(next);
    if (field === "cc") setCc(next);
    if (field === "bcc") setBcc(next);
    setActiveRecipient(null);
    markDirty();
  }
  const markDirty = useCallback(() => {
    revision.current += 1;
    setDirty(true);
    setStatus("저장 대기 중");
  }, []);

  useEffect(() => {
    if (editor.current) editor.current.innerHTML = messageHtml.current;
  }, []);

  function addFiles(incoming: File[]) {
    const usable = incoming.filter((file) => file.size > 0);
    const totalBytes = [...files, ...usable].reduce((sum, file) => sum + file.size, 0) + storedAttachments.reduce((sum, item) => sum + (item.size ?? 0), 0);
    if (usable.some((file) => file.size > 20 * 1024 * 1024) || totalBytes > 25 * 1024 * 1024) {
      setError("첨부파일은 개별 20MB, 전체 25MB까지 가능합니다.");
      return;
    }
    setFiles((current) => [...current, ...usable]);
    markDirty();
  }

  function syncEditor() {
    if (!editor.current) return;
    setMessage(editor.current.innerText.replace(/\u00a0/g, " "));
    messageHtml.current = editor.current.innerHTML;
    markDirty();
  }

  function format(command: string, value?: string) {
    editor.current?.focus();
    document.execCommand(command, false, value);
    syncEditor();
  }

  function addLink() {
    const selectedText = window.getSelection()?.toString().trim();
    if (!selectedText) {
      setError("링크로 만들 텍스트를 먼저 선택해주세요.");
      return;
    }
    const entered = window.prompt("연결할 주소를 입력하세요.", "https://");
    if (!entered) return;
    const href = /^[a-z][a-z0-9+.-]*:/i.test(entered) ? entered : `https://${entered}`;
    if (!/^(https?:|mailto:)/i.test(href)) {
      setError("http, https 또는 mailto 주소만 사용할 수 있습니다.");
      return;
    }
    setError("");
    format("createLink", href);
  }

  function pasteIntoEditor(event: ClipboardEvent<HTMLDivElement>) {
    const imageItem = Array.from(event.clipboardData.items).find((item) => item.kind === "file" && item.type.startsWith("image/"));
    const image = imageItem?.getAsFile();
    if (!image) return;
    event.preventDefault();
    if (image.size > 5 * 1024 * 1024) {
      setError("본문에 붙여넣는 이미지는 5MB까지 가능합니다.");
      return;
    }
    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
    const reader = new FileReader();
    reader.onload = () => {
      if (range && selection) {
        selection.removeAllRanges();
        selection.addRange(range);
      }
      editor.current?.focus();
      document.execCommand("insertImage", false, String(reader.result));
      syncEditor();
    };
    reader.readAsDataURL(image);
  }

  const buildForm = useCallback(() => {
    const form = new FormData();
    form.set("payload", JSON.stringify({
      to: splitAddresses(to),
      cc: splitAddresses(cc),
      bcc: splitAddresses(bcc),
      subject,
      text: seed.original ? `${message}${message.trim() ? "\n\n" : ""}${originalMessageText(seed.original)}` : message,
      html: seed.original ? composedHtml(messageHtml.current || plainTextHtml(message), seed.original) : (messageHtml.current || undefined),
      inReplyTo: seed.inReplyTo,
      references: seed.references,
      attachmentRefs: storedAttachments,
      draft,
    }));
    for (const file of files) form.append("files", file, file.name);
    return form;
  }, [bcc, cc, draft, files, message, seed.inReplyTo, seed.original, seed.references, splitAddresses, storedAttachments, subject, to]);

  const saveDraft = useCallback((): Promise<boolean> => {
    if (sending) return Promise.resolve(false);
    if (savePromise.current) return savePromise.current;
    const hasContent = Boolean(to.trim() || cc.trim() || bcc.trim() || subject.trim() || message.trim() || files.length || storedAttachments.length);
    if (!hasContent) return Promise.resolve(true);
    const submittedFiles = files;
    const savedRevision = revision.current;
    const task = (async () => {
      setSaving(true);
      setError("");
      setStatus("임시저장 중...");
      try {
        const response = await fetch("/api/mail/drafts", { method: "POST", body: buildForm() });
        if (!response.ok) throw new Error("임시보관함에 저장하지 못했습니다.");
        const body = await response.json() as { draft: DraftReference & { attachments: StoredAttachment[] } };
        setDraft({ folder: body.draft.folder, uid: body.draft.uid });
        setStoredAttachments(body.draft.attachments);
        setFiles((current) => current.filter((file) => !submittedFiles.includes(file)));
        if (revision.current === savedRevision) setDirty(false);
        setStatus("임시보관됨");
        onDraftSaved();
        return true;
      } catch (cause) {
        setStatus("저장 실패");
        setError(cause instanceof Error ? cause.message : "임시보관함에 저장하지 못했습니다.");
        return false;
      } finally {
        setSaving(false);
      }
    })();
    savePromise.current = task;
    void task.finally(() => {
      if (savePromise.current === task) savePromise.current = null;
    });
    return task;
  }, [bcc, buildForm, cc, files, message, onDraftSaved, sending, storedAttachments.length, subject, to]);

  useEffect(() => {
    if (!dirty || saving || sending) return;
    const timer = window.setTimeout(() => void saveDraft(), 2000);
    return () => window.clearTimeout(timer);
  }, [dirty, saveDraft, saving, sending]);

  async function closeComposer(): Promise<boolean> {
    const hasContent = Boolean(to.trim() || cc.trim() || bcc.trim() || subject.trim() || message.trim() || files.length || storedAttachments.length);
    if (dirty && !hasContent && draft) {
      const params = new URLSearchParams({ folder: draft.folder, uid: String(draft.uid) });
      const response = await fetch(`/api/mail/drafts?${params}`, { method: "DELETE" });
      if (!response.ok) { setError("빈 임시보관 메일을 삭제하지 못했습니다."); return false; }
      onDraftSaved();
    } else if (dirty) {
      let requestedRevision: number;
      do {
        requestedRevision = revision.current;
        if (!(await saveDraft())) return false;
        await Promise.resolve();
      } while (revision.current !== requestedRevision);
    }
    onClose();
    return true;
  }

  useImperativeHandle(ref, () => ({ close: closeComposer }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSending(true);
    setError("");
    try {
      const response = await fetch("/api/mail/send", { method: "POST", body: buildForm() });
      if (!response.ok) throw new Error("메일을 보내지 못했습니다. 주소와 서버 설정을 확인해주세요.");
      const body = await response.json() as { sentSaved?: boolean };
      onSent(body.sentSaved === true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "메일을 보내지 못했습니다.");
    } finally {
      setSending(false);
    }
  }

  function dropFiles(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    addFiles(Array.from(event.dataTransfer.files));
  }

  const modeLabel = seed.mode === "reply" ? "답장" : seed.mode === "replyAll" ? "전체답장" : seed.mode === "forward" ? "전달" : seed.mode === "draft" ? "임시보관 메일" : "새 메시지";

  return <form className="composer" aria-label={modeLabel} onSubmit={submit}>
    <header>
      <div className="compose-heading"><button className="compose-back" type="button" onClick={() => void closeComposer()} aria-label="작성 화면 닫기" title="작성 화면 닫기"><ArrowLeft size={18} /></button><span className="compose-status" /><strong>{modeLabel}</strong></div>
      <span className="compose-save-state">{saving ? "저장 중..." : status || "작성 중"}</span>
    </header>
    <div className="compose-surface">
      <div className="compose-fields">
        <div className="compose-field">
          <label htmlFor={`${fieldId}-to`}>받는 사람</label>
          <input id={`${fieldId}-to`} autoFocus value={to} onFocus={() => setActiveRecipient("to")} onBlur={() => window.setTimeout(() => setActiveRecipient(null), 120)} onChange={(event) => { setTo(event.target.value); setActiveRecipient("to"); markDirty(); }} placeholder="이메일 주소 입력" required />
          {activeRecipient === "to" && recipientSuggestions(to).length ? <div className="recipient-suggestions">{recipientSuggestions(to).map((contact) => <button key={contact.email} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => selectContact("to", to, contact)}><strong>{contact.name || contact.email}</strong>{contact.name ? <span>{contact.email}</span> : null}</button>)}</div> : null}
          <div className="recipient-toggles">{!showCc ? <button type="button" onClick={() => setShowCc(true)}>참조</button> : null}{!showBcc ? <button type="button" onClick={() => setShowBcc(true)}>숨은참조</button> : null}</div>
        </div>
        {showCc ? <div className="compose-field"><label htmlFor={`${fieldId}-cc`}>참조</label><input id={`${fieldId}-cc`} value={cc} onFocus={() => setActiveRecipient("cc")} onBlur={() => window.setTimeout(() => setActiveRecipient(null), 120)} onChange={(event) => { setCc(event.target.value); setActiveRecipient("cc"); markDirty(); }} placeholder="참조할 이메일 주소" />{activeRecipient === "cc" && recipientSuggestions(cc).length ? <div className="recipient-suggestions">{recipientSuggestions(cc).map((contact) => <button key={contact.email} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => selectContact("cc", cc, contact)}><strong>{contact.name || contact.email}</strong>{contact.name ? <span>{contact.email}</span> : null}</button>)}</div> : null}<button className="remove-recipient-field" type="button" aria-label="참조 닫기" onClick={() => { setShowCc(false); setCc(""); markDirty(); }}><X size={14} /></button></div> : null}
        {showBcc ? <div className="compose-field"><label htmlFor={`${fieldId}-bcc`}>숨은참조</label><input id={`${fieldId}-bcc`} value={bcc} onFocus={() => setActiveRecipient("bcc")} onBlur={() => window.setTimeout(() => setActiveRecipient(null), 120)} onChange={(event) => { setBcc(event.target.value); setActiveRecipient("bcc"); markDirty(); }} placeholder="숨은참조할 이메일 주소" />{activeRecipient === "bcc" && recipientSuggestions(bcc).length ? <div className="recipient-suggestions">{recipientSuggestions(bcc).map((contact) => <button key={contact.email} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => selectContact("bcc", bcc, contact)}><strong>{contact.name || contact.email}</strong>{contact.name ? <span>{contact.email}</span> : null}</button>)}</div> : null}<button className="remove-recipient-field" type="button" aria-label="숨은참조 닫기" onClick={() => { setShowBcc(false); setBcc(""); markDirty(); }}><X size={14} /></button></div> : null}
        <div className="compose-field subject-field"><label htmlFor={`${fieldId}-subject`}>제목</label><input id={`${fieldId}-subject`} value={subject} onChange={(event) => { setSubject(event.target.value); markDirty(); }} placeholder="제목을 입력하세요" /></div>
      </div>
      <div className={`compose-editor ${dragging ? "is-dragging" : ""}`} onDragEnter={() => setDragging(true)} onDragOver={(event) => event.preventDefault()} onDragLeave={() => setDragging(false)} onDrop={dropFiles}>
        <div className="compose-toolbar" role="toolbar" aria-label="본문 서식">
          <button type="button" aria-label="굵게" title="굵게" onMouseDown={(event) => event.preventDefault()} onClick={() => format("bold")}><Bold size={15} /></button>
          <button type="button" aria-label="기울임" title="기울임" onMouseDown={(event) => event.preventDefault()} onClick={() => format("italic")}><Italic size={15} /></button>
          <button type="button" aria-label="밑줄" title="밑줄" onMouseDown={(event) => event.preventDefault()} onClick={() => format("underline")}><Underline size={15} /></button>
          <span />
          <button type="button" aria-label="글머리 기호" title="글머리 기호" onMouseDown={(event) => event.preventDefault()} onClick={() => format("insertUnorderedList")}><ListIcon size={16} /></button>
          <button type="button" aria-label="번호 목록" title="번호 목록" onMouseDown={(event) => event.preventDefault()} onClick={() => format("insertOrderedList")}><ListOrdered size={16} /></button>
          <button type="button" aria-label="인용문" title="인용문" onMouseDown={(event) => event.preventDefault()} onClick={() => format("formatBlock", "blockquote")}><Quote size={15} /></button>
          <span />
          <button type="button" aria-label="링크 삽입" title="링크 삽입" onMouseDown={(event) => event.preventDefault()} onClick={addLink}><Link2 size={15} /></button>
          <button type="button" aria-label="서식 지우기" title="서식 지우기" onMouseDown={(event) => event.preventDefault()} onClick={() => format("removeFormat")}><RemoveFormatting size={15} /></button>
        </div>
        <div ref={editor} className="compose-rich-input" contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" data-placeholder="메시지를 작성하세요..." onInput={syncEditor} onPaste={pasteIntoEditor} />
        {seed.original ? <section className="original-message"><div className="original-message-title">-----Original Message-----</div><dl><div><dt>From:</dt><dd>{seed.original.from}</dd></div><div><dt>To:</dt><dd>{seed.original.to}</dd></div><div><dt>Cc:</dt><dd>{seed.original.cc}</dd></div><div><dt>Sent:</dt><dd>{seed.original.sent}</dd></div><div><dt>Subject:</dt><dd>{seed.original.subject}</dd></div></dl>{seed.original.html ? <div className="mail-body rich-mail-body" dangerouslySetInnerHTML={{ __html: seed.original.html }} /> : <div className="original-message-text">{seed.original.text}</div>}</section> : null}
      </div>
      {storedAttachments.length || files.length ? <div className="compose-attachments">{storedAttachments.map((item) => <span key={`${item.folder}-${item.uid}-${item.part}`}><Paperclip size={12} />{item.filename}<button type="button" aria-label={`${item.filename} 제거`} title={`${item.filename} 제거`} onClick={() => { setStoredAttachments((current) => current.filter((attachment) => attachment !== item)); markDirty(); }}><X size={11} /></button></span>)}{files.map((file, index) => <span key={`${file.name}-${file.size}-${index}`}><Paperclip size={12} />{file.name}<button type="button" aria-label={`${file.name} 제거`} title={`${file.name} 제거`} onClick={() => { setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index)); markDirty(); }}><X size={11} /></button></span>)}</div> : null}
      {error ? <div className="login-error compose-error">{error}</div> : null}
    </div>
    <footer><div><input ref={fileInput} type="file" multiple hidden onChange={(event) => { addFiles(Array.from(event.target.files ?? [])); event.target.value = ""; }} /><button className="attach-button" type="button" onClick={() => fileInput.current?.click()}><Paperclip size={15} />파일 첨부</button><button className="draft-button" type="button" disabled={saving || sending} onClick={() => void saveDraft()}><Save size={14} />임시저장</button></div><button className="send-button" type="submit" disabled={sending || saving}>{sending ? "보내는 중..." : "보내기"}<Send size={15} /></button></footer>
  </form>;
});
