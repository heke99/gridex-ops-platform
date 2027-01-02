// Extracted from edielMailboxPoller.ts; keep public imports on the facade module.
import { requiresUtiltsPackagingReview } from '@/lib/ediel/operations/scenarios166'
import type { InboundJobSyncResult } from "@/lib/inbound-mail/reprocessFeedback";
import type { Database, Json } from "@/supabase/database.types"
import { IMAP_BUSINESS_RECEIPT_PENDING, nextEdielImapRetry, openEdielImapScan, readHeldTechnicalE66ImapUids } from "./edielImapScan"
import { z } from "zod"
import { ImapFlow } from "imapflow"
import { resolveImapTls } from "./imapTls"
import { receiverChecks, receivingServer } from '@/lib/ediel/transport/receiverChecks'
import { verifyEmbeddedInboundSignature } from '@/lib/ediel/transport/inboundSignature'
import { rawSourceToText } from "./mimeCharset"
import { createHash } from "crypto"
import { isDeliveryStatusNotification } from './dsnClassifier'
import { INBOUND_ORIGINAL_ENVIRONMENT_UNVERIFIED, readRetainedInboundEnvironment } from './retainedInboundEnvironment'

import { processInboundEmailMessage } from "@/lib/inbound-mail/edielInboundProcessor"

import type { EdielEnvironment } from "@/lib/ediel/types"
import { supabaseService } from "@/lib/supabase/service"
import {requireAiBiPersonalDataStorage} from '@/lib/ediel/aiBiPersonalDataStorage'
import { unpackInboundSmimeIfNeeded } from "@/lib/ediel/transport/smime"
import type { EdielMailboxRow, InboundEngineRunResult, InboundProcessingJobRow, InboundLeaseReceipt, PollMailboxResult, StoreInboundEmailInput } from './edielMailboxPoller.part-1'
import { concludedUnreadable, ensureUnreadableMailCase, INTERCHANGE_FILE_REJECTED, recordGaveUpInboundMail, unreadableMailMessage } from './unreadableMailCase'
import { archiveAcknowledgedImapMessage, resolveImapArchiveFolder } from './imapArchive'
import { removeWrongRecipientMail } from './removeWrongRecipientMail'
import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'
import { IMAP_ORIGINAL_CUSTODY_UNVERIFIED, MAILBOX_POLL_PARTIAL, makeWorkerId, MULTIPLE_EDIFACT_ORIGINALS, readInboundLeaseReceipt, readRetainedImapMime, bufferToUtf8, diagnosticMessageCode, envInt, extractHeader, findExistingInboundEmail, isPlatformSharedMailbox, isPostgresUniqueViolation, isUnsafeBatch7aTransactionConflict, markMailboxPollFinished, markMailboxPollStarted, metadataBool, startMailboxLeaseHeartbeat, normalizeEnvironment, normalizeImapMailboxFolder, nowIso, parseInboundDedupeFacts, postgresErrorCode, postgresErrorMessage, resolveEffectiveMailboxForPolling, resolveMailboxPasswordFromSecretReference, sha256, splitMimeParts, stringOrNull } from './edielMailboxPoller.part-1'

type VerifiedImapTransport = {
  senderChecks?: Json;
  identity: {
    imap_account_scope: string;
    imap_folder: string;
    imap_uid_validity: number;
    imap_uid: number;
  };
  mailboxCompanyId: string | null;
  receivedAtSource: "imap_internal_date" | "poll_observed_at";
};

function imapUnsigned32(value: unknown): number | null {
  const n = typeof value === "bigint" ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 4294967295 ? n : null;
}

export async function storeInboundEmail(
  input: StoreInboundEmailInput,
  rawMailboxBytesSha256?: string,
  verifiedTransport?: VerifiedImapTransport,
): Promise<{ id: string; deduped: boolean }> {
  // Decode actual MIME before the very first raw container write, including
  // direct callers that did not provide separate body/attachment projections.
  const mime=input.rawEmail?splitMimeParts(input.rawEmail):null;
  const aiStorage=await requireAiBiPersonalDataStorage({companyId:input.companyId,actorUserId:input.actorUserId,environment:normalizeEnvironment(input.environment),
    candidates:[input.rawEdifactPayload,input.bodyText,input.bodyHtml,...(input.attachments??[]).map(attachment=>attachment.rawText),mime?.bodyText,mime?.bodyHtml,...(mime?.attachments??[]).map(attachment=>attachment.rawText),input.rawEmail]});
  const dedupeKey = input.internetMessageId
    ? `${input.mailboxId}:${input.internetMessageId}`
    : null;
  const environment = normalizeEnvironment(input.environment) ?? "test";
  const rawMessageSha256 = input.rawEmail
    ? createHash("sha256").update(input.rawEmail).digest("hex")
    : input.rawEdifactPayload
      ? createHash("sha256").update(input.rawEdifactPayload).digest("hex")
      : null;
  const dedupeFacts = parseInboundDedupeFacts(input.rawEdifactPayload);
  const findExisting = () => findExistingInboundEmail({
    mailboxId: input.mailboxId,
    companyId: input.companyId ?? null,
    environment,
    internetMessageId: input.internetMessageId ?? null,
    rawMessageSha256,
    senderEdielId: dedupeFacts.senderEdielId,
    interchangeReference: dedupeFacts.interchangeReference,
    transactionReference: dedupeFacts.transactionReference,
    externalReference: dedupeFacts.externalReference,
  });
  const row = {
    mailbox_id: input.mailboxId,
    company_id: input.companyId ?? null,
    ai_processing_actor_user_id:aiStorage?input.actorUserId:null,
    ai_processing_decision_id:aiStorage?.processingDecision.id??null,
    environment,
    internet_message_id: input.internetMessageId ?? null,
    from_address: input.fromAddress ?? null,
    to_address: input.toAddress ?? null,
    subject: input.subject ?? null,
    received_at: input.receivedAt ?? nowIso(),
    raw_email: input.rawEmail ?? null,
    raw_edifact_payload: aiStorage?.canonicalPayload??input.rawEdifactPayload ?? null,
    body_text: input.bodyText ?? null,
    body_html: input.bodyHtml ?? null,
    has_attachments:
      input.hasAttachments ?? Boolean(input.attachments?.length),
    processing_status: "received",
    dedupe_key: dedupeKey,
    raw_message_sha256: rawMessageSha256,
    ...verifiedTransport?.identity,
    ...(rawMailboxBytesSha256 ? { raw_mailbox_bytes_sha256: rawMailboxBytesSha256 } : {}),
    dedupe_scope: input.companyId ? "tenant_environment" : "mailbox_only",
    dedupe_reason: "initial_store",
    match_status: "not_checked",
    sender_ediel_id: dedupeFacts.senderEdielId,
    receiver_ediel_id: dedupeFacts.receiverEdielId,
    interchange_reference: dedupeFacts.interchangeReference,
    transaction_reference: dedupeFacts.transactionReference,
    external_reference: dedupeFacts.externalReference,
    message_family: dedupeFacts.messageFamily,
    message_code: dedupeFacts.messageCode,
  } satisfies Database["public"]["Tables"]["inbound_email_messages"]["Insert"];
  if (verifiedTransport) {
    if (!rawMailboxBytesSha256) throw new Error("imap_verified_fetch_identity_missing");
    const {data, error} = await supabaseService.rpc("gridex_store_verified_imap_intake_v1", {
      p_message: {
        ...row,
        sender_checks: verifiedTransport.senderChecks ?? null,
        observed_mailbox_company_id: verifiedTransport.mailboxCompanyId,
        received_at_source: verifiedTransport.receivedAtSource,
      },
      p_attachments: (input.attachments ?? []).map(attachment => ({
        filename: attachment.filename ?? null,
        mime_type: attachment.mimeType ?? null,
        size_bytes: attachment.sizeBytes ?? null,
        raw_text: attachment.rawText ?? null,
        is_edifact_candidate: attachment.isEdifactCandidate ?? false,
        metadata: (attachment.metadata ?? {}) as Json,
      })),
    });
    if (error) {
      if (error.code === "23514" && error.message === "imap_transport_identity_bytes_conflict") {
        throw new Error(error.message);
      }
      throw error;
    }
    if (!data || typeof data !== "object" || Array.isArray(data)
      || typeof data.id !== "string" || typeof data.deduped !== "boolean") {
      throw new Error("verified_imap_intake_receipt_invalid");
    }
    return { id: data.id, deduped: data.deduped };
  }

  const existing = await findExisting();
  if (existing) return { id: existing.id, deduped: true };
  const { data, error } = await supabaseService.from("inbound_email_messages")
    .insert(row).select("id").single();

  if (error) {
    const code =
      typeof error === "object" && error && "code" in error
        ? String((error as { code?: unknown }).code)
        : "";
    if (code === "23505") {
      const existingAfterConflict = await findExisting();
      // Finding 016 step 2: never silently dedupe changed content behind a
      // business-reference conflict; only identical (or legacy NULL) sha dedupes.
      const conflictSha = existingAfterConflict?.rawMessageSha256 ?? null;
      if (
        existingAfterConflict &&
        !(existingAfterConflict.scope === "tenant_environment" && rawMessageSha256 && conflictSha && conflictSha !== rawMessageSha256)
      )
        return { id: existingAfterConflict.id, deduped: true };
    }

    throw error;
  }

  const id = (data as { id: string }).id;

  const attachments = input.attachments ?? [];
  if (attachments.length > 0) {
    const { error: attachmentError } = await supabaseService
      .from("inbound_email_attachments")
      .insert(
        attachments.map((attachment) => ({
          company_id: input.companyId ?? null,
          inbound_email_message_id: id,
          filename: attachment.filename ?? null,
          mime_type: attachment.mimeType ?? null,
          size_bytes: attachment.sizeBytes ?? null,
          raw_text: attachment.rawText ?? null,
          is_edifact_candidate: attachment.isEdifactCandidate ?? false,
          metadata: attachment.metadata ?? {},
        })),
      );
    if (attachmentError)
      console.warn("[inbound-mail] Kunde inte spara bilagor", {code:attachmentError.code});
  }

  const { error: jobError } = await supabaseService
    .from("inbound_processing_jobs")
    .insert({
      company_id: input.companyId ?? null,
      mailbox_id: input.mailboxId,
      inbound_email_message_id: id,
      status: "queued",
      step: "received",
      payload: {
        dedupeKey,
        hasRawEdifactPayload: Boolean(input.rawEdifactPayload),
        attachmentCount: attachments.length,
      },
    });
  if (jobError) throw jobError;

  return { id, deduped: false };
}

/** EDIEL02.01: an exact retake of a stored, still unprocessed original repairs a missing processing job exactly once. */
export async function repairMissingInboundProcessingJob(input: {
  mailboxId: string;
  companyId: string | null;
  inboundEmailMessageId: string;
}): Promise<boolean> {
  const { data: message, error: messageError } = await supabaseService.from("inbound_email_messages")
    .select("id,processing_status,raw_edifact_payload").eq("id", input.inboundEmailMessageId).maybeSingle();
  if (messageError) throw messageError;
  if (!message || message.processing_status !== "received") return false;
  const { count, error: countError } = await supabaseService.from("inbound_processing_jobs")
    .select("id", { count: "exact", head: true }).eq("inbound_email_message_id", input.inboundEmailMessageId);
  if (countError) throw countError;
  if (count !== 0) return false;
  const { error } = await supabaseService.from("inbound_processing_jobs").insert({
    company_id: input.companyId,
    mailbox_id: input.mailboxId,
    inbound_email_message_id: input.inboundEmailMessageId,
    status: "queued",
    step: "received",
    payload: { repairedMissingJob: true, hasRawEdifactPayload: Boolean(message.raw_edifact_payload) },
  });
  if (error) {
    if (postgresErrorCode(error) === "23505") return false;
    throw error;
  }
  return true;
}

export async function storeMailboxFetchMessage(input: {
  mailbox: EdielMailboxRow;
  message: Record<string, unknown>;
  actorUserId?:string|null;
  transport?: {accountScope: string; folder: string; uidValidity: number};
}): Promise<{ id: string; deduped: boolean }> {
  // Raw bytes are kept for parsing (per-part charset decoding); the stored text
  // is UTF-8 when valid, else ISO-8859-1 so no byte becomes U+FFFD.
  const sourceBytes =
    Buffer.isBuffer(input.message.source) || input.message.source instanceof Uint8Array
      ? Buffer.from(input.message.source)
      : null;
  const rawMailboxBytesSha256 = sourceBytes ? sha256(sourceBytes) : undefined;
  const uid = imapUnsigned32(input.message.uid);
  if (input.transport && (!uid || !rawMailboxBytesSha256)) {
    throw new Error("imap_verified_fetch_identity_missing");
  }
  const internalDate =
    input.message.internalDate instanceof Date && Number.isFinite(input.message.internalDate.valueOf())
      ? input.message.internalDate.toISOString()
      : null;
  const verifiedTransport: VerifiedImapTransport | undefined = input.transport && uid && rawMailboxBytesSha256 ? {
    identity: {
      imap_account_scope: input.transport.accountScope,
      imap_folder: input.transport.folder,
      imap_uid_validity: input.transport.uidValidity,
      imap_uid: uid,
    },
    mailboxCompanyId: input.mailbox.company_id,
    receivedAtSource: internalDate ? "imap_internal_date" : "poll_observed_at",
  } : undefined;
  const rawEmail = sourceBytes ? rawSourceToText(sourceBytes) : bufferToUtf8(input.message.source);
  const envelope = input.message.envelope as
    | Record<string, unknown>
    | null
    | undefined;
  const fallbackMessageId = verifiedTransport
    ? `${input.mailbox.id}:imap:${sha256(JSON.stringify(verifiedTransport.identity))}`
    : typeof input.message.uid === "number"
      ? `${input.mailbox.id}:uid:${input.message.uid}`
      : null;
  const messageId = stringOrNull(envelope?.messageId)
    ?? extractHeader(rawEmail, "Message-ID")
    ?? fallbackMessageId;

  const fromAddress =
    stringOrNull(extractHeader(rawEmail, "From")) ??
    stringOrNull(
      (Array.isArray(envelope?.from)
        ? (envelope?.from?.[0] as Record<string, unknown>)
        : null
      )?.address,
    );

  const toAddress =
    stringOrNull(extractHeader(rawEmail, "To")) ??
    stringOrNull(
      (Array.isArray(envelope?.to)
        ? (envelope?.to?.[0] as Record<string, unknown>)
        : null
      )?.address,
    );

  const subject =
    stringOrNull(envelope?.subject) ?? extractHeader(rawEmail, "Subject");
  // Check a signed wrapper before decryption. For sign-then-encrypt,
  // verify the inner MIME part after decryption instead.
  const receivedAt = internalDate ?? nowIso()
  const outer = verifiedTransport && sourceBytes
    ? await verifyEmbeddedInboundSignature({ raw: sourceBytes, receivedAt })
    : null
  const wrapper = outer?.content ? rawSourceToText(outer.content) : rawEmail
  const smime = await unpackInboundSmimeIfNeeded({
    rawEmail: wrapper,
    environment: input.mailbox.environment,
    companyId: input.mailbox.company_id,
    ...(verifiedTransport && outer?.status === 'absent' ? { verifiedReceivedAt: receivedAt } : {}),
  });
  const inner = smime.innerSignature ?? (verifiedTransport && smime.decryptedText
    ? await verifyEmbeddedInboundSignature({ raw: smime.decryptedText, receivedAt })
    : null)
  const signature = outer && inner && outer.status !== 'absent' && inner.status !== 'absent'
    ? { status: 'failed', fingerprintSha256: null }
    : outer && outer.status !== 'absent' ? outer : inner ?? outer
  const source = inner?.content ?? smime.decryptedText ?? outer?.content ?? sourceBytes ?? rawEmail
  const parseSource = Buffer.isBuffer(source) ? rawSourceToText(source) : source
  // A raw interchange with trailing blank lines is not a MIME header.
  const parsedMime = splitMimeParts(smime.securityStatus === 'decrypted' && parseSource
    && /^(?:UNA|UNB)/i.test(parseSource.trimStart()) ? parseSource.trim() : source)
  if (verifiedTransport && signature) {
    verifiedTransport.senderChecks = {
      ...receiverChecks(rawEmail ?? '', receivingServer(input.mailbox.imap_host, input.mailbox.environment)),
      smime: signature.status,
      signer: signature.fingerprintSha256,
      signedPayload: signature.status === 'verified' && parsedMime.rawEdifactPayload
        ? sha256(parsedMime.rawEdifactPayload) : null,
    }
  }
  // The certificate that decrypted the mail (a company-bound certificate row or
  // EDIEL_SMIME_CERT_COMPANY_ID) is evidence of the key, never of the tenant.
  // Only a company-owned mailbox names a company at storage; the EDIFACT
  // resolver decides for a platform-shared mailbox.
  const storageCompanyId = isPlatformSharedMailbox(input.mailbox) ? null : input.mailbox.company_id;

  const stored = await storeInboundEmail({
    mailboxId: input.mailbox.id,
    actorUserId:input.actorUserId??null,
    companyId: storageCompanyId,
    environment: input.mailbox.environment,
    internetMessageId: messageId,
    fromAddress,
    toAddress,
    subject,
    receivedAt: internalDate,
    rawEmail,
    rawEdifactPayload: parsedMime.rawEdifactPayload,
    bodyText: parsedMime.bodyText ?? parseSource,
    bodyHtml: parsedMime.bodyHtml,
    hasAttachments: parsedMime.attachments.length > 0,
    attachments: [
      ...parsedMime.attachments,
      ...(smime.detected
        ? [
            {
              filename: "smime.p7m",
              mimeType: "application/pkcs7-mime",
              sizeBytes: sourceBytes?.length ?? Buffer.byteLength(rawEmail ?? "", "utf8"),
              rawText: smime.decryptedText ?? null,
              isEdifactCandidate: Boolean(parsedMime.rawEdifactPayload),
              metadata: {
                securityStatus: smime.securityStatus,
                encryptedPayloadRef: smime.encryptedPayloadRef,
                smimeValidationError: smime.validationError,
                decryptedPayloadStoredInBodyText: Boolean(smime.decryptedText),
                matchedCertificateId: smime.matchedCertificateId ?? null,
                matchedCompanyId: smime.matchedCompanyId ?? null,
                matchedOwnerEdielId: smime.matchedOwnerEdielId ?? null,
                matchedOwnerSubaddress: smime.matchedOwnerSubaddress ?? null,
                recipientFingerprint: smime.recipientFingerprint ?? null,
                recipientSerialNumber: smime.recipientSerialNumber ?? null,
                evidence: smime.evidence ?? null,
              },
            },
          ]
        : []),
    ],
  }, rawMailboxBytesSha256, verifiedTransport);

  if (!stored.deduped && smime.detected) {
    const { error: payloadError } = await supabaseService
      .from("ediel_message_payloads")
      .insert({
        company_id:storageCompanyId,
        created_by:input.actorUserId??null,
        ediel_message_id: null,
        inbound_email_message_id:stored.id,
        payload_kind: "inbound_smime",
        raw_payload: smime.decryptedText ?? null,
        raw_payload_hash: smime.decryptedText
          ? sha256(smime.decryptedText)
          : null,
        encryption_mode: "smime",
        signing_mode: "none",
        security_status: smime.securityStatus,
        encrypted_payload_ref: smime.encryptedPayloadRef,
        decrypted_payload_ref: smime.decryptedText
          ? `inbound-decrypted://${stored.id}`
          : null,
        smime_verified_at:
          smime.securityStatus === "decrypted" ? nowIso() : null,
        smime_validation_error: smime.validationError,
        metadata: {
          inboundEmailMessageId: stored.id,
          mailboxId: input.mailbox.id,
          environment: input.mailbox.environment,
          matchedCertificateId: smime.matchedCertificateId ?? null,
          matchedCompanyId: smime.matchedCompanyId ?? null,
          matchedOwnerEdielId: smime.matchedOwnerEdielId ?? null,
          matchedOwnerSubaddress: smime.matchedOwnerSubaddress ?? null,
          recipientFingerprint: smime.recipientFingerprint ?? null,
          recipientSerialNumber: smime.recipientSerialNumber ?? null,
          evidence: smime.evidence ?? null,
        },
        status:
          smime.securityStatus === "decrypted" ? "stored" : "manual_review",
      });
    if (payloadError) {
      console.warn(
        "[inbound-mail] Kunde inte spara S/MIME payload-spår",
        {code:payloadError.code},
      );
    }
  }

  return stored;
}

export async function pollEdielMailbox(input: {
  mailbox: EdielMailboxRow;
  actorUserId?:string|null;
  workerId?: string;
  maxMessages?: number;
  /** När tiden är slut hämtas bara de första 25 i varje del. Resten hämtas nästa gång. */
  fetchUntil?: number;
  markSeen?: boolean;
  forceLock?: boolean;
  includeSeenRecent?: boolean;
  trackUids?: boolean;
  resumeUid?: { scope: string; uid: number };
  manualCompanyPickup?: boolean;
  resolveManualUids?: (batch: {
    accountScope: string; folder: string; validity: number; uids: number[];
  }) => Promise<number[]>;
  continueUnreadRun?: boolean;
  unreadProgressScope?: string;
  recentDays?: number;
}): Promise<PollMailboxResult> {
  if (input.manualCompanyPickup && (input.markSeen !== false || input.forceLock || input.trackUids ||
      input.resumeUid || (input.continueUnreadRun && (!input.unreadProgressScope || !input.resolveManualUids)))) {
    throw new Error("Ogiltig manuell brevlådesynk.");
  }
  const workerId = input.workerId ?? "inbound-mail-engine";
  const result: PollMailboxResult = {
    outcome: "failed",
    mailboxId: input.mailbox.id,
    mailboxName: input.mailbox.mailbox_name,
    environment: input.mailbox.environment,
    fetched: 0,
    unseenFetched: 0,
    seenRecentFetched: 0,
    searchedSeenRecentSince: null,
    folder: null,
    stored: 0,
    deduped: 0,
    skippedLocked: false,
    inboundEmailMessageIds: [],
    dedupedInboundEmailMessageIds: [],
    processed: 0,
    errors: [],
  };

  const locked = await markMailboxPollStarted(
    input.mailbox.id,
    workerId,
    input.resumeUid ? false : input.forceLock ?? false,
    Boolean(input.resumeUid || input.manualCompanyPickup),
    input.mailbox,
  );
  if (!locked) {
    result.skippedLocked = true;
    result.outcome = "skipped_locked";
    return result;
  }

  const heartbeat = startMailboxLeaseHeartbeat(locked);
  const ensuredArchive = new Set<string>();
  try {
    const mailbox = resolveEffectiveMailboxForPolling(input.mailbox);
    if (!mailbox.imap_host || !mailbox.username) {
      throw new Error(
        `Mailbox saknar imap_host eller username. email=${mailbox.email_address ?? "saknas"}, environment=${mailbox.environment}.`,
      );
    }

    const password = resolveMailboxPasswordFromSecretReference(mailbox);
    if (!password) {
      throw new Error(
        "Brevlådans lösenordsreferens kunde inte lösas.",
      );
    }

    const imapPort = mailbox.imap_port ?? 993;
    // IMAPS or mandatory STARTTLS; metadata can request IMAPS but never cleartext.
    const imapTls = resolveImapTls({
      host: mailbox.imap_host,
      port: imapPort,
      secure: metadataBool(mailbox, "imap_secure", imapPort === 993),
      environment: mailbox.environment,
    });
    const client = new ImapFlow({
      host: mailbox.imap_host,
      port: imapPort,
      ...imapTls,
      auth: {
        user: mailbox.username,
        pass: password,
      },
      logger: false,
      // Bounded so a stalled IMAP server fails this mailbox (recorded in
      // last_error) instead of hanging the cron until the 300s platform limit.
      connectionTimeout: 30_000,
      greetingTimeout: 15_000,
      socketTimeout: 90_000,
    });
    // After connect imapflow reports connection failures (e.g. socket timeout)
    // as 'error' events; without a listener Node throws them as
    // uncaughtException. The in-flight command is rejected too, so the catch
    // below records the mailbox failure.
    // typeof guard only for test doubles without EventEmitter; ImapFlow always has on().
    if (typeof client.on === "function") {
      client.on("error", (error: Error) => {
        console.warn("[inbound-mail] IMAP connection error", { mailboxId: mailbox.id, error: error.message });
      });
    }

    await client.connect();
    const folder = normalizeImapMailboxFolder(
      mailbox.metadata?.imap_folder ?? mailbox.metadata?.folder,
    );
    result.folder = folder;
    const lock = await client.getMailboxLock(folder);

    let transportHold: string | null = null;
    let hasPendingSources = false;
    let retryHold: string | null = null;
    try {
      const selected = client.mailbox;
      const validity = selected ? imapUnsigned32(selected.uidValidity) : null;
      if (!selected || !validity || !selected.path || Buffer.byteLength(selected.path, "utf8") > 1024) {
        throw new Error("imap_verified_mailbox_identity_missing");
      }
      const transport = {
        accountScope: sha256(JSON.stringify([
          mailbox.imap_host.toLowerCase(), imapPort, mailbox.username,
          normalizeEnvironment(input.mailbox.environment) ?? "test", input.mailbox.company_id ?? null,
        ])),
        folder: selected.path,
        uidValidity: validity,
      };
      let fetched = 0;
      const maxMessages = input.maxMessages ?? 25;
      const fetchOptions = {
        uid: true,
        envelope: true,
        source: true,
        internalDate: true,
        flags: true,
      };
      const seenUids = new Set<number>();
      const awaitingBusiness = new Set<number>();
      const maySetSeen = !input.resumeUid && input.markSeen !== false;

      const requireSelectedEpoch = () => {
        const current = client.mailbox;
        if (!current || imapUnsigned32(current.uidValidity) !== validity || current.path !== transport.folder) {
          throw new Error("imap_scan_mailbox_epoch_changed");
        }
      };


      const handleFetchedMessage = async (
        message: unknown,
        bucket: "unseen" | "seenRecent" | "newUid",
        budget = maxMessages,
      ) => {
        if (fetched >= budget) return false;
        const uid = (message as { uid?: unknown }).uid;
        if (typeof uid === "number" && seenUids.has(uid)) return true;
        if (typeof uid === "number") seenUids.add(uid);

        fetched += 1;
        result.fetched += 1;
        if (bucket === "unseen") result.unseenFetched += 1;
        if (bucket === "seenRecent") result.seenRecentFetched += 1;

        let stored: { id: string; deduped: boolean } | null = null;
        try {
          stored = await storeMailboxFetchMessage({
            mailbox: input.mailbox,
            actorUserId:input.actorUserId??null,
            message: message as unknown as Record<string, unknown>,
            transport,
          });
        } catch (error) {
          const sqlState = postgresErrorCode(error);
          const errorMessage = error instanceof Error
            ? error.message
            : sqlState && /^[0-9A-Z]{5}$/.test(sqlState)
              ? `imap_storage_sqlstate_${sqlState}`
              : "Okänt fel vid IMAP-lagring.";
          transportHold ??= errorMessage;
          result.errors.push(errorMessage);
          return false;
        }

        if (stored.deduped) {
          try {
            await repairMissingInboundProcessingJob({ mailboxId: input.mailbox.id, companyId: input.mailbox.company_id ?? null, inboundEmailMessageId: stored.id });
          } catch (error) {
            const failure = error instanceof Error ? error.message : "imap_job_repair_failed";
            transportHold ??= failure;
            result.errors.push(failure);
            return false;
          }
          result.deduped += 1;
          result.dedupedInboundEmailMessageIds.push(stored.id);
        } else {
          result.stored += 1;
          result.inboundEmailMessageIds.push(stored.id);
        }

        const fetchedMessage = message as { flags?: ReadonlySet<string>; source?: Buffer | Uint8Array };
        if (maySetSeen && typeof uid === "number" && !fetchedMessage.flags?.has("\\Seen")) {
          if (!stored.deduped) {
            awaitingBusiness.add(uid);
            return true;
          }
          const canAcknowledge = supabaseService.rpc.bind(supabaseService) as unknown as (
            name: "gridex_can_acknowledge_verified_imap_source_v1",
            args: {
              p_mailbox: string; p_worker: string; p_claimed_at: string; p_mail: string;
              p_scope: string; p_folder: string; p_validity: number; p_uid: number; p_sha256: string;
            },
          ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
          try {
            const { data, error } = await canAcknowledge("gridex_can_acknowledge_verified_imap_source_v1", {
              p_mailbox: locked.id, p_worker: locked.locked_by, p_claimed_at: locked.locked_at, p_mail: stored.id,
              p_scope: transport.accountScope, p_folder: transport.folder, p_validity: validity, p_uid: uid,
              p_sha256: sha256(Buffer.from(fetchedMessage.source!)),
            });
            if (error) throw new Error(error.message);
            if (data === false) {
              awaitingBusiness.add(uid);
            } else {
              if (data !== true) throw new Error("imap_seen_business_receipt_invalid");
              requireSelectedEpoch();
              if (!await client.messageFlagsAdd(uid, ["\\Seen"], { uid: true })) {
                throw new Error("imap_seen_store_not_confirmed");
              }
              // Steg 4: durable + Seen (after business receipt) -> archive. A failed
              // move never undoes the receipt or Seen; it is reported as a poll error.
              const archived = await archiveAcknowledgedImapMessage({
                client, uid, archiveFolder: resolveImapArchiveFolder(mailbox.metadata, transport.folder), ensured: ensuredArchive,
              });
              if (archived === "failed") result.errors.push("imap_archive_failed");
            }
          } catch (error) {
            const failure = error instanceof Error ? error.message : "imap_seen_business_receipt_unavailable";
            transportHold ??= failure;
            result.errors.push(failure);
            return false;
          }
        }
        return true;
      };

      // ImapFlow forbids other IMAP commands (Seen/STORE) while a FETCH
      // iteration is open: it deadlocks client-side until socket timeout.
      // Collect at most the remaining budget of new UIDs, let the FETCH finish,
      // then store each message and check its exact terminal receipt before Seen.
      const pollUids = async (
        query: Record<string, unknown>,
        bucket: "unseen" | "seenRecent",
      ) => {
        const batch: unknown[] = [];
        const batchUids = new Set<number>();
        for await (const message of client.fetch(query, fetchOptions)) {
          const uid = (message as { uid?: unknown }).uid;
          if (typeof uid === "number" && (seenUids.has(uid) || batchUids.has(uid))) continue;
          if (typeof uid === "number") batchUids.add(uid);
          batch.push(message);
          if (fetched + batch.length >= maxMessages) break;
        }
        for (const message of batch) {
          await handleFetchedMessage(message, bucket);
          if (fetched >= maxMessages) break;
        }
      };

      const manualProgress = !input.resumeUid && input.continueUnreadRun === true && input.markSeen === false;
      const trackScheduledUids = !manualProgress && input.trackUids === true && !input.includeSeenRecent;
      const recentDays = Number.isFinite(input.recentDays) && Number(input.recentDays) > 0
        ? Math.min(Math.floor(Number(input.recentDays)), 30) : 14;


      if (input.resumeUid || trackScheduledUids) {
        const scope = sha256(JSON.stringify([transport.accountScope, transport.folder, validity]));
        if (input.resumeUid && (input.resumeUid.scope !== scope || !imapUnsigned32(input.resumeUid.uid))) {
          throw new Error("imap_scan_retry_scope_changed");
        }
        const scan = await openEdielImapScan({
          claim: locked, uidValidity: validity, uidNext: selected.uidNext, scope,
          requireExisting: Boolean(input.resumeUid),
        });
        const boundary = scan.lastUid;
        const pending = { ...scan.retries };

        async function processUid(uid: number, budget: number, unseen: boolean): Promise<string | null> {
          let message: Awaited<ReturnType<typeof client.fetchOne>>;
          try {
            message=await client.fetchOne(String(uid),fetchOptions,{uid:true});
          } catch {
            requireSelectedEpoch();
            return "imap_scan_source_fetch_failed";
          }
          requireSelectedEpoch();
          if (!message) {
            const remaining=await client.search({uid:`${uid}:${uid}`},{uid:true});
            requireSelectedEpoch();
            if (Array.isArray(remaining) && remaining.length===0) return "imap_scan_retry_source_absent";
            return "imap_scan_searched_uid_missing";
          }
          if (message.uid!==uid) return "imap_scan_fetched_unexpected_uid";
          const stored=await handleFetchedMessage(message,unseen?"unseen":"newUid",budget);
          if (stored) return awaitingBusiness.has(uid) ? IMAP_BUSINESS_RECEIPT_PENDING : null;
          const failure=result.errors.at(-1);
          return failure==="imap_verified_fetch_identity_missing" || failure==="imap_transport_identity_bytes_conflict"
            ? failure : "imap_scan_source_storage_pending";
        }

        async function processTracked(uid: number,budget: number,unseen: boolean,isRetry: boolean) {
          const errorCount=result.errors.length;
          const failure=await processUid(uid,budget,unseen);
          if (!failure || (!isRetry && failure==="imap_scan_retry_source_absent")) {
            delete pending[String(uid)];
            return;
          }
          pending[String(uid)]=nextEdielImapRetry(pending[String(uid)],failure);
          if (failure !== IMAP_BUSINESS_RECEIPT_PENDING || pending[String(uid)].reviewRequired) {
            retryHold ??= failure;
            if (result.errors.length===errorCount) result.errors.push(failure);
          }
        }

        if (input.resumeUid) {
          const uid=input.resumeUid.uid;
          if (!pending[String(uid)] || uid>scan.upperUid) throw new Error("imap_scan_retry_receipt_not_found");
          await processTracked(uid,1,false,true);
          requireSelectedEpoch();
          await scan.advance(boundary,pending);
        } else {
          // New sources each retain the normal budget. A separate bounded, due
          // retry can never consume that budget or block the next live UID.
          const discovered=await client.search({seen:false},{uid:true});
          const arrivals=boundary<scan.upperUid
            ? await client.search({uid:`${boundary+1}:${scan.upperUid}`},{uid:true}) : [];
          if (!Array.isArray(discovered) || !Array.isArray(arrivals)
            || [...discovered,...arrivals].some(uid=>imapUnsigned32(uid)===null)) {
            throw new Error("imap_scan_uid_search_invalid");
          }
          if (arrivals.some(uid=>uid<=boundary || uid>scan.upperUid)) {
            throw new Error("imap_scan_uid_search_outside_boundary");
          }
          requireSelectedEpoch();
          const unseen=new Set(discovered);
          const oldUnread=discovered.filter(uid=>uid<=boundary).sort((a,b)=>a-b);
          const pendingBusiness=Object.entries(pending)
            .filter(([,retry])=>retry.reason===IMAP_BUSINESS_RECEIPT_PENDING)
            .map(([uid])=>Number(uid));
          let heldTechnical = new Set<number>();
          let oldScanAvailable = true;
          if (maySetSeen) {
            try {
              heldTechnical = await readHeldTechnicalE66ImapUids({
                claim: locked, accountScope: transport.accountScope, folder: transport.folder,
                uidValidity: validity, uids: [...oldUnread.filter(uid=>!pending[String(uid)]),...pendingBusiness],
              });
              requireSelectedEpoch();
            } catch {
              requireSelectedEpoch();
              oldScanAvailable = false;
              result.errors.push("imap_technical_hold_read_unavailable");
            }
            // SV.11: brev till fel mottagare tas bort när svaret är sänt och innehållet är tömt.
            const removal = await removeWrongRecipientMail({ client, claim: locked, transport, known: Object.keys(pending).map(Number) });
            requireSelectedEpoch();
            for (const uid of removal.removed) heldTechnical.add(uid);
            if (removal.failed) result.errors.push("imap_wrong_recipient_removal_failed");
          }
          const removedHeldRetry = [...heldTechnical].some(uid=>String(uid) in pending);
          for (const uid of heldTechnical) delete pending[String(uid)];
          const candidates=[...new Set([...arrivals.sort((a,b)=>a-b),...(oldScanAvailable ? oldUnread : [])])]
            .filter(uid=>!heldTechnical.has(uid) && !pending[String(uid)]);
          const due=Object.entries(pending).filter(([uid,retry])=>Number(uid)<=scan.upperUid
            && !retry.reviewRequired && retry.nextAttemptAt!==null && Date.parse(retry.nextAttemptAt)<=Date.now())
            .sort(([,a],[,b])=>String(a.nextAttemptAt).localeCompare(String(b.nextAttemptAt)));
          const dueTransport = due.find(([,retry])=>retry.reason!==IMAP_BUSINESS_RECEIPT_PENDING);
          const dueBusiness = maySetSeen && oldScanAvailable
            ? due.filter(([,retry])=>retry.reason===IMAP_BUSINESS_RECEIPT_PENDING).slice(0,maxMessages)
            : [];
          let nextUid=boundary;
          const selectedUids=candidates.slice(0,maxMessages);
          const outOfTime=(done: number)=>done>=25 && input.fetchUntil!==undefined && Date.now()>=input.fetchUntil;
          let completed=0;
          for (const uid of selectedUids) {
            if (outOfTime(completed)) break;
            await processTracked(uid,maxMessages,unseen.has(uid),false);
            nextUid=Math.max(nextUid,uid);
            completed++;
          }
          if (completed===candidates.length) nextUid=scan.upperUid;
          requireSelectedEpoch();
          if (nextUid!==boundary || selectedUids.length>0 || removedHeldRetry) await scan.advance(nextUid,pending);
          if (dueTransport) await processTracked(Number(dueTransport[0]),maxMessages+1,false,true);
          for (const [index,[uid]] of dueBusiness.entries()) {
            if (outOfTime(index)) break;
            await processTracked(Number(uid),2*maxMessages+1,false,true);
          }
          if (dueTransport || dueBusiness.length>0) {
            requireSelectedEpoch();
            await scan.advance(nextUid,pending);
          }
        }
        hasPendingSources = Object.values(pending).some(retry=>
          retry.reason!==IMAP_BUSINESS_RECEIPT_PENDING || retry.reviewRequired);
      } else if (manualProgress) {
        const scan = await openEdielImapScan({
          claim: locked, uidValidity: validity, uidNext: selected.uidNext,
          scope: sha256(JSON.stringify([
            transport.accountScope, transport.folder, validity, "manual-unread",
            input.unreadProgressScope ?? "operator-admin", input.includeSeenRecent ? recentDays : null,
          ])),
          startAtZero: true,
        });
        const boundary = scan.lastUid;
        const discovered = await client.search({ seen: false }, { uid: true });
        const since = new Date(Date.now() - recentDays * 24 * 60 * 60 * 1000);
        const recent = input.includeSeenRecent ? await client.search({ since }, { uid: true }) : [];
        if (!Array.isArray(discovered) || !Array.isArray(recent)
          || [...discovered, ...recent].some(uid => imapUnsigned32(uid) === null)) {
          throw new Error("imap_scan_uid_search_invalid");
        }
        if (input.includeSeenRecent) result.searchedSeenRecentSince = since.toISOString();
        requireSelectedEpoch();
        const unseen = new Set(discovered);
        const candidates = [...new Set([...discovered, ...recent])]
          .filter(uid => uid > boundary && uid <= scan.upperUid)
          .sort((a, b) => a - b);
        let nextUid = boundary;
        let completed = 0;
        for (const uid of candidates.slice(0,maxMessages)) {
          const message=await client.fetchOne(String(uid),fetchOptions,{uid:true});
          requireSelectedEpoch();
          if (!message) {
            // An empty FETCH alone does not prove expunge. Keep the UID pending
            // unless an exact search confirms its absence in this epoch.
            const remaining=await client.search({uid:`${uid}:${uid}`},{uid:true});
            if (!Array.isArray(remaining) || remaining.length!==0) {
              transportHold??="imap_scan_searched_uid_missing";
              result.errors.push("imap_scan_searched_uid_missing");
              break;
            }
          } else {
            if (message.uid!==uid) {
              transportHold??="imap_scan_fetched_unexpected_uid";
              result.errors.push("imap_scan_fetched_unexpected_uid");
              break;
            }
            const stored = await handleFetchedMessage(message, unseen.has(uid) ? "unseen" : "seenRecent");
            if (!stored) {
              transportHold??="imap_scan_source_storage_pending";
              if (uid>boundary) break;
              continue;
            }
          }
          completed++;
          nextUid=Math.max(nextUid,uid);
        }
        if (completed===candidates.length) nextUid=scan.upperUid;
        requireSelectedEpoch();
        if (input.manualCompanyPickup && input.resolveManualUids) {
          const uids = [...scan.manualPending, ...candidates.slice(0, completed).filter(uid => seenUids.has(uid))];
          // Save before classifying. A lost read/lease cannot consume a stored
          // source, even if the worker has already archived its IMAP message.
          if (nextUid !== boundary) await scan.advance(nextUid, scan.retries, uids);
          if (uids.length && !transportHold) {
            const remaining = await input.resolveManualUids({ ...transport, validity, uids });
            if (remaining.some(uid => !uids.includes(uid))) throw new Error("imap_scan_checkpoint_invalid");
            requireSelectedEpoch();
            if (remaining.length !== uids.length) await scan.advance(nextUid, scan.retries, remaining);
          }
        } else if (nextUid!==boundary) await scan.advance(nextUid);
      } else {
        await pollUids({ seen: false }, "unseen");
      }

      if (!input.resumeUid && input.includeSeenRecent && !manualProgress && fetched < maxMessages) {
        const since = new Date(Date.now() - recentDays * 24 * 60 * 60 * 1000);
        result.searchedSeenRecentSince = since.toISOString();
        // Fetch all recent messages instead of only seen:true. Several IMAP
        // providers differ in how they expose Seen/Unseen after webmail or
        // previous client access. UID de-dupe above prevents duplicates from
        // the unseen pass, while this keeps manual AGT sync from missing a
        // message just because it is already read or has inconsistent flags.
        await pollUids({ since }, "seenRecent");
      }
    } finally {
      lock.release();
      await client.logout().catch(() => undefined);
    }

    const partial = hasPendingSources;
    const complete = transportHold === null && !partial;
    heartbeat.stop();
    const committed = await markMailboxPollFinished({
      claim: locked,
      ok: complete,
      errorMessage: partial ? retryHold ?? MAILBOX_POLL_PARTIAL : transportHold ?? retryHold,
      ...(input.manualCompanyPickup || input.resumeUid || input.continueUnreadRun || input.includeSeenRecent ? { preserveLastSuccess: true } : {}),
      ...(input.manualCompanyPickup || (complete && (input.continueUnreadRun || input.includeSeenRecent)) ? { preserveLastError: true } : {}),
    });
    if (committed) result.outcome = complete ? "complete" : partial ? "partial" : "failed";
    else result.errors.push("mailbox_poll_claim_lost");
    return result;
  } catch (error) {
    heartbeat.stop();
    const message =
      error instanceof Error ? error.message : "Okänt pollingfel.";
    result.errors.push(message);
    await markMailboxPollFinished({
      claim: locked,
      ok: false,
      errorMessage: message,
      ...(input.manualCompanyPickup || input.resumeUid ? { preserveLastError: true } : {}),
    });
    return result;
  }
}

/** A run ends within five minutes (EDIEL_CRON_MAX_DURATION_SECONDS). A job that is still held after that has no owner. */
export const EDIEL_INBOUND_STALE_JOB_MINUTES = 6;

export async function claimQueuedInboundProcessingJobs(
  workerId: string,
  limit = 50,
  environment: EdielEnvironment | null = null,
): Promise<InboundProcessingJobRow[]> {
  const owner = makeWorkerId(workerId);
  const { data, error } = await supabaseService.rpc("claim_inbound_processing_jobs", {
    p_environment: environment,
    p_limit: limit,
    p_worker_id: owner,
    p_stale_after: `${envInt("EDIEL_INBOUND_STALE_JOB_LOCK_MINUTES", EDIEL_INBOUND_STALE_JOB_MINUTES)} minutes`,
  });

  if (!error) {
    const rows = (data ?? []) as InboundProcessingJobRow[];
    if (rows.some(row => readInboundLeaseReceipt(row)?.locked_by !== owner || row.status !== "processing")) {
      throw new Error("inbound_processing_job_claim_invalid");
    }
    return rows;
  }

  // The legacy global read and write cannot preserve a selected environment.
  if (environment !== null) throw error;
  const message = postgresErrorMessage(error);
  if (!/claim_inbound_processing_jobs|schema cache|Could not find/i.test(message)) throw error;

  // Compatibility fallback for environments where the migration has not yet run.
  // The update below includes a stale/null lock predicate to reduce the chance of
  // double processing until the RPC is deployed.
  const candidates = await listQueuedInboundProcessingJobs(limit);
  const claimed: InboundProcessingJobRow[] = [];
  for (const job of candidates) {
    const locked = await markInboundProcessingJobStarted(job, owner);
    if (locked) claimed.push(locked);
  }
  return claimed;
}

export async function listQueuedInboundProcessingJobs(
  limit = 50,
): Promise<InboundProcessingJobRow[]> {
  const staleLockCutoff = new Date(
    Date.now() - envInt("EDIEL_INBOUND_STALE_JOB_LOCK_MINUTES", EDIEL_INBOUND_STALE_JOB_MINUTES) * 60_000,
  ).toISOString();
  const { data, error } = await supabaseService
    .from("inbound_processing_jobs")
    .select("*")
    .in("status", ["queued", "retry", "processing"])
    .or(`locked_at.is.null,locked_at.lt.${staleLockCutoff}`)
    .order("created_at", { ascending: true })
    .limit(limit);

  if (error) throw error;
  const maxAttempts = envInt("EDIEL_INBOUND_MAX_JOB_ATTEMPTS", 5);
  return ((data ?? []) as InboundProcessingJobRow[]).filter(
    (job) => Number(job.attempts_count ?? 0) < maxAttempts,
  );
}

export async function markInboundProcessingJobStarted(
  job: InboundProcessingJobRow,
  workerId: string,
): Promise<InboundProcessingJobRow | null> {
  const owner = makeWorkerId(workerId);
  const staleLockCutoff = new Date(
    Date.now() - envInt("EDIEL_INBOUND_STALE_JOB_LOCK_MINUTES", EDIEL_INBOUND_STALE_JOB_MINUTES) * 60_000,
  ).toISOString();
  const nextAttempts = Number(job.attempts_count ?? 0) + 1;
  const { data, error } = await supabaseService
    .from("inbound_processing_jobs")
    .update({
      status: "processing",
      step: "processor_started",
      locked_at: nowIso(),
      locked_by: owner,
      started_at: nowIso(),
      finished_at: null,
      attempts_count: nextAttempts,
      error_message: null,
      updated_at: nowIso(),
    })
    .eq("id", job.id)
    .or(`locked_at.is.null,locked_at.lt.${staleLockCutoff}`)
    .in("status", ["queued", "retry", "received", "processing"])
    .select("*")
    .maybeSingle();

  if (error) throw error;
  const receipt = readInboundLeaseReceipt(data);
  if (data && (!receipt || receipt.id !== job.id || receipt.locked_by !== owner)) {
    throw new Error("inbound_processing_job_claim_invalid");
  }
  return (data ?? null) as InboundProcessingJobRow | null;
}

type InboundJobFinishAuthority =
  | { kind: "claim"; receipt: InboundLeaseReceipt }
  | { kind: "idle"; status: string; updatedAt: string };

export async function markInboundProcessingJobFinished(input: {
  jobId: string;
  authority: InboundJobFinishAuthority;
  status: "done" | "manual_review" | "retry" | "failed";
  step?: string | null;
  errorMessage?: string | null;
}): Promise<boolean> {
  // Resolving a review (including "Köa om" → queued) stamps review_resolved_at.
  // When the same job later returns to manual_review, clear the sticky resolution
  // and refresh operational review metadata so the open-review UI /
  // canonical_resolve_inbound_manual_review / architecture checks stay actionable.
  const reopenManualReview =
    input.status === "manual_review"
      ? {
          review_resolved_at: null,
          review_resolution: null,
          review_owner: "tenant_operations",
          review_priority: "normal",
          review_reason:
            input.errorMessage ??
            input.step ??
            "manual_review_unclassified",
          review_sla_due_at: new Date(
            Date.now() + 24 * 60 * 60 * 1000,
          ).toISOString(),
        }
      : {};

  let query = supabaseService
    .from("inbound_processing_jobs")
    .update({
      status: input.status,
      step: input.step ?? input.status,
      locked_at: null,
      locked_by: null,
      finished_at: nowIso(),
      error_message: input.errorMessage ?? null,
      updated_at: nowIso(),
      ...reopenManualReview,
    })
    .eq("id", input.jobId);

  const authority = input.authority;
  if (authority?.kind === "claim") {
    const receipt = readInboundLeaseReceipt(authority.receipt);
    if (!receipt || receipt.id !== input.jobId) return false;
    query = query.eq("status", "processing")
      .eq("locked_by", receipt.locked_by).eq("locked_at", receipt.locked_at);
  } else if (authority?.kind === "idle" &&
      ["queued", "retry", "received", "manual_review"].includes(authority.status) &&
      typeof authority.updatedAt === "string" && authority.updatedAt.trim()) {
    query = query.eq("status", authority.status).eq("updated_at", authority.updatedAt)
      .is("locked_by", null).is("locked_at", null);
  } else return false;
  const { data, error } = await query.select("id").maybeSingle();
  if (error) throw error;
  return Boolean(data?.id);
}

export async function syncActiveInboundProcessingJobForMessage(input: {
  inboundEmailMessageId: string;
  outcomeStatus: string;
  errorMessage?: string | null;
}): Promise<boolean> {
  return (await syncActiveInboundProcessingJobForMessageWithReason(input)) === "synced";
}

/** OPS-1711-36: the same idle-job sync, returning why it abstained instead of a bare false. */
export async function syncActiveInboundProcessingJobForMessageWithReason(input: {
  inboundEmailMessageId: string;
  outcomeStatus: string;
  errorMessage?: string | null;
}): Promise<InboundJobSyncResult> {
  const nextStatus =
    input.outcomeStatus === "processed" ? "done" : "manual_review";

  const { data, error } = await supabaseService
    .from("inbound_processing_jobs")
    .select("id,status,locked_by,locked_at,updated_at")
    .eq("inbound_email_message_id", input.inboundEmailMessageId)
    .in("status", [
      "queued",
      "retry",
      "received",
      "processing",
      "manual_review",
    ])
    .order("created_at", { ascending: false })
    .limit(1);

  if (error) throw error;
  const job = data?.[0] as Pick<InboundProcessingJobRow, "id" | "status" | "locked_by" | "locked_at" | "updated_at"> | undefined;
  if (!job?.id) return "no_active_job";
  // The active worker keeps its protected ownership; it finalizes the job itself.
  if (job.status === "processing" || job.locked_by !== null || job.locked_at !== null) return "worker_owns_job";
  if (typeof job.updated_at !== "string" || !job.updated_at.trim()) return "job_row_incomplete";

  const finished = await markInboundProcessingJobFinished({
    jobId: job.id,
    authority: { kind: "idle", status: job.status, updatedAt: job.updated_at },
    status: nextStatus,
    step: input.outcomeStatus,
    errorMessage: input.errorMessage ?? null,
  });
  return finished ? "synced" : "concurrent_change";
}

type RecoveredAckOriginal = {
  edielMessageId: string;
  mailboxId: string;
  companyId: string;
  environment: string;
};

type ClassifiedJobStatus = "done" | "manual_review";
type CompleteE66Classification = (scope: {
  jobId: string;
  companyId: string;
  environment: EdielEnvironment;
  mailboxId: string;
  actorUserId: string;
  workerId: string;
  claimedAt: string;
  status: ClassifiedJobStatus;
}) => Promise<
  | { kind: "completed"; sourceId: string; classificationStatus: ClassifiedJobStatus; replayed: boolean }
  | { kind: "no_eligible" }
  | { kind: "held_legacy"; classification: "protocol_duplicate" | "identity_conflict" }
>;

export async function processQueuedInboundProcessingJobs(
  input: {
    workerId?: string;
    limit?: number;
    environment?: EdielEnvironment | null;
    actorUserId?: string | null;
    completeE66Classification?: CompleteE66Classification;
    /** Native proof harness only; see lib/ediel/inbound/environmentGate.ts. */
    allowTestEnvironmentBusinessEffects?: boolean;
  } = {},
): Promise<{
  processed: number;
  failed: number;
  recoveredAckOriginals?: RecoveredAckOriginal[];
}> {
  if (input.completeE66Classification && (!input.environment || !input.actorUserId)) {
    throw new Error("inbound_e66_classification_scope_required");
  }
  const workerId = input.workerId ?? "inbound-mail-engine";
  const jobs = await claimQueuedInboundProcessingJobs(workerId, input.limit ?? 50, input.environment ?? null);
  const maxAttempts = envInt("EDIEL_INBOUND_MAX_JOB_ATTEMPTS", 5);
  let processed = 0;
  let failed = 0;
  const recoveredAckOriginals: RecoveredAckOriginal[] = [];

  for (const job of jobs) {
    const receipt = readInboundLeaseReceipt(job);
    if (!receipt || job.status !== "processing") throw new Error("inbound_processing_job_claim_invalid");
    if (!job.inbound_email_message_id) {
      const committed = await markInboundProcessingJobFinished({
        jobId: job.id,
        authority: { kind: "claim", receipt },
        status: "failed",
        step: "missing_inbound_email_message_id",
        errorMessage: "Job saknar inbound_email_message_id.",
      });
      if (committed) failed += 1;
      continue;
    }

    try {
      const outcome = await processInboundEmailMessage({
        inboundEmailMessageId: job.inbound_email_message_id,
        actorUserId: input.actorUserId ?? null,
        ...(job.review_resolved_at ? { lease: receipt } : {}),
        ...(input.environment ? { expectedEnvironment: input.environment } : {}),
        allowTestEnvironmentBusinessEffects: input.allowTestEnvironmentBusinessEffects === true,
      });
      let status: ClassifiedJobStatus = outcome.status === "processed" ? "done" : "manual_review";
      let step = outcome.status;
      // NY.68: ett E66 från testsystemet lämnas aldrig till körningen som sparar mätvärden.
      if (input.completeE66Classification && outcome.companyId && !outcome.testSystem) {
        if (!input.environment || !input.actorUserId || !job.mailbox_id) {
          throw new Error("inbound_e66_classification_scope_required");
        }
        const handoff = await input.completeE66Classification({
          jobId: job.id,
          companyId: outcome.companyId,
          environment: input.environment,
          mailboxId: job.mailbox_id,
          actorUserId: input.actorUserId,
          workerId: receipt.locked_by,
          claimedAt: receipt.locked_at,
          status,
        });
        if (handoff.kind === "completed") {
          if (handoff.classificationStatus !== status) throw new Error("inbound_e66_classification_result_mismatch");
          processed += Number(!handoff.replayed);
          continue;
        }
        if (handoff.kind === "held_legacy") {
          status = "manual_review";
          step = handoff.classification;
        }
      }
      const committed = await markInboundProcessingJobFinished({
        jobId: job.id,
        authority: { kind: "claim", receipt },
        status,
        step,
      });
      if (committed) {
        processed += 1;
        if (job.attempts_count > 1 && outcome.companyId && outcome.ackOriginal &&
            outcome.ackOriginal.mailboxId === job.mailbox_id) {
          recoveredAckOriginals.push({ ...outcome.ackOriginal, companyId: outcome.companyId });
        }
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Okänt processfel.";
      // Both claim paths already count the attempt that just failed.
      const attempts = Number(job.attempts_count ?? 0);
      // Ett jobb får bara ge upp när handläggaren har ett ärende om mejlet. Går ärendet inte att spara körs jobbet igen.
      const giveUp = () => recordGaveUpInboundMail({ mailId: String(job.inbound_email_message_id), companyId: job.company_id ?? null,
        mailboxId: job.mailbox_id ?? null, environment: input.environment ?? null, attempts });
      const shouldRetry = attempts < maxAttempts || !(await giveUp());
      const committed = await markInboundProcessingJobFinished({
        jobId: job.id,
        authority: { kind: "claim", receipt },
        status: shouldRetry ? "retry" : "failed",
        step: "processor_failed",
        errorMessage: message,
      });
      if (committed) failed += 1;
      // Jobbet är slut. Nu öppnas granskningen, så att ärendet går att avsluta på mejlets sida.
      if (committed && !shouldRetry) await giveUp();
    }
  }

  return { processed, failed, ...(recoveredAckOriginals.length ? { recoveredAckOriginals } : {}) };
}

const MIME_CUSTODY_FIELDS = 'mailbox_id,imap_account_scope,imap_folder,imap_uid_validity,imap_uid,raw_mailbox_bytes_sha256'

function heldInterchange(value: unknown): boolean {
  return typeof value === 'string' && /^\s*(?:UNA|UNB)/i.test(value) && requiresUtiltsPackagingReview(value)
}

// A legacy original may have several projections. Hold all siblings together.
function heldOriginalIds(rows: Array<{ inbound_email_message_id?: unknown; raw_payload?: unknown }>): Set<string> {
  const held = new Set<string>()
  for (const row of rows) {
    if (typeof row.inbound_email_message_id === 'string' && heldInterchange(row.raw_payload)) {
      held.add(row.inbound_email_message_id)
    }
  }
  return held
}

function holdInboundDiagnostic(row: Record<string, unknown>): boolean {
  if (row.match_status === 'utilts_packaging_review' || row.match_status === 'interchange_reuse_review' ||
      row.match_status === INTERCHANGE_FILE_REJECTED ||
      row.match_status === 'dsn_transport_review' || row.match_status === 'mime_structure_quarantine' || row.match_status === MULTIPLE_EDIFACT_ORIGINALS ||
      row.match_status === IMAP_ORIGINAL_CUSTODY_UNVERIFIED || row.match_status === INBOUND_ORIGINAL_ENVIRONMENT_UNVERIFIED ||
      isDeliveryStatusNotification(stringOrNull(row.raw_email)) ||
      isDeliveryStatusNotification(stringOrNull(row.body_text))) return true

  const original = readRetainedImapMime(row)
  return original.kind === 'unverified' || heldInterchange(row.raw_edifact_payload) ||
    heldInterchange(row.body_text) || heldInterchange(row.raw_email) ||
    (original.kind === 'verified' && (original.mime.physicalEdifactCandidateCount > 1 ||
      heldInterchange(original.mime.rawEdifactPayload)))
}

type DiagnosticHistory = ReadonlyMap<string, { mailboxId: string; environment: EdielEnvironment }>

async function readDiagnosticInboundEnvironments(ids: string[], history?: DiagnosticHistory) {
  const environments = new Map<string, EdielEnvironment>()
  const receipts = new Map<string, string>()
  const unreadable = new Set<string>()
  if (!ids.length) return { environments, receipts, unreadable }
  const { data, error } = await supabaseService.from('inbound_email_messages')
    .select(`id,received_at,environment,ediel_mailboxes(environment),match_status,raw_email,raw_edifact_payload,body_text,${MIME_CUSTODY_FIELDS}`).in('id', ids)
  if (error) throw error
  const rows = new Map(((data ?? []) as Array<Record<string, unknown>>).map(row => [row.id, row]))
  for (const id of ids) {
    const row = rows.get(id)
    if (!row || holdInboundDiagnostic(row)) continue
    const environment = readRetainedInboundEnvironment(row)
    const expected = history?.get(id)
    if (expected && (row.mailbox_id !== expected.mailboxId || row.environment !== expected.environment || environment !== expected.environment)) {
      throw new Error('inbound_diagnostic_history_scope_mismatch')
    }
    if (!environment) continue
    environments.set(id, environment)
    if (concludedUnreadable(row.match_status)) unreadable.add(id)
    // Existing messages remain visible. New diagnostics require the physical
    // instant, including sub-millisecond precision, from the original mail.
    if (typeof row.received_at === 'string' && parseSourceReceiptInstant(row.received_at) !== null) {
      receipts.set(id, row.received_at)
    }
  }
  return { environments, receipts, unreadable }
}

type ExistingInboundEdielMessage = {
  raw_payload?: string | null
  id?: string | null
  inbound_email_message_id?: string | null
  environment?: string | null
  direction?: string | null
  message_standard?: string | null
  company_id?: string | null
  failure_reason?: string | null
}

function requireCompleteDiagnostics(rows: unknown[] | null, count: number | null): void {
  if (!rows || count !== rows.length) {
    throw new Error('Ofullständigt underlag för diagnostik av inkommande Ediel-meddelanden.')
  }
}

// Shared mailbox diagnostics run before company resolution. Only use original
// IDs screened by readDiagnosticInboundEnvironments, including all siblings.
async function readDiagnosticParses(originals: string[], projection: 'hold' | 'create') {
  const ids = new Set(originals)
  if (!ids.size) return []
  const columns = projection === 'hold' ? 'inbound_email_message_id,raw_payload' : '*'
  const { data, error, count } = await supabaseService.from('inbound_ediel_parse_results')
    .select(columns, { count: 'exact' })
    .in('inbound_email_message_id', [...ids])
  if (error) throw error
  requireCompleteDiagnostics(data, count)
  const rows: unknown[] = data ?? []
  if (!rows.every((row): row is Record<string, unknown> =>
    typeof row === 'object' && row !== null && 'inbound_email_message_id' in row &&
    typeof row.inbound_email_message_id === 'string' && ids.has(row.inbound_email_message_id))) {
    throw new Error('Diagnostikens tolkningsresultat tillhör ett annat original.')
  }
  return rows
}

async function listScopedExistingEdielMessageIds(rows: ExistingInboundEdielMessage[], environments: Map<string, EdielEnvironment>): Promise<string[]> {
  const held = heldOriginalIds(rows)
  // Diagnosen för ett oläsbart mejl är inget Ediel-meddelande och har inget att behandla automatiskt.
  const scoped = rows.flatMap(row => row.id && row.inbound_email_message_id && !held.has(row.inbound_email_message_id) &&
    row.message_standard !== 'email' && row.direction === 'inbound' && environments.get(row.inbound_email_message_id) === row.environment
    ? [{ id: row.id, original: row.inbound_email_message_id }] : [])
  if (!scoped.length) return []

  // A single-message projection may have lost the original multi-UNH envelope.
  const heldParses = heldOriginalIds(await readDiagnosticParses(scoped.map(row => row.original), 'hold'))
  return scoped.filter(row => !heldParses.has(row.original)).map(row => row.id)
}

// Internal callers must screen these IDs through readDiagnosticInboundEnvironments.
async function listEdielMessagesForNonDsnInboundEmails(
  ids: string[],
): Promise<ExistingInboundEdielMessage[]> {
  if (ids.length === 0) return [];

  const { data, error, count } = await supabaseService
    .from("ediel_messages")
    .select("id,inbound_email_message_id,environment,direction,raw_payload,message_standard,company_id,failure_reason", { count: 'exact' })
    .in("inbound_email_message_id", ids)
    .order("created_at", { ascending: false });

  if (error) throw error;
  requireCompleteDiagnostics(data, count)
  return (data ?? []) as ExistingInboundEdielMessage[];
}

export async function listEdielMessageIdsForInboundEmails(
  inboundEmailMessageIds: string[],
): Promise<string[]> {
  const { environments } = await readDiagnosticInboundEnvironments([...new Set(inboundEmailMessageIds.filter(Boolean))])
  const messages = await listEdielMessagesForNonDsnInboundEmails([...environments.keys()])
  return listScopedExistingEdielMessageIds(messages, environments)
}

const SPLIT_PART_PAGE = 100
type FilePartsRpc = (name: 'ediel_list_file_part_mails_v1', args: { p_file_mail_ids: string[] }) => PromiseLike<{ data: unknown; error: { message?: string } | null }>

/**
 * NY.54: en mottagen fil till flera bolag delas i en egen mejlrad per meddelande. Hämtningen känner bara filens
 * rad, så delarnas original läses här. Varje del har sitt eget bolag och behandlas var för sig.
 */
export async function listSplitPartEdielMessageIds(fileMailIds: string[]): Promise<string[]> {
  const files = [...new Set(fileMailIds.filter(Boolean))]
  if (!files.length) return []
  const { data, error } = await (supabaseService.rpc as unknown as FilePartsRpc).call(supabaseService, 'ediel_list_file_part_mails_v1', { p_file_mail_ids: files })
  if (error) throw error
  const parts = Array.isArray(data) ? data.filter((part): part is string => typeof part === 'string') : []
  const messageIds: string[] = []
  for (let start = 0; start < parts.length; start += SPLIT_PART_PAGE) messageIds.push(...await listEdielMessageIdsForInboundEmails(parts.slice(start, start + SPLIT_PART_PAGE)))
  return messageIds
}

const historyResult = z.object({
  inbound_email_message_id: z.string().min(1),
  inbound_email_messages: z.object({
    id: z.string().min(1), mailbox_id: z.string().min(1), environment: z.enum(['test', 'production']),
  }),
})

// History belongs to a completed platform poll, never to a company test.
export async function listRecentParsedInboundEmailIds(
  mailboxIds: string[], environment: EdielEnvironment, limit: number,
): Promise<DiagnosticHistory> {
  const history = new Map<string, { mailboxId: string; environment: EdielEnvironment }>()
  if (!mailboxIds.length) return history
  const { data, error } = await supabaseService
    .from('inbound_ediel_parse_results')
    .select('inbound_email_message_id,inbound_email_messages!inner(id,mailbox_id,environment)')
    .in('inbound_email_messages.mailbox_id', mailboxIds)
    .eq('inbound_email_messages.environment', environment)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw error
  for (const row of data ?? []) {
    const result = historyResult.safeParse(row)
    if (!result.success) throw new Error('inbound_diagnostic_history_scope_mismatch')
    const { inbound_email_message_id: id, inbound_email_messages: original } = result.data
    if (original.id !== id ||
        !mailboxIds.includes(original.mailbox_id) || original.environment !== environment ||
        (history.has(id) && history.get(id)?.mailboxId !== original.mailbox_id)) {
      throw new Error('inbound_diagnostic_history_scope_mismatch')
    }
    history.set(id, { mailboxId: original.mailbox_id, environment })
  }
  return history
}

export async function ensureDiagnosticEdielMessagesForInboundEmails(
  inboundEmailMessageIds: string[], history?: DiagnosticHistory,
  /** Ett mejl vars diagnos eller ärende inte kunde sparas. Körningen får då inte redovisas som lyckad för det. */
  onFailure: (failure: string) => void = () => undefined,
): Promise<string[]> {
  const ensureCase = async (message: Record<string, unknown>) => {
    try {
      await ensureUnreadableMailCase(message, { reopen: false })
    } catch (error) {
      onFailure(`${String(message.inbound_email_message_id)}: ${error instanceof Error ? error.message : 'unreadable_mail_case_not_saved'}`)
    }
  }
  const { environments, receipts, unreadable } = await readDiagnosticInboundEnvironments([...new Set(inboundEmailMessageIds.filter(Boolean))], history)
  const ids = [...environments.keys()]
  if (!ids.length) return []

  const existingMessages = await listEdielMessagesForNonDsnInboundEmails(ids)
  const existingIds = await listScopedExistingEdielMessageIds(existingMessages, environments)
  // En tidigare körning kan ha sparat diagnosen men inte ärendet.
  for (const message of existingMessages) {
    if (message.message_standard === 'email' && message.direction === 'inbound' && message.inbound_email_message_id &&
        unreadable.has(message.inbound_email_message_id)) await ensureCase({ ...message })
  }
  const existingInboundIds = new Set(
    existingMessages
      .map((row) => row.inbound_email_message_id)
      .filter((value): value is string => Boolean(value)),
  );
  const missingIds = ids.filter((id) => receipts.has(id) && !existingInboundIds.has(id));
  if (missingIds.length === 0) return existingIds;

  const parsedSources = await readDiagnosticParses(missingIds, 'create')
  const ackSourceIds = [...new Set(parsedSources.flatMap((row) =>
    (row.message_family === "CONTRL" || row.message_family === "APERAK") && typeof row.inbound_email_message_id === "string"
      ? [row.inbound_email_message_id] : []))];
  const pendingAckSourceIds = new Set<string>();
  if (ackSourceIds.length) {
    const { data, error } = await supabaseService.from("inbound_processing_jobs")
      .select("inbound_email_message_id").in("inbound_email_message_id", ackSourceIds)
      .in("status", ["queued", "processing", "retry", "failed"]);
    if (error) throw error;
    for (const job of data ?? []) {
      if (typeof job.inbound_email_message_id === "string") pendingAckSourceIds.add(job.inbound_email_message_id);
    }
  }
  const held = heldOriginalIds(parsedSources)
  const parseInserts = parsedSources.flatMap(row => {
    const inboundId = String(row.inbound_email_message_id)
    const environment = environments.get(inboundId)
    const payload = row.parsed_payload as { retainedSmimeRecovery?: unknown } | null
    if (!environment || held.has(inboundId) || payload?.retainedSmimeRecovery === true || pendingAckSourceIds.has(inboundId)) return []
    return [{
      company_id: row.company_id ?? null,
      direction: "inbound",
      message_standard: "edifact",
      message_family: row.message_family ?? "OTHER",
      message_code: diagnosticMessageCode(row.message_family, row.message_code),
      environment,
      status: "received",
      transport_type: "email",
      sender_ediel_id: row.sender_ediel_id ?? null,
      sender_sub_address: row.sender_sub_address ?? null,
      receiver_ediel_id: row.receiver_ediel_id ?? null,
      receiver_sub_address: row.receiver_sub_address ?? null,
      interchange_reference: row.interchange_reference ?? null,
      transaction_reference: row.transaction_reference ?? null,
      application_reference: row.application_reference ?? null,
      external_reference:
        typeof row.parsed_payload === "object" && row.parsed_payload
          ? ((row.parsed_payload as Record<string, unknown>).bgmReference ??
            null)
          : null,
      raw_payload: row.raw_payload ?? null,
      parsed_payload: row.parsed_payload ?? {},
      validation_report: {
        status: "diagnostic_message_created_from_inbound_parse_result",
        reason:
          "Inbound mail was parsed but no ediel_messages row existed after tenant routing/manual review.",
        parseResultId: row.id,
      },
      tenant_resolution_status: row.company_id
        ? "tenant_resolved"
        : "tenant_unresolved",
      business_match_status: row.company_id
        ? "not_checked"
        : "business_blocked",
      processing_status: row.company_id ? "received" : "tenant_unresolved",
      inbound_email_message_id: row.inbound_email_message_id,
      message_received_at: receipts.get(inboundId),
      parsed_at: nowIso(),
      failure_reason: row.company_id
        ? null
        : "Tenant kunde inte lösas säkert; teknisk systemtest-rad skapades utan affärsuppdatering.",
    }]
  })

  const parseInboundIds = new Set(
    parsedSources
      .map((row) => row.inbound_email_message_id)
      .filter((value): value is string => typeof value === "string" && value.length > 0),
  );
  const missingPayloadIds = missingIds.filter((id) => !parseInboundIds.has(id));
  const fallbackInserts: Array<Record<string, unknown>> = [];

  if (missingPayloadIds.length > 0) {
    const { data: inboundRows, error: inboundError } = await supabaseService
      .from("inbound_email_messages")
      .select(`id,company_id,environment,ediel_mailboxes(environment),internet_message_id,from_address,to_address,subject,received_at,processing_status,match_status,error_message,raw_email,raw_edifact_payload,body_text,message_family,message_code,created_at,${MIME_CUSTODY_FIELDS}`)
      .in("id", missingPayloadIds);
    if (inboundError) throw inboundError;

    const { data: attachmentRows, error: attachmentError } = await supabaseService
      .from("inbound_email_attachments")
      .select("inbound_email_message_id,filename,mime_type,is_edifact_candidate,metadata")
      .in("inbound_email_message_id", missingPayloadIds);
    if (attachmentError) throw attachmentError;

    const attachmentsByEmail = new Map<string, Array<Record<string, unknown>>>();
    for (const attachment of (attachmentRows ?? []) as Array<Record<string, unknown>>) {
      const inboundId = typeof attachment.inbound_email_message_id === "string" ? attachment.inbound_email_message_id : null;
      if (!inboundId) continue;
      const list = attachmentsByEmail.get(inboundId) ?? [];
      list.push(attachment);
      attachmentsByEmail.set(inboundId, list);
    }

    for (const row of (inboundRows ?? []) as Array<Record<string, unknown>>) {
      if (holdInboundDiagnostic(row)) continue;
      const inboundId = typeof row.id === "string" ? row.id : null;
      const environment = readRetainedInboundEnvironment(row)
      if (!inboundId || !environment || environment !== environments.get(inboundId)) continue
      if (!missingPayloadIds.includes(inboundId) || row.received_at !== receipts.get(inboundId)) continue
      // Bara mejl som mottagningen har bedömt som oläsbara. Ett mejl som väntar på behandling kan vara läsbart.
      if (typeof row.match_status === 'string' && !concludedUnreadable(row.match_status)) continue
      const attachments = attachmentsByEmail.get(inboundId) ?? [];
      fallbackInserts.push(unreadableMailMessage({ mail: row, environment, attachments }));
    }
  }

  const inserts = [...parseInserts, ...fallbackInserts];
  if (inserts.length === 0) return existingIds;

  const insertedRows: Array<Record<string, unknown>> = [];
  const selectColumns = "id,inbound_email_message_id,company_id,environment,message_family,message_code,failure_reason,validation_report";
  const { data: inserted, error: insertError } = await supabaseService
    .from("ediel_messages")
    .insert(inserts, { defaultToNull: false })
    .select(selectColumns);

  if (insertError) {
    console.warn(
      "[inbound-mail] Bulk-diagnostik för inbound ediel_messages kunde inte köras; försöker rad-för-rad så IMAP-synk inte stoppas.",
      insertError,
    );

    for (const insertRow of inserts) {
      const { data: singleInserted, error: singleInsertError } = await supabaseService
        .from("ediel_messages")
        .insert(insertRow)
        .select(selectColumns)
        .maybeSingle();

      if (singleInsertError) {
        if (isPostgresUniqueViolation(singleInsertError)) {
          if (isUnsafeBatch7aTransactionConflict(singleInsertError)) {
            console.warn(
              "[inbound-mail] Diagnostikrad hoppades över eftersom gammalt Batch 7A transaction-unique-index blockerar legitim inbound. Kör migration 20260604113000_fix_ediel_inbound_transaction_dedupe.sql.",
              singleInsertError,
            );
            continue;
          }

          console.warn(
            "[inbound-mail] Diagnostikrad fanns redan eller blockerades av annan unique constraint; fortsätter utan att stoppa IMAP-synk.",
            singleInsertError,
          );
          continue;
        }

        console.warn(
          "[inbound-mail] Diagnostikrad kunde inte sparas; hoppar över raden och fortsätter IMAP-synk.",
          singleInsertError,
        );
        onFailure(`${String(insertRow.inbound_email_message_id)}: inbound_diagnostic_not_saved`);
        continue;
      }

      if (singleInserted) insertedRows.push(singleInserted as Record<string, unknown>);
    }
  } else {
    insertedRows.push(...((inserted ?? []) as Array<Record<string, unknown>>));
  }
  const fallbackInboundIdSet = new Set(
    fallbackInserts
      .map((row) => row.inbound_email_message_id)
      .filter((value): value is string => typeof value === "string" && value.length > 0),
  );
  const unreadableRows = insertedRows.filter((row) =>
    typeof row.inbound_email_message_id === "string" && fallbackInboundIdSet.has(row.inbound_email_message_id));
  for (const row of unreadableRows) await ensureCase(row);

  return [
    ...existingIds,
    ...insertedRows
      .filter((row) => !unreadableRows.includes(row))
      .map((row) => row.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0),
  ];
}

export async function logInboundPollRun(
  result: InboundEngineRunResult,
  requestedEnvironment: string | null,
  markSeen: boolean,
  qualificationReviews: import("./runDurableE66").QualificationReviewCounts = {},
): Promise<void> {
  const hasQualificationReviews = Object.keys(qualificationReviews).length > 0;
  const { error } = await supabaseService.from("ediel_inbound_poll_runs").insert({
    worker_id: result.workerId,
    environment: normalizeEnvironment(requestedEnvironment) ?? null,
    started_at: result.startedAt,
    finished_at: result.finishedAt,
    status:
      hasQualificationReviews ||
      result.failedJobs > 0 ||
      result.debug.errorsByMailbox.length > 0 ||
      result.results.some(item => item.outcome === "partial" || item.outcome === "failed") ||
      result.debug.answerQueueWarning ||
      result.debug.autoProcessErrors.length > 0
        ? "warning"
        : "success",
    configured_mailboxes: result.configuredMailboxes,
    due_mailboxes: result.dueMailboxes,
    skipped_locked: result.skippedLockedMailboxes,
    skipped_not_due: result.skippedNotDueMailboxes,
    fetched_messages: result.fetchedMessages,
    stored_emails: result.storedEmails,
    deduped_emails: result.dedupedEmails,
    processed_jobs: result.processedJobs,
    failed_jobs: result.failedJobs,
    errors_by_mailbox: result.debug.errorsByMailbox,
    metadata: {
      ...(hasQualificationReviews ? {
        e66QualificationReviews: qualificationReviews,
        e66QualificationReviewCount: Object.values(qualificationReviews).reduce((sum, n) => sum + n, 0),
      } : {}),
      inboundEmailMessageIds: result.inboundEmailMessageIds,
      edielMessageIds: result.edielMessageIds,
      overdueTasks: result.overdueTasks,
      configurationError: result.debug.configurationError,
      ...(result.debug.mailboxStatus ? { mailboxStatus: result.debug.mailboxStatus } : {}),
      autoProcessedEdielMessages: result.debug.autoProcessedEdielMessages,
      ...(result.debug.answerQueueWarning ? { answerQueueWarning: result.debug.answerQueueWarning } : {}),
      autoProcessErrors: result.debug.autoProcessErrors,
      customerOperationJobs: result.debug.customerOperationJobs,
      ...(result.debug.e66RequestRetryStatus ? {
        e66RequestRetryStatus: result.debug.e66RequestRetryStatus,
        deferredE66Requests: result.debug.deferredE66Requests,
      } : {}),
      pollOptions: {
        includeSeenRecent: result.results.some((item) =>
          Boolean(item.searchedSeenRecentSince),
        ),
        markSeen,
      },
      results: result.results.map((item) => ({
        mailboxId: item.mailboxId,
        outcome: item.outcome,
        mailboxName: item.mailboxName,
        environment: item.environment,
        folder: item.folder,
        fetched: item.fetched,
        unseenFetched: item.unseenFetched,
        seenRecentFetched: item.seenRecentFetched,
        searchedSeenRecentSince: item.searchedSeenRecentSince,
        stored: item.stored,
        deduped: item.deduped,
        processed: item.processed,
        errors: item.errors,
      })),
    },
  });
  if (error) throw new Error("inbound_poll_history_write_failed");
}

export async function mapWithConcurrency<T, R>(items: T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const limit = Math.max(1, Math.min(6, Math.floor(concurrency) || 1, items.length || 1))
  const output = new Array<R>(items.length)
  let cursor = 0
  await Promise.all(Array.from({ length: limit }, async () => {
    while (true) {
      const index = cursor++
      if (index >= items.length) return
      output[index] = await worker(items[index] as T)
    }
  }))
  return output
}
