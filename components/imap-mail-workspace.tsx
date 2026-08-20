"use client";

import { FormEvent, useCallback, useEffect, useId, useMemo, useRef, useState, type ButtonHTMLAttributes, type DragEvent } from "react";
import {
  Archive, ArrowLeft, Check, ChevronLeft, ChevronRight, Download,
  Forward, Inbox, LoaderCircle, LogOut, Mail, MailCheck, Menu, Paperclip, PenLine,
  PanelLeftClose, PanelLeftOpen, RefreshCw, Reply, ReplyAll, RotateCcw, Save, Search, Send, ShieldAlert, ShieldCheck,
  SlidersHorizontal, Star, Trash2, X,
} from "lucide-react";
import { useRouter } from "next/navigation";

const PAGE_SIZE = 50;
type Filter = "all" | "unread" | "attachment";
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
  hasAttachment: boolean;
  size: number;
};
type MessageAttachment = {
  index: number;
  part: string | null;
  filename: string;
  contentType: string;
  size: number;
  contentId?: string;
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
  inReplyTo?: string;
  references?: string[];
  attachments?: StoredAttachment[];
  draft?: DraftReference;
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

function quoteText(text: string) {
  return text.split("\n").map((line) => `> ${line}`).join("\n");
}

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
  const [messageListCollapsed, setMessageListCollapsed] = useState(false);
  const [showRichHtml, setShowRichHtml] = useState(true);
  const [selectedUids, setSelectedUids] = useState<Set<number>>(() => new Set());
  const searchInput = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<number | null>(null);
  const viewRef = useRef({ folderPath: "", page: 1, query: "" });

  const handleUnauthorized = useCallback((response: Response) => {
    if (response.status !== 401) return false;
    router.replace("/login");
    router.refresh();
    return true;
  }, [router]);

  const loadMessages = useCallback(async (path: string, nextPage = 1, search = "") => {
    if (!path) return;
    setLoading(true);
    setError("");
    setSelectedUid(null);
    setDetail(null);
    setSelectedUids(new Set());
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
      setError(cause instanceof Error ? cause.message : "메일 목록을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, [handleUnauthorized]);

  const loadFolders = useCallback(async () => {
    setError("");
    try {
      const response = await fetch("/api/mail/folders", { cache: "no-store" });
      if (handleUnauthorized(response)) return;
      if (!response.ok) throw new Error("메일함을 불러오지 못했습니다.");
      const body = await response.json() as { folders: Folder[] };
      setFolders(body.folders);
      const inbox = body.folders.find((item) => folderKind(item) === "inbox") ?? body.folders[0];
      if (inbox) setFolderPath((current) => current || inbox.path);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "메일함을 불러오지 못했습니다.");
      setLoading(false);
    }
  }, [handleUnauthorized]);

  useEffect(() => { void loadFolders(); }, [loadFolders]);
  useEffect(() => {
    try {
      setMessageListCollapsed(window.localStorage.getItem("webmail:message-list-collapsed") === "1");
    } catch {
      setMessageListCollapsed(false);
    }
  }, []);
  useEffect(() => {
    if (!folderPath) return;
    const timer = window.setTimeout(() => void loadMessages(folderPath, 1, query), query ? 350 : 0);
    return () => window.clearTimeout(timer);
  }, [folderPath, loadMessages, query]);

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

  const visibleMessages = useMemo(() => messages.filter((message) => filter === "all" || (filter === "unread" && message.unread) || (filter === "attachment" && message.hasAttachment)), [filter, messages]);
  const selected = messages.find((message) => message.uid === selectedUid) ?? null;
  const currentFolder = folders.find((item) => item.path === folderPath);
  const currentKind = folderKind(currentFolder);
  const inboxPath = folders.find((item) => folderKind(item) === "inbox")?.path;
  const archivePath = folders.find((item) => folderKind(item) === "archive")?.path;
  const trashPath = folders.find((item) => folderKind(item) === "trash")?.path;
  const junkPath = folders.find((item) => folderKind(item) === "junk")?.path;
  const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const selectedMessages = messages.filter((message) => selectedUids.has(message.uid));
  const visibleUids = visibleMessages.map((message) => message.uid);
  const allVisibleSelected = visibleUids.length > 0 && visibleUids.every((uid) => selectedUids.has(uid));

  function flash(message: string, undo?: () => Promise<void>) {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToast({ message, undo });
    toastTimer.current = window.setTimeout(() => setToast(null), undo ? 6500 : 3000);
  }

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
    if (mode === "forward") {
      setComposer({
        id: crypto.randomUUID(),
        mode,
        to: [],
        cc: [],
        bcc: [],
        subject: subjectWithPrefix(detail.subject, "Fwd"),
        message: `\n\n---------- 전달된 메시지 ----------\n보낸 사람: ${detail.from}\n날짜: ${timestamp}\n제목: ${detail.subject}\n받는 사람: ${detail.to}\n\n${detail.text}`,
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
      message: `\n\n${timestamp}, ${detail.from}님이 작성:\n${quoteText(detail.text)}`,
      inReplyTo: detail.messageId ?? undefined,
      references,
    });
  }

  async function chooseMessage(message: MessageSummary) {
    setShowRichHtml(true);
    setSelectedUid(message.uid);
    setMobileReader(true);
    setReaderLoading(true);
    setDetail(null);
    setMessages((items) => items.map((item) => item.uid === message.uid ? { ...item, unread: false } : item));
    try {
      const response = await fetch(`/api/mail/messages/${message.uid}?folder=${encodeURIComponent(folderPath)}`, { cache: "no-store" });
      if (handleUnauthorized(response)) return;
      if (!response.ok) throw new Error("메일을 열지 못했습니다.");
      const body = await response.json() as { message: MessageDetail };
      setDetail(body.message);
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
          inReplyTo: body.message.inReplyTo ?? undefined,
          references: body.message.references,
          attachments: attachmentReferences(folderPath, message.uid, body.message.attachments),
          draft: { folder: folderPath, uid: message.uid },
        });
        setMobileReader(false);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "메일을 열지 못했습니다.");
    } finally {
      setReaderLoading(false);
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

  return <main className={`workspace-shell ${mobileReader || composer ? "mobile-reader-open" : ""} ${messageListCollapsed ? "message-list-collapsed" : ""}`}>
    <header className="topbar">
      <div className="brand-lockup"><span className="brand-mark"><Mail size={18} /></span><span>{brandName}</span></div>
      <IconButton className="mobile-menu" label={mobileMenu ? "메뉴 닫기" : "메뉴 열기"} onClick={() => setMobileMenu((value) => !value)}><Menu size={20} /></IconButton>
      <label className={`searchbox ${mobileSearch ? "mobile-expanded" : ""}`} onClick={openMobileSearch}><Search size={18} /><input ref={searchInput} aria-label="메일 검색" placeholder="현재 메일함 전체 검색" value={query} onChange={(event) => setQuery(event.target.value)} />{query || mobileSearch ? <IconButton label={mobileSearch ? "검색 닫기" : "검색어 지우기"} onClick={(event) => { event.preventDefault(); event.stopPropagation(); setQuery(""); setMobileSearch(false); }}><X size={14} /></IconButton> : <kbd>/</kbd>}</label>
      <div className="topbar-actions"><IconButton className="icon-button" label="새로고침" onClick={refreshCurrent}><RefreshCw size={18} /></IconButton><IconButton className="icon-button" label="로그아웃" onClick={() => void logout()}><LogOut size={18} /></IconButton><div className="profile-block"><div><strong>{accountEmail.split("@")[0]}</strong><small>{accountEmail}</small></div><span className="avatar">{initials(accountEmail)}</span></div></div>
    </header>

    {mobileMenu ? <button className="mobile-menu-backdrop" aria-label="메뉴 닫기" onClick={() => setMobileMenu(false)} /> : null}
    <aside className={`sidebar ${mobileMenu ? "mobile-open" : ""}`}>
      <button className="compose-button" onClick={() => { newComposer(); setMobileMenu(false); }}><PenLine size={18} /> 새 메일</button>
      <nav aria-label="메일함"><p className="nav-label">메일함</p>{folders.map((item) => { const Icon = folderIcon(item); return <button key={item.path} className={folderPath === item.path ? "nav-item active" : "nav-item"} onClick={() => { setFolderPath(item.path); setMobileReader(false); setMobileMenu(false); }}><Icon size={17} /><span>{folderLabel(item)}</span>{item.unread ? <b>{item.unread}</b> : null}</button>; })}</nav>
    </aside>

    <section id="message-list" className="message-list" aria-label="메일 목록">
      <div className="list-heading"><div><h1>{currentFolder ? folderLabel(currentFolder) : "메일함"}</h1><p>{query ? `검색 결과 ${total}개` : `메일 ${total}개`}</p></div><div className="list-actions">{currentKind === "trash" && total > 0 ? <button className="empty-trash-button" onClick={() => void emptyCurrentTrash()}><Trash2 size={14} />휴지통 비우기</button> : null}<IconButton className="collapse-list-button" label="메일 목록 접기" aria-controls="message-list" aria-expanded={true} onClick={toggleMessageList}><PanelLeftClose size={17} /></IconButton><IconButton label="새로고침" onClick={refreshCurrent}><RefreshCw size={17} /></IconButton><IconButton label={filtersOpen ? "필터 숨기기" : "필터 보기"} onClick={() => setFiltersOpen((value) => !value)}><SlidersHorizontal size={17} /></IconButton></div></div>
      {filtersOpen ? <div className="filter-row">{([["all", "전체"], ["unread", "읽지 않음"], ["attachment", "첨부"]] as const).map(([key, label]) => <button key={key} className={filter === key ? "selected" : ""} onClick={() => setFilter(key)}>{label}</button>)}</div> : null}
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
      <div className="messages">{loading ? <div className="empty-list"><LoaderCircle className="spin" size={24} /><strong>메일을 불러오는 중입니다</strong></div> : error ? <div className="empty-list"><Mail size={24} /><strong>{error}</strong><button onClick={refreshCurrent}>다시 시도</button></div> : visibleMessages.length ? visibleMessages.map((message, index) => <article key={message.uid} className={`message-card ${selectedUid === message.uid ? "selected" : ""} ${selectedUids.has(message.uid) ? "selected-for-bulk" : ""}`} onClick={() => void chooseMessage(message)} onKeyDown={(event) => { if (event.currentTarget !== event.target) return; if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void chooseMessage(message); } }} tabIndex={0}><input className="message-select" type="checkbox" checked={selectedUids.has(message.uid)} aria-label={`${message.subject} 선택`} onClick={(event) => event.stopPropagation()} onChange={() => toggleMessage(message.uid)} /><span className={`sender-avatar ${tones[index % tones.length]}`}>{initials(message.sender)}</span><div className="message-copy"><div className="message-meta"><strong>{message.sender}</strong><time>{formatDate(message.receivedAt)}</time></div><h2>{message.subject}</h2><p>{message.email}{message.hasAttachment ? ` · 첨부파일 · ${sizeText(message.size)}` : ""}</p></div><IconButton className={`star-button ${message.starred ? "is-starred" : ""}`} label={message.starred ? "중요 표시 해제" : "중요 표시"} tooltipSide="top" onClick={(event) => { event.stopPropagation(); void updateSelected(message.starred ? "unstar" : "star", message); }}><Star size={13} fill={message.starred ? "currentColor" : "none"} /></IconButton>{message.unread ? <span className="unread-dot" /> : null}</article>) : <div className="empty-list"><Mail size={24} /><strong>{query ? "검색 결과가 없습니다" : "메일이 없습니다"}</strong><span>현재 메일함이나 필터를 확인해보세요.</span></div>}</div>
      <div className="list-pagination"><IconButton label="이전 페이지" tooltipSide="top" disabled={page <= 1 || loading} onClick={() => void loadMessages(folderPath, page - 1, query)}><ChevronLeft size={16} /></IconButton><span>{page} / {maxPage}</span><IconButton label="다음 페이지" tooltipSide="top" disabled={page >= maxPage || loading} onClick={() => void loadMessages(folderPath, page + 1, query)}><ChevronRight size={16} /></IconButton></div>
    </section>

    <article className="reader">{messageListCollapsed ? <IconButton className="reader-list-toggle" label="메일 목록 펼치기" aria-controls="message-list" aria-expanded={false} onClick={toggleMessageList}><PanelLeftOpen size={18} /></IconButton> : null}{composer ? <RealComposer key={composer.id} seed={composer} onClose={() => setComposer(null)} onSent={(sentSaved) => { setComposer(null); refreshCurrent(); flash(sentSaved ? "메일을 보내고 보낸편지함에 저장했습니다." : "메일은 보냈지만 보낸편지함에 저장하지 못했습니다."); }} onDraftSaved={() => { void loadFolders(); if (folderKind(currentFolder) === "drafts") void loadMessages(folderPath, page, query); }} /> : readerLoading ? <div className="empty-reader"><LoaderCircle className="spin" size={28} /><p>메일을 여는 중입니다.</p></div> : selected && detail ? <><div className="reader-toolbar"><div>
      <IconButton className="back-button" label="목록으로" onClick={() => setMobileReader(false)}><ArrowLeft size={18} /></IconButton>
      <IconButton label="답장" onClick={() => openReply("reply")}><Reply size={18} /></IconButton><IconButton label="전체 답장" onClick={() => openReply("replyAll")}><ReplyAll size={18} /></IconButton><IconButton label="전달" onClick={() => openReply("forward")}><Forward size={18} /></IconButton>
      {(currentKind === "archive" || currentKind === "trash" || currentKind === "junk") && inboxPath ? <IconButton label={currentKind === "junk" ? "스팸 아님 · 받은편지함으로 이동" : "받은편지함으로 복원"} onClick={() => void performMailboxAction([selected.uid], "restore", "받은편지함으로 옮겼습니다.")}><RotateCcw size={18} /></IconButton> : null}
      {currentKind !== "archive" && currentKind !== "trash" && currentKind !== "drafts" && archivePath ? <IconButton label="보관" onClick={() => void performMailboxAction([selected.uid], "archive", "보관했습니다.")}><Archive size={18} /></IconButton> : null}
      {currentKind !== "junk" && currentKind !== "trash" && currentKind !== "drafts" && currentKind !== "sent" && junkPath ? <IconButton label="스팸으로 이동" onClick={() => void performMailboxAction([selected.uid], "spam", "스팸함으로 옮겼습니다.")}><ShieldAlert size={18} /></IconButton> : null}
      {currentKind === "trash" ? <IconButton label="영구삭제" onClick={() => void permanentlyDelete([selected.uid])}><Trash2 size={18} /></IconButton> : trashPath ? <IconButton label="휴지통으로 이동" onClick={() => void performMailboxAction([selected.uid], "delete", "휴지통으로 옮겼습니다.")}><Trash2 size={18} /></IconButton> : null}
    </div><div><IconButton label="읽지 않음으로 표시" onClick={() => void updateSelected("unread")}><Mail size={18} /></IconButton><IconButton label={selected.starred ? "중요 표시 해제" : "중요 표시"} onClick={() => void updateSelected(selected.starred ? "unstar" : "star")}><Star size={18} fill={selected.starred ? "currentColor" : "none"} /></IconButton></div></div><div className="reader-content"><span className="eyebrow">{currentFolder ? folderLabel(currentFolder) : "메일"}</span><h2>{detail.subject}</h2><div className="sender-line"><span className="sender-avatar sky">{initials(selected.sender)}</span><div><strong>{selected.sender}</strong><p>{detail.from} · {detail.to || "나에게"}</p></div><time>{formatDate(detail.date, true)}</time></div>{detail.hasHtml ? <div className="privacy-note"><ShieldCheck size={15} /><span>{showRichHtml ? "원본 형식을 격리해서 표시 중입니다. 스크립트와 폼은 차단되며 링크는 새 탭에서 열립니다." : "외부 이미지는 개인정보 보호를 위해 차단됩니다."}</span><button onClick={() => setShowRichHtml((value) => !value)}>{showRichHtml ? "안전 보기" : "원본 형식 보기"}</button></div> : null}{showRichHtml && detail.hasHtml ? <iframe className="mail-frame" title={`${detail.subject} 원본 형식`} sandbox="allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" src={`/api/mail/messages/${selected.uid}/html?folder=${encodeURIComponent(folderPath)}`} /> : detail.html ? <div className="mail-body" dangerouslySetInnerHTML={{ __html: detail.html }} /> : <div className="mail-body">{detail.text.split(/\n{2,}/).map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div>}{detail.attachments.map((attachment) => attachment.part ? <a className="attachment-card" key={attachment.index} href={`/api/mail/messages/${selected.uid}/attachments/${encodeURIComponent(attachment.part)}?folder=${encodeURIComponent(folderPath)}`} download={attachment.filename}><span><Paperclip size={18} /></span><span><strong>{attachment.filename}</strong><small>{sizeText(attachment.size)} · {attachment.contentType}</small></span><Download size={16} /></a> : <div className="attachment-card" key={attachment.index}><span><Paperclip size={18} /></span><span><strong>{attachment.filename}</strong><small>{sizeText(attachment.size)} · 다운로드 정보 없음</small></span></div>)}<div className="reader-actions"><button onClick={() => openReply("reply")}><Reply size={15} />답장</button><button onClick={() => openReply("replyAll")}><ReplyAll size={15} />전체답장</button><button onClick={() => openReply("forward")}><Forward size={15} />전달</button></div></div></> : <div className="empty-reader"><Mail size={28} /><p>읽을 메일을 선택하세요.</p></div>}</article>

    {toast ? <div className="toast" role="status"><Check size={16} /><span>{toast.message}</span>{toast.undo ? <button onClick={() => { const action = toast.undo; setToast(null); void action?.(); }}><RotateCcw size={14} />실행 취소</button> : null}</div> : null}
  </main>;
}

function RealComposer({ seed, onClose, onSent, onDraftSaved }: { seed: ComposerSeed; onClose: () => void; onSent: (sentSaved: boolean) => void; onDraftSaved: () => void }) {
  const [to, setTo] = useState(seed.to.join(", "));
  const [cc, setCc] = useState(seed.cc.join(", "));
  const [bcc, setBcc] = useState(seed.bcc.join(", "));
  const [subject, setSubject] = useState(seed.subject);
  const [message, setMessage] = useState(seed.message);
  const [files, setFiles] = useState<File[]>([]);
  const [storedAttachments, setStoredAttachments] = useState<StoredAttachment[]>(seed.attachments ?? []);
  const [draft, setDraft] = useState<DraftReference | undefined>(seed.draft);
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [status, setStatus] = useState(seed.mode === "draft" ? "임시보관됨" : "");
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const revision = useRef(0);

  const splitAddresses = useCallback((value: string) => value.split(/[;,]/).map((item) => item.trim()).filter(Boolean), []);
  const markDirty = useCallback(() => {
    revision.current += 1;
    setDirty(true);
    setStatus("저장 대기 중");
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

  const buildForm = useCallback(() => {
    const form = new FormData();
    form.set("payload", JSON.stringify({
      to: splitAddresses(to),
      cc: splitAddresses(cc),
      bcc: splitAddresses(bcc),
      subject,
      text: message,
      inReplyTo: seed.inReplyTo,
      references: seed.references,
      attachmentRefs: storedAttachments,
      draft,
    }));
    for (const file of files) form.append("files", file, file.name);
    return form;
  }, [bcc, cc, draft, files, message, seed.inReplyTo, seed.references, splitAddresses, storedAttachments, subject, to]);

  const saveDraft = useCallback(async () => {
    if (saving || sending) return false;
    const hasContent = Boolean(to.trim() || cc.trim() || bcc.trim() || subject.trim() || message.trim() || files.length || storedAttachments.length);
    if (!hasContent) return true;
    const submittedFiles = files;
    const savedRevision = revision.current;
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
  }, [bcc, buildForm, cc, files, message, onDraftSaved, saving, sending, storedAttachments.length, subject, to]);

  useEffect(() => {
    if (!dirty || saving || sending) return;
    const timer = window.setTimeout(() => void saveDraft(), 2000);
    return () => window.clearTimeout(timer);
  }, [dirty, saveDraft, saving, sending]);

  async function closeComposer() {
    const hasContent = Boolean(to.trim() || cc.trim() || bcc.trim() || subject.trim() || message.trim() || files.length || storedAttachments.length);
    if (dirty && !hasContent && draft) {
      const params = new URLSearchParams({ folder: draft.folder, uid: String(draft.uid) });
      const response = await fetch(`/api/mail/drafts?${params}`, { method: "DELETE" });
      if (!response.ok) { setError("빈 임시보관 메일을 삭제하지 못했습니다."); return; }
      onDraftSaved();
    } else if (dirty && !(await saveDraft())) return;
    onClose();
  }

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

  function dropFiles(event: DragEvent<HTMLTextAreaElement>) {
    event.preventDefault();
    setDragging(false);
    addFiles(Array.from(event.dataTransfer.files));
  }

  const modeLabel = seed.mode === "reply" ? "답장" : seed.mode === "replyAll" ? "전체답장" : seed.mode === "forward" ? "전달" : seed.mode === "draft" ? "임시보관 메일" : "새 메시지";

  return <form className="composer" aria-label={modeLabel} onSubmit={submit}>
    <header><button className="compose-back" type="button" onClick={() => void closeComposer()} aria-label="작성 화면 닫기" title="작성 화면 닫기"><ArrowLeft size={18} /></button><div><span className="compose-status" />{modeLabel}</div></header>
    <div className="compose-fields">
      <label><span>받는 사람</span><input autoFocus value={to} onChange={(event) => { setTo(event.target.value); markDirty(); }} placeholder="name@example.com" required /></label>
      <label><span>참조</span><input value={cc} onChange={(event) => { setCc(event.target.value); markDirty(); }} placeholder="CC" /></label>
      <label><span>숨은참조</span><input value={bcc} onChange={(event) => { setBcc(event.target.value); markDirty(); }} placeholder="BCC" /></label>
      <label><span>제목</span><input value={subject} onChange={(event) => { setSubject(event.target.value); markDirty(); }} placeholder="제목을 입력하세요" /></label>
    </div>
    <textarea className={dragging ? "is-dragging" : ""} value={message} onChange={(event) => { setMessage(event.target.value); markDirty(); }} onDragEnter={() => setDragging(true)} onDragOver={(event) => event.preventDefault()} onDragLeave={() => setDragging(false)} onDrop={dropFiles} placeholder="메시지를 작성하세요..." />
    {storedAttachments.length || files.length ? <div className="compose-attachments">{storedAttachments.map((item) => <span key={`${item.folder}-${item.uid}-${item.part}`}><Paperclip size={12} />{item.filename}<button type="button" aria-label={`${item.filename} 제거`} title={`${item.filename} 제거`} onClick={() => { setStoredAttachments((current) => current.filter((attachment) => attachment !== item)); markDirty(); }}><X size={11} /></button></span>)}{files.map((file, index) => <span key={`${file.name}-${file.size}-${index}`}><Paperclip size={12} />{file.name}<button type="button" aria-label={`${file.name} 제거`} title={`${file.name} 제거`} onClick={() => { setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index)); markDirty(); }}><X size={11} /></button></span>)}</div> : null}
    {error ? <div className="login-error compose-error">{error}</div> : null}
    <footer><div><input ref={fileInput} type="file" multiple hidden onChange={(event) => { addFiles(Array.from(event.target.files ?? [])); event.target.value = ""; }} /><button className="attach-button" type="button" onClick={() => fileInput.current?.click()}><Paperclip size={15} />파일 첨부</button><button className="draft-button" type="button" disabled={saving || sending} onClick={() => void saveDraft()}><Save size={14} />{status || "임시저장"}</button></div><button className="send-button" type="submit" disabled={sending || saving}>{sending ? "보내는 중..." : "보내기"}<Send size={15} /></button></footer>
  </form>;
}
