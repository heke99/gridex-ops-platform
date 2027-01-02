// Extracted from edielMailboxPoller.ts; keep public imports on the facade module.

import { isDeepStrictEqual } from "node:util"
import { z } from "zod"
import { createHash, randomUUID } from "crypto"
import { inspectMimeStructure, isEncryptedMimePart } from './mimeStructure'
import { parseUna, stripUna } from '@/lib/ediel/core/una'
import { binaryToBuffer, decodeTextBytes, decodeTransferEncoding, rawSourceToText, toBinaryString } from './mimeCharset'
import { extractEdifactPayload, parseEdifactPayload, normalizeEdifactMessageCode } from "@/lib/inbound-mail/edielEmailParser"


import { supabaseService } from "@/lib/supabase/service"


export type EdielMailboxRow = {
  id: string;
  company_id: string | null;
  is_shared_platform_mailbox?: boolean | null;
  mailbox_name: string;
  email_address: string | null;
  imap_host: string | null;
  imap_port: number | null;
  smtp_host: string | null;
  smtp_port: number | null;
  smtp_from?: string | null;
  smtp_to?: string | null;
  mailbox_type?: string | null;
  tls_required?: boolean | null;
  username: string | null;
  secret_reference: string | null;
  environment: string;
  is_active: boolean;
  poll_interval_minutes: number;
  last_polled_at: string | null;
  last_successful_poll_at: string | null;
  last_error: string | null;
  locked_at: string | null;
  locked_by: string | null;
  lock_heartbeat_at?: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

export type InboundEmailAttachmentInput = {
  filename?: string | null;
  mimeType?: string | null;
  sizeBytes?: number | null;
  rawText?: string | null;
  isEdifactCandidate?: boolean;
  metadata?: Record<string, unknown>;
};

export type StoreInboundEmailInput = {
  mailboxId: string;
  companyId?: string | null;
  actorUserId?: string | null;
  environment?: string | null;
  internetMessageId?: string | null;
  fromAddress?: string | null;
  toAddress?: string | null;
  subject?: string | null;
  receivedAt?: string | null;
  rawEmail?: string | null;
  rawEdifactPayload?: string | null;
  bodyText?: string | null;
  bodyHtml?: string | null;
  hasAttachments?: boolean;
  attachments?: InboundEmailAttachmentInput[];
};

export type InboundProcessingJobRow = {
  id: string;
  company_id: string | null;
  mailbox_id: string | null;
  inbound_email_message_id: string | null;
  status: string;
  step: string | null;
  attempts_count: number;
  locked_at: string | null;
  locked_by: string | null;
  started_at: string | null;
  finished_at: string | null;
  error_message: string | null;
  review_resolved_at?: string | null;
  payload: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

export const MAILBOX_POLL_PARTIAL = "Delvis lyckad. IMAP-läsningen slutfördes men minst ett brev kunde inte sparas."

const partialPollNotices = new Set([
  MAILBOX_POLL_PARTIAL,
  "imap_transport_identity_bytes_conflict",
  "imap_verified_fetch_identity_missing",
  "imap_scan_source_storage_pending",
  "imap_scan_source_fetch_failed",
  "imap_scan_searched_uid_missing",
  "imap_scan_fetched_unexpected_uid",
  "imap_scan_retry_source_absent",
]);

export function isMailboxPollPartialNotice(value: string | null | undefined): boolean {
  return typeof value === "string" && partialPollNotices.has(value);
}

export type PollMailboxResult = {
  outcome: "complete" | "partial" | "failed" | "skipped_locked";
  mailboxId: string;
  mailboxName: string;
  environment: string;
  fetched: number;
  unseenFetched: number;
  seenRecentFetched: number;
  searchedSeenRecentSince: string | null;
  folder: string | null;
  stored: number;
  deduped: number;
  skippedLocked: boolean;
  inboundEmailMessageIds: string[];
  dedupedInboundEmailMessageIds: string[];
  processed: number;
  errors: string[];
};

export type MailboxPollDebugItem = {
  mailboxId: string;
  mailboxName: string;
  companyId: string | null;
  environment: string;
  lastPolledAt: string | null;
  lockedAt: string | null;
  pollIntervalMinutes: number;
  skipReason?: "locked" | "not_due";
};

export type InboundEngineRunResult = {
  workerId: string;
  startedAt: string;
  finishedAt: string;
  mailboxesChecked: number;
  configuredMailboxes: number;
  dueMailboxes: number;
  skippedLockedMailboxes: number;
  skippedNotDueMailboxes: number;
  fetchedMessages: number;
  storedEmails: number;
  dedupedEmails: number;
  processedJobs: number;
  failedJobs: number;
  overdueTasks: {
    ackOverdue: number; z04Overdue: number; z14Overdue: number;
    unavailable: Array<'ack_overdue' | 'z04_overdue' | 'z14_overdue'>; failedWrites: number;
  };
  inboundEmailMessageIds: string[];
  edielMessageIds: string[];
  debug: {
    configuredMailboxes: MailboxPollDebugItem[];
    dueMailboxes: MailboxPollDebugItem[];
    skippedLocked: MailboxPollDebugItem[];
    skippedNotDue: MailboxPollDebugItem[];
    messagesFetched: number;
    messagesStored: number;
    jobsProcessed: number;
    customerOperationJobs?: {
      claimed: number;
      completed: number;
      needsReview: number;
      failed: number;
      errors: string[];
    } | null;
    errorsByMailbox: Array<{
      mailboxId: string;
      mailboxName: string;
      errors: string[];
    }>;
    configurationError: string | null;
    mailboxStatus?: 'disabled';
    autoProcessedEdielMessages: number;
    answerQueueWarning?: import('./inboundAnswerQueue').AnswerWarning;
    autoProcessErrors: string[];
    deferredE66Requests?: number;
    e66RequestRetryStatus?: "idle" | "deferred" | "request_received" | "request_partial" | "replaced" | "cancelled" | "held" | "error";
  };
  results: PollMailboxResult[];
};

export const NO_ACTIVE_EDIEL_MAILBOX_ERROR =
  "No active Ediel mailbox is configured for this company/environment.";

export function nowIso(): string {
  return new Date().toISOString();
}

export function postgresErrorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object' || !('code' in error)) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

export function postgresErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (!error || typeof error !== 'object') return String(error ?? '');
  const candidate = error as { message?: unknown; details?: unknown; hint?: unknown };
  return [candidate.message, candidate.details, candidate.hint]
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .join(' ');
}

export function isPostgresUniqueViolation(error: unknown): boolean {
  return postgresErrorCode(error) === '23505';
}

export function isUnsafeBatch7aTransactionConflict(error: unknown): boolean {
  return postgresErrorMessage(error).includes('ux_ediel_batch7a_inbound_transaction');
}

export function bufferToUtf8(value: unknown): string | null {
  if (!value) return null;
  if (Buffer.isBuffer(value)) return value.toString("utf8");
  if (typeof value === "string") return value;
  if (value instanceof Uint8Array) return Buffer.from(value).toString("utf8");
  return null;
}

export function stringOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function isPlatformSharedMailbox(
  mailbox: Pick<EdielMailboxRow, "company_id" | "environment" | "metadata" | "is_shared_platform_mailbox">,
): boolean {
  if (mailbox.is_shared_platform_mailbox === true) return mailbox.company_id === null;
  // Preserve inbound compatibility without granting legacy rows outbound authority.
  const scope =
    typeof mailbox.metadata?.scope === "string" ? mailbox.metadata.scope : null;
  if (scope === "platform_shared") return mailbox.company_id === null;
  return mailbox.company_id === null && mailbox.environment === "test";
}

export function normalizeEnvironment(
  value: string | null | undefined,
): "test" | "production" | null {
  if (value === "test" || value === "production") return value;
  return null;
}

export function parseInboundDedupeFacts(rawPayload: string | null | undefined): {
  senderEdielId: string | null;
  receiverEdielId: string | null;
  interchangeReference: string | null;
  transactionReference: string | null;
  externalReference: string | null;
  messageFamily: string | null;
  messageCode: string | null;
} {
  if (!rawPayload) {
    return {
      senderEdielId: null,
      receiverEdielId: null,
      interchangeReference: null,
      transactionReference: null,
      externalReference: null,
      messageFamily: null,
      messageCode: null,
    };
  }

  try {
    const parsed = parseEdifactPayload(rawPayload);
    return {
      senderEdielId: parsed.senderEdielId,
      receiverEdielId: parsed.receiverEdielId,
      interchangeReference: parsed.interchangeReference,
      transactionReference: parsed.transactionReference,
      externalReference:
        parsed.bgmReference ??
        parsed.references.ACW?.[0] ??
        parsed.references.TN?.[0] ??
        parsed.references.LI?.[0] ??
        null,
      messageFamily:
        parsed.messageFamily === "OTHER" ? null : parsed.messageFamily,
      messageCode: parsed.messageCode,
    };
  } catch {
    return {
      senderEdielId: null,
      receiverEdielId: null,
      interchangeReference: null,
      transactionReference: null,
      externalReference: null,
      messageFamily: null,
      messageCode: null,
    };
  }
}

export function diagnosticMessageCode(messageFamily: unknown, messageCode: unknown): string {
  return normalizeEdifactMessageCode(
    typeof messageFamily === 'string' ? messageFamily : null,
    typeof messageCode === 'string' ? messageCode : null,
  )
}

export function resolveMailboxPasswordFromSecretReference(
  mailbox: Pick<EdielMailboxRow, "id" | "secret_reference" | "environment">,
): string | null {
  const reference = stringOrNull(mailbox.secret_reference);

  if (reference) {
    // An explicitly bound account must never borrow a different mailbox's fallback.
    const key = reference.startsWith("env:") ? reference.slice(4) : reference;
    return process.env[key] || null;
  }

  const mailboxSpecific =
    process.env[
      `EDIEL_MAILBOX_${mailbox.id.replace(/-/g, "_").toUpperCase()}_PASSWORD`
    ];
  return mailboxSpecific || null;
}

export function metadataText(
  mailbox: Pick<EdielMailboxRow, "metadata">,
  key: string,
): string | null {
  const value = mailbox.metadata?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function metadataBool(
  mailbox: Pick<EdielMailboxRow, "metadata">,
  key: string,
  fallback: boolean,
): boolean {
  const value = mailbox.metadata?.[key];
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    return ["true", "1", "yes", "on"].includes(value.toLowerCase());
  }
  return fallback;
}

type PollAccount = Pick<EdielMailboxRow, "company_id" | "environment" | "email_address" |
  "is_shared_platform_mailbox" | "imap_host" | "username"> & { secret_reference?: string | null };

function pollAccount(row: PollAccount) {
  const email = stringOrNull(row.email_address);
  const host = stringOrNull(row.imap_host);
  const user = stringOrNull(row.username);
  const environment = normalizeEnvironment(row.environment);
  // Only an already registered platform identity may supply missing settings.
  // Never mix an existing host or login with a different configured account.
  if (row.company_id === null && row.is_shared_platform_mailbox === true && environment && email
    && !host && !user && !stringOrNull(row.secret_reference)) {
    const prefix = 'GRIDEX_SHARED_EDIEL_' + environment.toUpperCase() + '_';
    const setting = (name: string) => stringOrNull(process.env[prefix + name]);
    const address = setting('EMAIL') ?? setting('IMAP_EMAIL');
    const configuredHost = setting('IMAP_HOST');
    if (address?.toLowerCase() === email.toLowerCase() && configuredHost) {
      return { host: configuredHost, user: setting('IMAP_USERNAME') ?? setting('IMAP_USER') ?? email, prefix };
    }
  }
  return { host, user: user ?? email, prefix: null };
}

export function resolveEffectiveMailboxForPolling(mailbox: EdielMailboxRow): EdielMailboxRow {
  const emailAddress = stringOrNull(mailbox.email_address);
  const { host: imapHost, user: username, prefix } = pollAccount(mailbox);
  let secretReference = stringOrNull(mailbox.secret_reference);
  if (!secretReference && prefix) {
    const boundKey = 'EDIEL_MAILBOX_' + mailbox.id.replace(/-/g, '_').toUpperCase() + '_PASSWORD';
    const key = [boundKey, prefix + 'IMAP_PASS', prefix + 'IMAP_PASSWORD'].find(name => process.env[name]);
    secretReference = key === boundKey ? 'env:' + key :
      stringOrNull(process.env[prefix + 'IMAP_SECRET_REFERENCE']) ?? (key ? 'env:' + key : null);
  }

  return {
    ...mailbox,
    email_address: emailAddress ?? mailbox.email_address,
    imap_host: imapHost,
    imap_port: mailbox.imap_port ?? 993,
    username,
    secret_reference: secretReference,
    metadata: {
      ...(mailbox.metadata ?? {}),
      imap_folder: metadataText(mailbox, "imap_folder") ?? "INBOX",
      imap_secure: metadataBool(
        mailbox,
        "imap_secure",
        (mailbox.imap_port ?? 993) === 993,
      ),
    },
  };
}

export function normalizeImapMailboxFolder(value: unknown): string {
  const folder = typeof value === "string" ? value.trim() : "";
  if (
    !folder ||
    folder.includes("@") ||
    folder.toLowerCase().startsWith("smtp://")
  )
    return "INBOX";
  return folder;
}

/**
 * Steg 4 (drift som tål deploy): the mailbox lease is SHORTER than the cron
 * route maxDuration (EDIEL_CRON_MAX_DURATION_SECONDS) and is kept alive by a
 * heartbeat. A worker killed by a deploy or by maxDuration therefore frees the
 * mailbox within one lease instead of blocking polling for 30 minutes.
 */
export const EDIEL_CRON_MAX_DURATION_SECONDS = 300;

export function edielMailboxLeaseMs(): number {
  const seconds = envInt("EDIEL_INBOUND_MAILBOX_LEASE_SECONDS", 120);
  return Math.min(seconds, EDIEL_CRON_MAX_DURATION_SECONDS - 60) * 1000;
}

export function edielMailboxHeartbeatMs(leaseMs = edielMailboxLeaseMs()): number {
  return Math.max(1000, Math.floor(leaseMs / 4));
}

function leaseStaleMs(options: { includeLockedOlderThanMinutes?: number; leaseMs?: number }): number {
  if (options.leaseMs != null) return options.leaseMs;
  if (options.includeLockedOlderThanMinutes != null) return options.includeLockedOlderThanMinutes * 60_000;
  return edielMailboxLeaseMs();
}

/** A lease is live while its freshest claim/heartbeat instant is younger than the lease. */
export function isMailboxLeaseLive(
  mailbox: Pick<EdielMailboxRow, "locked_at"> & { lock_heartbeat_at?: string | null },
  now: number,
  options: { includeLockedOlderThanMinutes?: number; leaseMs?: number } = {},
): boolean {
  if (!mailbox.locked_at) return false;
  const instants = [mailbox.locked_at, mailbox.lock_heartbeat_at ?? null]
    .map((value) => (value ? new Date(value).getTime() : Number.NaN))
    .filter((value) => !Number.isNaN(value));
  if (!instants.length) return false;
  return now - Math.max(...instants) < leaseStaleMs(options);
}

export function isEdielMailboxDueForPolling(
  mailbox: Pick<
    EdielMailboxRow,
    "locked_at" | "last_polled_at" | "poll_interval_minutes"
  > & { lock_heartbeat_at?: string | null },
  options: {
    nowMs?: number;
    includeLockedOlderThanMinutes?: number;
    leaseMs?: number;
    force?: boolean;
  } = {},
): boolean {
  const now = options.nowMs ?? Date.now();
  if (isMailboxLeaseLive(mailbox, now, options)) return false;

  if (options.force) return true;
  if (!mailbox.last_polled_at) return true;
  const intervalMinutes = Number(mailbox.poll_interval_minutes || 10);
  const last = new Date(mailbox.last_polled_at).getTime();
  if (Number.isNaN(last)) return true;
  return now - last >= intervalMinutes * 60_000;
}

export function mailboxDebugItem(
  mailbox: EdielMailboxRow,
  skipReason?: MailboxPollDebugItem["skipReason"],
): MailboxPollDebugItem {
  return {
    mailboxId: mailbox.id,
    mailboxName: mailbox.mailbox_name,
    companyId: mailbox.company_id,
    environment: mailbox.environment,
    lastPolledAt: mailbox.last_polled_at,
    lockedAt: mailbox.locked_at,
    pollIntervalMinutes: Number(mailbox.poll_interval_minutes || 10),
    ...(skipReason ? { skipReason } : {}),
  };
}

export function mailboxSkipReason(
  mailbox: EdielMailboxRow,
  options: {
    nowMs?: number;
    includeLockedOlderThanMinutes?: number;
    leaseMs?: number;
    force?: boolean;
  } = {},
): MailboxPollDebugItem["skipReason"] | null {
  const now = options.nowMs ?? Date.now();
  if (!options.force && isMailboxLeaseLive(mailbox, now, options)) return "locked";

  if (options.force || !mailbox.last_polled_at) return null;
  const last = new Date(mailbox.last_polled_at).getTime();
  if (Number.isNaN(last)) return null;
  return now - last >= Number(mailbox.poll_interval_minutes || 10) * 60_000
    ? null
    : "not_due";
}

/**
 * Effektivisering 9: classify every mailbox once against one clock and let the poll
 * limit take the longest-overdue mailboxes first (never polled, then oldest poll,
 * then id) so a large registry cannot starve an old due mailbox.
 */
export function selectDueEdielMailboxes<T extends EdielMailboxRow>(
  configured: readonly T[],
  options: { nowMs?: number; includeLockedOlderThanMinutes?: number; leaseMs?: number; force?: boolean },
  limit: number,
): { selected: T[]; due: T[]; skippedLocked: T[]; skippedNotDue: T[] } {
  const fixed = { ...options, nowMs: options.nowMs ?? Date.now() }
  const due: T[] = []
  const skippedLocked: T[] = []
  const skippedNotDue: T[] = []
  for (const mailbox of configured) {
    const reason = mailboxSkipReason(mailbox, fixed)
    if (reason === null) due.push(mailbox)
    else if (reason === 'locked') skippedLocked.push(mailbox)
    else if (reason === 'not_due') skippedNotDue.push(mailbox)
  }
  const polledAt = (mailbox: T) => {
    const value = mailbox.last_polled_at ? new Date(mailbox.last_polled_at).getTime() : Number.NaN
    return Number.isNaN(value) ? Number.NEGATIVE_INFINITY : value
  }
  const ordered = [...due].sort((a, b) => polledAt(a) - polledAt(b) || String(a.id).localeCompare(String(b.id)))
  return { selected: ordered.slice(0, Math.max(0, limit)), due: ordered, skippedLocked, skippedNotDue }
}

export function extractHeader(
  rawEmail: string | null,
  headerName: string,
): string | null {
  if (!rawEmail) return null;
  const escaped = headerName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = rawEmail.match(new RegExp(`^${escaped}:\\s*(.+)$`, "im"));
  return stringOrNull(match?.[1]);
}

export function envInt(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

// Quoted-printable decodes to BYTES; the result is interpreted with the given
// charset (default: UTF-8 when valid, else ISO-8859-1).
export function decodeQuotedPrintable(input: string, charset?: string | null): string {
  return decodeTextBytes(decodeTransferEncoding(input, "quoted-printable"), charset);
}

export function decodeMimePart(
  body: string,
  transferEncoding: string | null,
  charset?: string | null,
): string {
  const encoding = transferEncoding?.trim().toLowerCase();
  if (encoding === "base64" || encoding === "quoted-printable") {
    try {
      return decodeTextBytes(decodeTransferEncoding(body, encoding), charset);
    } catch {
      return body;
    }
  }
  return body;
}

export function parseHeaderBlock(block: string): Record<string, string> {
  const headers: Record<string, string> = {};
  const unfolded = block.replace(/\r?\n[\t ]+/g, " ");
  for (const line of unfolded.split(/\r?\n/)) {
    const index = line.indexOf(":");
    if (index <= 0) continue;
    headers[line.slice(0, index).trim().toLowerCase()] = line
      .slice(index + 1)
      .trim();
  }
  return headers;
}

export function headerParam(
  header: string | null | undefined,
  name: string,
): string | null {
  if (!header) return null;
  const regex = new RegExp(`${name}\\*?=(?:UTF-8''|\")?([^\";]+)`, "i");
  const match = header.match(regex);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1].replace(/"/g, "").trim());
  } catch {
    return match[1].replace(/"/g, "").trim();
  }
}

export function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export const MULTIPLE_EDIFACT_ORIGINALS = 'multiple_edifact_originals'
export const IMAP_ORIGINAL_CUSTODY_UNVERIFIED = 'imap_original_custody_unverified'

export function extractPhysicalEdifactCandidate(value: string | null | undefined): string | null {
  const payload = extractEdifactPayload(value)
  if (!payload) return null
  const { dataElementSeparator } = parseUna(payload)
  return stripUna(payload).trimStart().startsWith(`UNB${dataElementSeparator}`) ? payload : null
}

type PhysicalEdifactPart = {
  position: string
  sourceSha256: string
  decodedSha256: string
  decodedBytes: number
  edifactPayload: string
  filename: string | null
}

export function splitMimeParts(
  rawEmail: string | Buffer | Uint8Array | null,
  options: { includePhysicalParts?: boolean } = {},
): {
  bodyText: string | null;
  bodyHtml: string | null;
  attachments: InboundEmailAttachmentInput[];
  rawEdifactPayload: string | null;
  physicalEdifactCandidateCount: number;
  physicalEdifactParts: PhysicalEdifactPart[];
} {
  const rawText = rawSourceToText(rawEmail)
  const empty = { bodyHtml: null, attachments: [], rawEdifactPayload: null, physicalEdifactCandidateCount: 0, physicalEdifactParts: [] }
  if (!rawEmail || !rawText) return { ...empty, bodyText: null }

  const binary = toBinaryString(rawEmail)
  const includeSourceIdentity = options.includePhysicalParts === true && typeof rawEmail !== 'string'
  const structure = inspectMimeStructure(binary, { preserveBytes: true, includeSourceIdentity })
  if (structure.deliveryStatus || structure.exceededLimits || structure.issues.length > 0) {
    // Preserve a held original for the wider MIME and transport review path.
    return { ...empty, bodyText: rawText }
  }
  if (structure.entities.length === 0) {
    const bytes = typeof rawEmail === 'string' ? null : binaryToBuffer(binary)
    const decoded = bytes ? decodeTextBytes(bytes) : rawText
    const payload = extractEdifactPayload(decoded)
    const candidate = extractPhysicalEdifactCandidate(decoded)
    const hash = bytes && candidate && includeSourceIdentity ? sha256(bytes) : null
    return { ...empty, bodyText: decoded, rawEdifactPayload: payload,
      physicalEdifactCandidateCount: candidate ? 1 : 0,
      physicalEdifactParts: hash && bytes && candidate
        ? [{ position: '1', sourceSha256: hash, decodedSha256: hash, decodedBytes: bytes.length, edifactPayload: candidate, filename: null }]
        : [] }
  }

  const bodies: string[] = []
  const htmlBodies: string[] = []
  const attachments: InboundEmailAttachmentInput[] = []
  const candidates: string[] = []
  const physicalEdifactParts: PhysicalEdifactPart[] = []
  for (const entity of structure.entities) {
    const { mediaType, contentType, headers } = entity
    if (mediaType.startsWith('multipart/') || ['message/rfc822', 'message/global'].includes(mediaType)) continue

    const disposition = headers.get('content-disposition')?.[0] ?? ''
    const transferEncoding = headers.get('content-transfer-encoding')?.[0] ?? null
    const filename = headerParam(disposition, 'filename') ?? headerParam(contentType, 'name')
    const bytes = binaryToBuffer(entity.body)
    const encoded = ['base64', 'quoted-printable'].includes(transferEncoding?.toLowerCase() ?? '')
    // The original MIME retains ciphertext bytes for decryption and replay.
    // Only decoded text belongs in the body and EDIFACT projections.
    let decoded: string | null = null
    if (!isEncryptedMimePart(entity)) {
      decoded = typeof rawEmail !== 'string' || encoded
        ? decodeTextBytes(bytes, headerParam(contentType, 'charset'))
        : bytes.toString('utf8')
    }
    const candidate = extractPhysicalEdifactCandidate(decoded)
    if (candidate) {
      candidates.push(candidate)
      if (entity.sourceIdentity) {
        physicalEdifactParts.push({
          position: entity.sourceIdentity.position,
          sourceSha256: entity.sourceIdentity.sha256,
          decodedSha256: sha256(bytes),
          decodedBytes: bytes.length,
          edifactPayload: candidate,
          filename,
        })
      }
    }

    if (/attachment/i.test(disposition) || filename) {
      attachments.push({
        filename,
        mimeType: mediaType || null,
        sizeBytes: bytes.length,
        rawText: decoded,
        isEdifactCandidate: decoded !== null && (Boolean(candidate) || /\.(edi|edifact|txt|dat)$/i.test(filename ?? '')),
        metadata: { contentType, disposition, transferEncoding },
      })
    } else if (decoded !== null) {
      const targetBody = entity.index > 0 && mediaType === 'text/html' ? htmlBodies : bodies
      targetBody.push(decoded)
    }
  }
  return {
    bodyText: bodies.join('\n\n') || null,
    bodyHtml: htmlBodies.join('\n\n') || null,
    attachments,
    rawEdifactPayload: candidates.length === 1 ? candidates[0] : null,
    physicalEdifactCandidateCount: candidates.length,
    physicalEdifactParts,
  }
}

type RetainedImapMime =
  | { kind: 'legacy' | 'unverified' }
  | { kind: 'verified'; mime: ReturnType<typeof splitMimeParts> }

export function readRetainedImapMime(row: Record<string, unknown>, includePhysicalParts = false): RetainedImapMime {
  if (row.imap_uid == null) return { kind: 'legacy' }
  const raw = row.raw_email
  const hash = row.raw_mailbox_bytes_sha256
  if (typeof row.mailbox_id !== 'string' || typeof row.imap_folder !== 'string'
    || typeof row.imap_account_scope !== 'string' || !/^[a-f0-9]{64}$/.test(row.imap_account_scope)
    || typeof row.imap_uid_validity !== 'number' || typeof row.imap_uid !== 'number'
    || typeof raw !== 'string' || typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) {
    return { kind: 'unverified' }
  }

  // The verified FETCH writer stores its literal as UTF-8 when valid and as
  // Latin-1 otherwise. Trust a reconstruction only if the physical hash agrees.
  let original = Buffer.from(raw, 'utf8')
  if (sha256(original) !== hash) {
    original = Buffer.from(raw, 'latin1')
    if (original.toString('latin1') !== raw || sha256(original) !== hash) {
      return { kind: 'unverified' }
    }
  }
  return { kind: 'verified', mime: splitMimeParts(original, { includePhysicalParts }) }
}

type PollOwner = PollAccount & Pick<EdielMailboxRow, "id" | "environment" | "email_address" | "imap_port">;

export async function listConfiguredEdielMailboxes(
  options: {
    companyId?: string | null;
    environment?: string | null;
    mailboxId?: string | null;
    sharedOnly?: boolean;
    onTestMailboxAbsent?: () => void;
  } = {},
): Promise<EdielMailboxRow[]> {
  // service-role-undantag PLATFORM: scheduled polling spans companies. Only
  // the ownership projection may include inactive rows or exceed the ID scope.
  const projection = "id,company_id,is_shared_platform_mailbox,environment,email_address,imap_host,imap_port,username";
  const checkAbsence = options.environment === "test" && options.sharedOnly &&
    options.companyId == null && options.mailboxId == null && options.onTestMailboxAbsent;
  const mailboxQuery = <T extends "*" | typeof projection>(fields: T) => {
    const query = supabaseService.from("ediel_mailboxes")
      .select(fields, fields === "*" && !checkAbsence ? {} : { count: "exact" });
    return fields === "*" && options.environment ? query.eq("environment", options.environment) : query;
  };
  let query = mailboxQuery("*").eq("is_active", true);
  if (options.companyId) query = query.eq("company_id", options.companyId);

  if (options.mailboxId) query = query.eq("id", options.mailboxId);

  const { data, count, error } = await query.order("last_polled_at", {
    ascending: true,
    nullsFirst: true,
  });
  if (error) throw error;

  const rows = (data ?? []) as EdielMailboxRow[];
  const candidates = options.sharedOnly ? rows.filter(isPlatformSharedMailbox) : rows;
  if (!candidates.length) {
    // Only a complete read, before any account/identity checks, proves absence.
    // In particular, an ambiguous or broken active mailbox must still alert.
    if (checkAbsence && Array.isArray(data) && count === rows.length && rows.every(row =>
      row.environment === "test" && typeof row.company_id === "string" && !!row.company_id.trim() &&
      row.is_shared_platform_mailbox !== true && row.metadata?.scope !== "platform_shared"
    )) checkAbsence();
    return [];
  }

  // A scoped or manual replay must see conflicts with inactive owners too.
  // PostgREST returns at most 1 000 rows per answer. Read every page in a fixed
  // order; an incomplete list still allows no mailbox.
  const owners: PollOwner[] = [];
  for (;;) {
    const page = await mailboxQuery(projection).order("id", { ascending: true }).range(owners.length, owners.length + 999);
    if (page.error) throw page.error;
    if (!page.data || page.count === null) return [];
    owners.push(...page.data as unknown as PollOwner[]);
    if (owners.length === page.count) break;
    if (page.data.length < 1000 || owners.length > page.count) return [];
  }
  if (new Set(owners.map(owner => owner.id)).size !== owners.length) return [];

  const identities = new Map<string, string | null>();
  const accounts = new Map<string, string | null>();
  // Other owners need no secret references. Treat every potential alias as
  // occupied, even when its own missing settings would prevent polling.
  const accountKey = (row: PollAccount & Pick<EdielMailboxRow, "imap_port">) => {
    const account = pollAccount(row);
    const host = account.host?.toLowerCase().replace(/\.$/, "");
    const user = account.user;
    return host && user ? JSON.stringify([host, row.imap_port ?? 993, user.toLowerCase()]) : null;
  };
  for (const owner of owners) {
    const account = accountKey(owner);
    if (account) accounts.set(account, accounts.has(account) ? null : owner.id);
    const address = stringOrNull(owner.email_address)?.toLowerCase();
    if (!address) continue;
    const key = owner.environment + ":" + address;
    identities.set(key, identities.has(key) ? null : owner.id);
  }
  return candidates.filter(row => {
    const address = stringOrNull(row.email_address)?.toLowerCase();
    const account = accountKey(row);
    return !!row.id && address && z.email().safeParse(address).success && normalizeEnvironment(row.environment)
      && account && accounts.get(account) === row.id
      && identities.get(row.environment + ":" + address) === row.id;
  });
}

export async function listDueEdielMailboxes(
  options: {
    companyId?: string | null;
    environment?: string | null;
    mailboxId?: string | null;
    includeLockedOlderThanMinutes?: number;
    force?: boolean;
    sharedOnly?: boolean;
  } = {},
): Promise<EdielMailboxRow[]> {
  const configuredMailboxes = await listConfiguredEdielMailboxes(options);
  if (configuredMailboxes.length === 0) {
    throw new Error(NO_ACTIVE_EDIEL_MAILBOX_ERROR);
  }

  return configuredMailboxes.filter((mailbox) =>
    isEdielMailboxDueForPolling(mailbox, options),
  );
}

export type InboundLeaseReceipt = { id: string; locked_by: string; locked_at: string };

export function makeWorkerId(label = "inbound-mail-engine"): string {
  return `${label}:${randomUUID()}`;
}

export function readInboundLeaseReceipt(row: unknown): InboundLeaseReceipt | null {
  if (!row || typeof row !== "object") return null;
  const value = row as Record<string, unknown>;
  if (typeof value.id !== "string" || !value.id.trim() ||
      typeof value.locked_by !== "string" || !value.locked_by.trim() ||
      typeof value.locked_at !== "string" || !value.locked_at.trim()) return null;
  return { id: value.id, locked_by: value.locked_by, locked_at: value.locked_at };
}

export async function markMailboxPollStarted(
  mailboxId: string,
  workerId = "inbound-mail-engine",
  forceLock = false,
  preserveLastPoll = false,
  selected?: EdielMailboxRow,
): Promise<InboundLeaseReceipt | null> {
  if (selected && (selected.id !== mailboxId || !selected.is_active || !selected.updated_at)) return null;
  const owner = makeWorkerId(workerId);
  const lockedAt = nowIso();
  const staleCutoff = new Date(Date.now() - edielMailboxLeaseMs()).toISOString();
  let query = supabaseService
    .from("ediel_mailboxes")
    .update({
      ...(!preserveLastPoll ? { last_polled_at: lockedAt } : {}),
      locked_at: lockedAt,
      locked_by: owner,
      lock_heartbeat_at: null,
      updated_at: nowIso(),
    })
    .eq("id", mailboxId)
    .eq("is_active", true);

  // A forced poll may replace a lease, never the selected account or tenant.
  if (selected) {
    query = query.eq("environment", selected.environment).eq("updated_at", selected.updated_at);
    query = selected.company_id === null
      ? query.is("company_id", null)
      : query.eq("company_id", selected.company_id);
  }

  if (!forceLock) {
    query = query.or(
      `locked_at.is.null,and(locked_at.lt.${staleCutoff},or(lock_heartbeat_at.is.null,lock_heartbeat_at.lt.${staleCutoff}))`,
    );
  }

  // Compare account fields in the response to keep secret references out of URLs.
  const projection = selected
    ? "id,locked_by,locked_at,is_active,company_id,environment,is_shared_platform_mailbox,email_address,imap_host,imap_port,username,secret_reference,metadata"
    : "id,locked_by,locked_at";
  const { data, error } = await query.select(projection).maybeSingle();

  if (error) throw error;
  let claimed = data;
  const needsReadback = !claimed && (!forceLock || !!selected);
  if (needsReadback) {
    // PostgREST can reapply the pre-update lease or version predicates to the returned row.
    const readback = await supabaseService.from("ediel_mailboxes")
      .select(projection)
      .eq("id", mailboxId)
      .eq("locked_by", owner)
      .eq("locked_at", lockedAt)
      .maybeSingle();
    if (readback.error) throw readback.error;
    claimed = readback.data;
  }

  const receipt = readInboundLeaseReceipt(claimed);
  if (claimed && (
    !receipt || receipt.id !== mailboxId || receipt.locked_by !== owner ||
    // #1154: a read-back receipt must carry this claim's exact instant.
    (needsReadback && Date.parse(receipt.locked_at) !== Date.parse(lockedAt))
  )) {
    throw new Error("mailbox_poll_claim_invalid");
  }
  if (selected && receipt && claimed) {
    const current = claimed as Partial<EdielMailboxRow>;
    const fields = ["is_active", "company_id", "environment", "is_shared_platform_mailbox",
      "email_address", "imap_host", "imap_port", "username", "secret_reference", "metadata"] as const;
    if (fields.some(field => !isDeepStrictEqual(current[field], selected[field]))) {
      await markMailboxPollFinished({ claim: receipt, ok: false, preserveLastError: true });
      return null;
    }
  }
  return receipt;
}

export async function markMailboxPollFinished(input: {
  claim: InboundLeaseReceipt;
  ok: boolean;
  errorMessage?: string | null;
  preserveLastSuccess?: boolean;
  preserveLastError?: boolean;
}): Promise<boolean> {
  const claim = readInboundLeaseReceipt(input.claim);
  if (!claim) return false;
  const updatedAt = nowIso();
  const payload = {
    locked_at: null,
    locked_by: null,
    lock_heartbeat_at: null,
    updated_at: updatedAt,
    ...(input.ok && !input.preserveLastSuccess ? {last_successful_poll_at:updatedAt} : {}),
    ...(!input.preserveLastError ? {last_error:input.ok ? null : input.errorMessage ?? "Mailbox polling failed"} : {}),
  };
  const { data, error } = await supabaseService
    .from("ediel_mailboxes")
    .update(payload)
    .eq("id", claim.id)
    .eq("locked_by", claim.locked_by)
    .eq("locked_at", claim.locked_at)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  return Boolean(data?.id);
}

/** Renews only this exact claim; false means the lease was lost to another worker. */
export async function heartbeatMailboxLease(claim: InboundLeaseReceipt): Promise<boolean> {
  const receipt = readInboundLeaseReceipt(claim);
  if (!receipt) return false;
  // service-role-undantag PLATTFORMSJOBB_ALLA_BOLAG: leasens hjärtslag skrivs på brevlådans id och låsägare; den delade plattformsbrevlådan har inget bolag.
  const { data, error } = await supabaseService
    .from("ediel_mailboxes")
    .update({ lock_heartbeat_at: nowIso() })
    .eq("id", receipt.id)
    .eq("locked_by", receipt.locked_by)
    .eq("locked_at", receipt.locked_at)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  return Boolean(data?.id);
}

export type MailboxLeaseHeartbeat = { stop: () => void; lost: () => boolean; beats: () => number };

export function startMailboxLeaseHeartbeat(
  claim: InboundLeaseReceipt,
  options: { intervalMs?: number; beat?: (claim: InboundLeaseReceipt) => Promise<boolean> } = {},
): MailboxLeaseHeartbeat {
  const beat = options.beat ?? heartbeatMailboxLease;
  let lost = false;
  let beats = 0;
  let inFlight = false;
  const timer = setInterval(() => {
    if (inFlight || lost) return;
    inFlight = true;
    beat(claim)
      .then((ok) => { beats += 1; if (!ok) lost = true; })
      .catch(() => { beats += 1; })
      .finally(() => { inFlight = false; });
  }, options.intervalMs ?? edielMailboxHeartbeatMs());
  (timer as { unref?: () => void }).unref?.();
  return { stop: () => clearInterval(timer), lost: () => lost, beats: () => beats };
}

export async function findExistingInboundEmail(input: {
  mailboxId: string;
  companyId?: string | null;
  environment?: string | null;
  internetMessageId?: string | null;
  rawMessageSha256?: string | null;
  senderEdielId?: string | null;
  interchangeReference?: string | null;
  transactionReference?: string | null;
  externalReference?: string | null;
}): Promise<{ id: string; scope: string; reason: string; rawMessageSha256?: string | null } | null> {
  // Phase 1: before tenant resolution, only mailbox-scoped immutable mail identity
  // is safe for dedupe. Business references must not be tenant-neutral in a
  // shared mailbox because two tenants can legitimately receive the same
  // sender/reference values.
  if (input.internetMessageId) {
    const { data, error } = await supabaseService
      .from("inbound_email_messages")
      .select("id")
      .eq("mailbox_id", input.mailboxId)
      .eq("internet_message_id", input.internetMessageId)
      .limit(1)
      .maybeSingle();

    if (error) throw error;
    const id = (data as { id?: string } | null)?.id;
    if (id) return { id, scope: "mailbox", reason: "internet_message_id" };
  }

  if (input.rawMessageSha256) {
    const { data, error } = await supabaseService
      .from("inbound_email_messages")
      .select("id")
      .eq("mailbox_id", input.mailboxId)
      .eq("raw_message_sha256", input.rawMessageSha256)
      .limit(1)
      .maybeSingle();

    if (error) {
      const message = postgresErrorMessage(error);
      if (!/raw_message_sha256|schema cache|Could not find/i.test(message)) throw error;
    } else {
      const id = (data as { id?: string } | null)?.id;
      if (id) return { id, scope: "mailbox", reason: "raw_message_sha256" };
    }
  }

  // Phase 2: after company_id is known, business-reference dedupe is scoped
  // by environment and tenant. If company_id is missing we deliberately do
  // not dedupe on EDIFACT business references.
  const companyId = stringOrNull(input.companyId);
  const environment = normalizeEnvironment(input.environment) ?? "test";
  if (!companyId) return null;

  // Finding 016 step 2: a business reference only identifies a duplicate when
  // the content is identical. Same reference with a different raw sha is a
  // conflict and must be inserted so reception/identity_conflict can see it.
  // NULL sha on either side keeps the previous (reference-only) behaviour:
  // without input sha no filter is applied; stored NULL-sha rows still match.
  const inputSha = stringOrNull(input.rawMessageSha256);
  const shaFilter = inputSha
    ? `raw_message_sha256.eq.${inputSha},raw_message_sha256.is.null`
    : null;

  if (input.senderEdielId && input.interchangeReference) {
    const { data, error } = await supabaseService
      .from("inbound_email_messages")
      .select("id, raw_message_sha256")
      .eq("environment", environment)
      .eq("company_id", companyId)
      .eq("sender_ediel_id", input.senderEdielId)
      .eq("interchange_reference", input.interchangeReference)
      .or(shaFilter ?? "id.not.is.null")
      .limit(1)
      .maybeSingle();

    if (error) throw error;
    const row = data as { id?: string; raw_message_sha256?: string | null } | null;
    const id = row?.id;
    if (id) return { id, rawMessageSha256: row?.raw_message_sha256 ?? null, scope: "tenant_environment", reason: "interchange_reference" };
  }

  if (input.senderEdielId && input.transactionReference && input.externalReference) {
    const { data, error } = await supabaseService
      .from("inbound_email_messages")
      .select("id, raw_message_sha256")
      .eq("environment", environment)
      .eq("company_id", companyId)
      .eq("sender_ediel_id", input.senderEdielId)
      .eq("transaction_reference", input.transactionReference)
      .eq("external_reference", input.externalReference)
      .or(shaFilter ?? "id.not.is.null")
      .limit(1)
      .maybeSingle();

    if (error) throw error;
    const row = data as { id?: string; raw_message_sha256?: string | null } | null;
    const id = row?.id;
    if (id) return { id, rawMessageSha256: row?.raw_message_sha256 ?? null, scope: "tenant_environment", reason: "transaction_external_reference" };
  }

  return null;
}
