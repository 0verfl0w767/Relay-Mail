import "server-only";

import { z } from "zod";
import type { OutgoingMessageInput, UploadedAttachment } from "./mail";

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
const MAX_REQUEST_BYTES = 28 * 1024 * 1024;
const safeHeader = z.string().max(998).refine((value) => !/[\r\n]/.test(value));
const storedAttachment = z.object({
  folder: z.string().min(1).max(255),
  uid: z.number().int().positive(),
  part: z.string().regex(/^\d+(?:\.\d+)*$/),
  filename: z.string().min(1).max(255),
  contentType: z.string().min(1).max(255),
  size: z.number().int().nonnegative().optional(),
});

function metadataSchema(draft: boolean) {
  const address = draft ? z.string().trim().max(320) : z.email().refine((value) => !/[\r\n]/.test(value));
  return z.object({
    to: z.array(address).max(100).default([]),
    cc: z.array(address).max(100).optional(),
    bcc: z.array(address).max(100).optional(),
    subject: safeHeader.default(""),
    text: z.string().max(2_000_000).optional(),
    html: z.string().max(2_000_000).optional(),
    inReplyTo: safeHeader.optional(),
    references: z.array(safeHeader).max(100).optional(),
    attachmentRefs: z.array(storedAttachment).max(50).optional(),
    draft: z.object({ folder: z.string().min(1).max(255), uid: z.number().int().positive() }).optional(),
  }).refine((value) => draft || value.to.length > 0, { message: "At least one recipient is required", path: ["to"] });
}

export async function parseOutgoingRequest(request: Request, options: { draft?: boolean } = {}): Promise<OutgoingMessageInput> {
  const isDraft = options.draft === true;
  const contentType = request.headers.get("content-type") ?? "";
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) throw new Error("Message request is too large");
  if (contentType.includes("application/json")) return metadataSchema(isDraft).parse(await request.json());
  const form = await request.formData();
  const payload = form.get("payload");
  if (typeof payload !== "string") throw new Error("Message payload is missing");
  const metadata = metadataSchema(isDraft).parse(JSON.parse(payload));
  const attachments: UploadedAttachment[] = [];
  let total = 0;
  for (const entry of form.getAll("files")) {
    if (!(entry instanceof File) || entry.size === 0) continue;
    if (entry.size > MAX_FILE_BYTES) throw new Error(`${entry.name} exceeds the 20 MB per-file limit`);
    total += entry.size;
    if (total > MAX_TOTAL_BYTES) throw new Error("Attachments exceed the 25 MB total limit");
    attachments.push({ filename: entry.name.slice(0, 255) || "attachment", contentType: entry.type || "application/octet-stream", content: Buffer.from(await entry.arrayBuffer()) });
  }
  return { ...metadata, attachments };
}
