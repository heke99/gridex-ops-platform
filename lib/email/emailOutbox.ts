import { isSharedOutboundPause } from '@/lib/platform/sharedOutboundPause';
import { requireSignatureEvidence } from '@/lib/customer-contracts/signatureEvidence';
import { tenantInsert, tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery';
import { randomUUID } from "node:crypto";
import { supabaseService } from "@/lib/supabase/service";
import {
  type CommunicationLog,
  markCommunicationFailed,
  markCommunicationSent,
} from "./communicationLogs";
import { EmailProviderRefusedError } from "./providers/refusal";
import { EmailProviderBeforeRequestError, getEmailProvider } from "./providers";
import type { EmailAttachment } from "./providers/types";
import { emitCommunicationSentDomainEvents } from "./emailDomainEvents";
import { renderAnswerAlarm, type AnswerAlarm } from '@/lib/ediel/operations/answerAlarmText';
import { getBaseAppUrl } from "@/lib/auth/urls";
import { getEffectiveSender } from "./companyEmailSettings";
import { getTenantOperationDecision } from "@/lib/tenant/operationPolicy";
import { CUSTOMER_PROCESSING_RESTRICTED, isCustomerProcessingRestricted } from "@/lib/gdpr/restriction";

type TenantEmailOutboxRow = {
  id: string;
  company_id: string;
  customer_id?: string | null;
  customer_case_id?: string | null;
  communication_log_id?: string | null;
  email_type: string;
  to_email: string;
  from_email: string | null;
  reply_to_email: string | null;
  subject: string;
  html_body: string;
  text_body: string | null;
  status: "queued" | "processing" | "delivery_uncertain" | "sent" | "failed" | "cancelled" | "blocked_tenant_state";
  attempts: number | null;
  max_attempts: number | null;
  next_attempt_at: string | null;
  provider_message_id: string | null;
  sent_at?: string | null;
  provider_idempotency_key?: string | null;
  delivery_uncertain_at?: string | null;
  failure_reason: string | null;
  last_error?: string | null;
  branding_snapshot: Record<string, unknown> | null;
  attachments?: EmailAttachment[] | null;
  request_id?: string | null;
  trace_id?: string | null;
  redirect_url?: string | null;
  locked_at?: string | null;
  locked_by?: string | null;
  lock_token?: string | null;
  updated_at?: string;
  blocked_reason?: string | null;
  blocked_at?: string | null;
  company_status_snapshot?: string | null;
};

type DeliveryAttempt = Pick<TenantEmailOutboxRow,
  'id' | 'company_id' | 'customer_id' | 'email_type' | 'communication_log_id' | 'branding_snapshot' | 'to_email' |
  'failure_reason' | 'last_error' | 'status' | 'updated_at' | 'delivery_uncertain_at' | 'attempts' | 'next_attempt_at' | 'lock_token'>

type EnqueueTenantEmailInput = {
  companyId: string;
  to: string;
  from: string;
  subject: string;
  html: string;
  text?: string | null;
  emailType: string;
  replyTo?: string | null;
  customerId?: string | null;
  customerCaseId?: string | null;
  communicationLogId?: string | null;
  brandingSnapshot?: Record<string, unknown> | null;
  requestId?: string | null;
  traceId?: string | null;
  redirectUrl?: string | null;
  maxAttempts?: number;
  delayMinutes?: number;
  attachments?: EmailAttachment[];
};

type ProcessTenantEmailOutboxInput = {
  companyId?: string | null;
  /** Only this kind of e-mail. The ordinary cron drains every kind. */
  emailType?: string;
  limit?: number;
};

type ContractSignatureEmailScope = {
  companyId: string;
  customerId: string;
  contractId: string;
  signatureRequestId: string;
  communicationLogId: string;
};

class CancelledSignatureEmail extends Error {}
class UncertainSignatureEmail extends Error {}
class AmbiguousEmailDelivery extends Error {}
class CustomerResendStopped extends Error {}
class AlarmDeliveryStopped extends Error {}
class UncertainWithdrawalEmail extends Error {}
class BlockedWithdrawalEmail extends Error {
  constructor(message: string, public readonly verificationUnavailable = false) {
    super(message);
  }
}

const SIGNATURE_EMAIL_TYPE = 'contract.signature_requested';
const WITHDRAWAL_EMAIL_TYPE = 'withdrawal_received';
const OPS_ALARM_EMAIL_TYPE = 'ops.alarm';
const REVIEW_REQUIRED = 'email_delivery_uncertain_requires_reconciliation';
const REVIEWED = 'email_delivery_uncertain_requeued';
const REVIEW_MESSAGE = 'Granska mottagare, övriga köposter och leveransbesked för samma utskick innan omtag. Ingen ny leverans gjordes.';

async function requireCurrentWithdrawalEmail(row: TenantEmailOutboxRow) {
  const { data, error } = await supabaseService.rpc('gridex_reserve_withdrawal_email_provider_entry_v1', {
    p_company_id: row.company_id,
    p_outbox_id: row.id,
    p_lock_token: row.lock_token ?? null,
  });
  if (error) throw new BlockedWithdrawalEmail('Mottagaruppgifterna kunde inte verifieras.', true);
  if (data === 'current') return;
  if (data === 'suppressed_retention') {
    throw new BlockedWithdrawalEmail('Ångerbekräftelsen stoppades efter gallring av kunduppgifterna.');
  }
  if (data === 'accepted_projection_pending') {
    throw new BlockedWithdrawalEmail('Leverantören har redan tagit emot bekräftelsen. Lokal avstämning återstår.');
  }
  if (data === 'not_current' || data === 'provider_entry_already_reserved') {
    throw new BlockedWithdrawalEmail('Utskicket har inget aktuellt leveranslås.');
  }
  throw new BlockedWithdrawalEmail('Mottagaruppgifterna kunde inte verifieras.', true);
}

async function releaseWithdrawalVerificationClaim(row: TenantEmailOutboxRow) {
  if (!row.lock_token) return false;
  const now = new Date();
  const { data, error } = await supabaseService.from('tenant_email_outbox').update({
    status: 'queued',
    next_attempt_at: new Date(now.getTime() + 60_000).toISOString(),
    locked_at: null,
    locked_by: null,
    lock_token: null,
    updated_at: now.toISOString(),
  }).eq('id', row.id).eq('company_id', row.company_id)
    .eq('email_type', WITHDRAWAL_EMAIL_TYPE).eq('status', 'processing')
    .eq('lock_token', row.lock_token).select('id').maybeSingle();
  if (error) return false;
  return Boolean(data);
}

async function signatureEmailLog(row: TenantEmailOutboxRow) {
  if (!row.communication_log_id || !row.customer_id) return null;
  const { data, error } = await tenantSelect(row.company_id, 'communication_logs', 'id,company_id,customer_id,contract_id,metadata,recipient_email,template_version,template_key,subject')
    .eq('id', row.communication_log_id).eq('company_id', row.company_id)
    .eq('customer_id', row.customer_id).eq('event_key', SIGNATURE_EMAIL_TYPE).maybeSingle();
  if (error) throw error;
  return data as { id: string; company_id: string; customer_id: string; contract_id: string | null; metadata: Record<string, unknown> | null; recipient_email: string; template_version: string; template_key: string; subject: string } | null;
}

function usesCurrentSigningAddress(html: string | null) {
  const links = String(html ?? '').match(/https?:\/\/[^/"'\s<>]+(?=\/sign\/contract\/)/g) ?? [];
  if (!links.length) return true;
  const current = new URL(getBaseAppUrl('signing')).origin;
  return links.every(link => new URL(link).origin === current);
}

// PROD-179: avsändaren kan ha stängts av eller bytts sedan mejlet köades. Saknas en godkänd
// avsändare kastas felet och mejlet väntar som vid andra tillfälliga fel.
async function applyCurrentSender(row: TenantEmailOutboxRow) {
  const sender = await getEffectiveSender(row.company_id, { legalOrCritical: true, requireSendReady: true });
  const replyTo = sender.replyTo ?? null;
  if (row.from_email === sender.from && (row.reply_to_email ?? null) === replyTo) return;
  const { data, error } = await tenantUpdate(row.company_id, 'tenant_email_outbox', {
    from_email: sender.from, reply_to_email: replyTo, updated_at: new Date().toISOString(),
  }).eq('id', row.id).eq('status', 'processing').eq('lock_token', row.lock_token ?? '').select('id').maybeSingle();
  if (error) throw error;
  if (!data) throw new CancelledSignatureEmail('Signeringsmejlet är inte längre låst för leverans.');
  row.from_email = sender.from;
  row.reply_to_email = replyTo;
}

async function requireCurrentSignatureEmail(row: TenantEmailOutboxRow) {
  const log = await signatureEmailLog(row);
  const requestId = typeof log?.metadata?.signature_request_id === 'string'
    ? log.metadata.signature_request_id : null;
  let current = false;
  if (requestId && log?.contract_id) {
    const { data: request, error } = await tenantSelect(row.company_id, 'customer_contract_signature_requests', 'id,metadata,token_hash').eq('id', requestId).eq('company_id', row.company_id)
      .eq('customer_id', row.customer_id!).eq('customer_contract_id', log.contract_id)
      .eq('recipient_email', row.to_email).is('revoked_at', null).is('used_at', null)
      .gt('expires_at', new Date().toISOString()).maybeSingle();
    if (error) throw error;
    if (request) {
      const contract = await tenantSelect(row.company_id, 'customer_contracts', 'id')
        .eq('id', log.contract_id).eq('company_id', row.company_id).eq('customer_id', row.customer_id!)
        .eq('status', 'pending_signature').is('signed_at', null).maybeSingle();
      if (contract.error) throw contract.error;
      current = Boolean(contract.data);
      // En länk till en gammal adress skickas aldrig, så den behöver ingen prövning. Den avbryts nedan med en uppgift.
      if (current && usesCurrentSigningAddress(row.html_body)) {
        await requireSignatureEvidence(row, log, request as { id: string; token_hash: string; metadata: unknown });
      }
    }
  }
  // PROD-179: en länk till en adress som inte längre används får inte skickas.
  const outdatedAddress = current && !usesCurrentSigningAddress(row.html_body);
  if (current && !outdatedAddress) return applyCurrentSender(row);
  if (outdatedAddress) {
    // Begäran gäller fortfarande, så någon måste skicka en ny länk. Kan uppgiften inte sparas väntar mejlet.
    const { data: contract, error } = await tenantSelect(row.company_id, 'customer_contracts', 'contract_number,contract_name')
      .eq('id', log!.contract_id!).eq('customer_id', row.customer_id!).maybeSingle();
    if (error) throw error;
    const name = contract as unknown as { contract_number?: string | null; contract_name?: string | null } | null;
    const { createCustomerDataTask } = await import('@/lib/customers/dataTasks');
    await createCustomerDataTask({
      companyId: row.company_id, customerId: row.customer_id!, taskType: 'contact_customer', priority: 'high',
      matchDescription: true, requirePersisted: true,
      description: `Signeringsmejlet för avtal ${name?.contract_number ?? name?.contract_name ?? 'utan nummer'} skickades inte. Länken går till en adress som inte längre används. Skicka en ny signeringslänk till kunden.`,
    });
  }
  const now = new Date().toISOString();
  const cancelled = await tenantUpdate(row.company_id, 'tenant_email_outbox', {
    status: 'cancelled', failure_reason: outdatedAddress ? 'signature_link_address_outdated' : 'signature_request_no_longer_current',
    last_error: null, next_attempt_at: null, locked_at: null, locked_by: null, lock_token: null, updated_at: now,
  }).eq('id', row.id).eq('company_id', row.company_id).eq('status', 'processing')
    .eq('lock_token', row.lock_token ?? '').select('id').maybeSingle();
  if (cancelled.error) throw cancelled.error;
  if (cancelled.data && row.communication_log_id) {
    const update = await tenantUpdate(row.company_id, 'communication_logs', { status: 'cancelled' })
      .eq('id', row.communication_log_id).eq('company_id', row.company_id)
      .eq('customer_id', row.customer_id!).eq('status', 'queued');
    if (update.error) throw update.error;
  }
  // A lost cancellation CAS also cannot authorize a provider call.
  throw new CancelledSignatureEmail(outdatedAddress
    ? 'Signeringslänken går till en adress som inte längre används. Skicka en ny länk.'
    : 'Signeringslänken har ersatts, använts eller löpt ut.');
}

function clean(value: string | null | undefined) {
  const trimmed = String(value ?? "").trim();
  return trimmed.length > 0 ? trimmed : null;
}

function safeAttachments(value: unknown): EmailAttachment[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const row = item as Record<string, unknown>;
    const filename = clean(typeof row.filename === "string" ? row.filename : null);
    const content = clean(typeof row.content === "string" ? row.content : null);
    const contentType = clean(typeof row.contentType === "string" ? row.contentType : typeof row.content_type === "string" ? row.content_type : null);
    if (!filename || !content) return [];
    return [{ filename, content, contentType }];
  });
}

function safeError(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  return "Utskicket kunde inte skickas. Kontrollera e-postinställningarna och försök igen.";
}

const SENSITIVE_AUTH_EMAIL_TYPES = new Set([
  "password_reset",
  "company_invite",
]);

function isSensitiveAuthEmailType(emailType: string | null | undefined) {
  return SENSITIVE_AUTH_EMAIL_TYPES.has(String(emailType ?? "").toLowerCase());
}

function maskedAuthEmailHtml(
  row: Pick<TenantEmailOutboxRow, "email_type" | "subject">,
) {
  const label =
    row.email_type === "password_reset" ? "lösenordsåterställning" : "inbjudan";
  return `<p>Innehållet för denna ${label} är maskat efter utskick/fel för att inte lagra återställningslänkar, tokens eller temporära lösenord i klartext.</p>`;
}

function maskedAuthEmailText(
  row: Pick<TenantEmailOutboxRow, "email_type" | "subject">,
) {
  const label =
    row.email_type === "password_reset" ? "lösenordsåterställning" : "inbjudan";
  return `Innehållet för denna ${label} är maskat efter utskick/fel för att inte lagra återställningslänkar, tokens eller temporära lösenord i klartext.`;
}

function sensitiveStorageMask(row: TenantEmailOutboxRow, now: string) {
  if (!isSensitiveAuthEmailType(row.email_type)) return {};
  const snapshot =
    row.branding_snapshot &&
    typeof row.branding_snapshot === "object" &&
    !Array.isArray(row.branding_snapshot)
      ? row.branding_snapshot
      : {};
  return {
    html_body: maskedAuthEmailHtml(row),
    text_body: maskedAuthEmailText(row),
    redirect_url: null,
    branding_snapshot: {
      ...snapshot,
      sensitive_content_masked: true,
      sensitive_content_masked_at: now,
      sensitive_content_masked_reason: "auth_email_secret_storage_hardening",
    },
  };
}

function retryDelayMinutes(attempts: number) {
  return Math.min(60, Math.max(5, attempts * attempts * 5));
}

function parseLimit(value: number | null | undefined) {
  if (!Number.isFinite(value) || !value || value < 1) return 25;
  return Math.min(Math.floor(value), 100);
}

export function prepareTenantEmail(input: EnqueueTenantEmailInput) {
  const now = new Date().toISOString();
  const from = clean(input.from);
  const to = clean(input.to)?.toLowerCase();
  const subject = clean(input.subject);
  const html = clean(input.html);

  if (!from) throw new Error("Avsändare saknas för e-postutskicket.");
  if (!to) throw new Error("Mottagare saknas för e-postutskicket.");
  if (!subject) throw new Error("Ämnesrad saknas för e-postutskicket.");
  if (!html) throw new Error("Mallinnehåll saknas för e-postutskicket.");

  const attachments = safeAttachments(input.attachments ?? []);
  const attachmentBytes = attachments.reduce((total, attachment) => total + Buffer.byteLength(attachment.content, "base64"), 0);
  if (attachmentBytes > 10 * 1024 * 1024) throw new Error("Bilagorna är större än 10 MB och kan inte köas.");
  const delayMinutes = Math.max(0, Math.min(7 * 24 * 60, Math.floor(input.delayMinutes ?? 0)));
  const nextAttemptAt = new Date(Date.now() + delayMinutes * 60_000).toISOString();
  const outboxId = randomUUID();
  const providerIdempotencyKey = `tenant-email:${input.companyId}:${outboxId}`;
  return {
    id: outboxId,
    company_id: input.companyId,
    customer_id: input.customerId ?? null,
    customer_case_id: input.customerCaseId ?? null,
    communication_log_id: input.communicationLogId ?? null,
    email_type: input.emailType,
    to_email: to,
    from_email: from,
    reply_to_email: clean(input.replyTo),
    subject,
    html_body: html,
    text_body: clean(input.text),
    status: "queued",
    attempts: 0,
    max_attempts: isSensitiveAuthEmailType(input.emailType)
      ? 1
      : (input.maxAttempts ?? 5),
    next_attempt_at: nextAttemptAt,
    dead_letter_at: null,
    last_error: null,
    failure_reason: null,
    branding_snapshot: input.brandingSnapshot ?? {},
    attachments,
    redirect_url: clean(input.redirectUrl),
    request_id: input.requestId ?? null,
    trace_id: input.traceId ?? null,
    provider_idempotency_key: providerIdempotencyKey,
    created_at: now,
    updated_at: now,
  };
}

export async function enqueueTenantEmail(
  input: EnqueueTenantEmailInput,
): Promise<TenantEmailOutboxRow> {
  const mail = prepareTenantEmail(input);
  const { data, error } = await tenantInsert(input.companyId, "tenant_email_outbox", mail).select("*").single();
  if (error) {
    // The INSERT may have committed even when its reply was lost. Never
    // replace that row with another provider idempotency key.
    if (input.communicationLogId) {
      const saved = await tenantSelect(input.companyId, "tenant_email_outbox", "*").eq("id", mail.id)
        .eq("communication_log_id", input.communicationLogId)
        .eq("provider_idempotency_key", mail.provider_idempotency_key).maybeSingle();
      if (!saved.error && saved.data) return saved.data as TenantEmailOutboxRow;
    }
    throw error;
  }
  return data as TenantEmailOutboxRow;
}

async function moveStaleProcessingToUncertain(input: ProcessTenantEmailOutboxInput) {
  const staleBefore = new Date(Date.now() - 15 * 60_000).toISOString();
  let query = supabaseService
    .from("tenant_email_outbox")
    .update({
      status: "delivery_uncertain",
      last_error: "Utskicket avbröts efter att det hade tagits av en worker. Leveransen är osäker och måste granskas innan omsändning.",
      failure_reason: "delivery_uncertain_after_stale_processing_lock",
      locked_at: null,
      locked_by: null,
      lock_token: null,
      delivery_uncertain_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("status", "processing")
    .lt("locked_at", staleBefore)
  if (input.companyId) query = query.eq("company_id", input.companyId)
  if (input.emailType) query = query.eq("email_type", input.emailType)
  const { error } = await query
  if (error && !["42P01", "42703", "PGRST205"].includes(error.code ?? "")) throw error
}

// OPS-087: brev och bilagor hämtas med låset i claimRow, inte redan i urvalet.
const QUEUE_FIELDS = "id,company_id,customer_id,customer_case_id,communication_log_id,email_type,to_email,branding_snapshot,status,failure_reason,last_error,attempts,max_attempts,next_attempt_at,delivery_uncertain_at,lock_token,created_at,updated_at";

async function loadDueRows(input: ProcessTenantEmailOutboxInput, skipAlarmRetries = false) {
  const now = new Date().toISOString();
  let query = supabaseService
    .from("tenant_email_outbox")
    .select(QUEUE_FIELDS)
    .eq("status", "queued")
    .is("dead_letter_at", null)
    .or(`next_attempt_at.is.null,next_attempt_at.lte.${now}`)
    .order("created_at", { ascending: true })
    .limit(parseLimit(input.limit));

  if (input.companyId) query = query.eq("company_id", input.companyId);
  if (input.emailType) query = query.eq("email_type", input.emailType);
  if (skipAlarmRetries) query = input.emailType
    ? query.eq("attempts", 0)
    : query.neq("email_type", OPS_ALARM_EMAIL_TYPE);

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as unknown as TenantEmailOutboxRow[];
}

// The tenant check can outlive an entire attempt. The row can already be
// queued (or failed) again, with another retry time, before the check returns.
function updateBeforeDelivery(row: DeliveryAttempt, changes: Record<string, unknown>) {
  let query = tenantUpdate(row.company_id, "tenant_email_outbox", changes)
    .eq("id", row.id)
    .eq("email_type", row.email_type).eq("status", row.status);
  if (row.status === "processing") {
    if (!row.lock_token) throw new Error("Leveransförsöket saknar lås.");
    return query.eq("lock_token", row.lock_token);
  }
  query = query.is("lock_token", null).is("locked_at", null);
  if (row.updated_at) query = query.eq("updated_at", row.updated_at);
  query = row.attempts === null ? query.is("attempts", null) : query.eq("attempts", row.attempts);
  return row.next_attempt_at === null
    ? query.is("next_attempt_at", null)
    : query.eq("next_attempt_at", row.next_attempt_at);
}

class MailWaitingForResume extends Error {}
class MailProviderNotReady extends MailWaitingForResume {}

// Only before transport. A stale worker may never unlock another worker's claim.
async function releasePausedMail(row: TenantEmailOutboxRow, reason: 'pause' | 'provider' = 'pause'): Promise<never> {
  const unavailable = 'E-posttjänsten är inte tillgänglig. Mejlet ligger kvar i kön.'
  if (row.status === 'processing' && row.lock_token) {
    try {
      let query = updateBeforeDelivery(row, {
        ...(reason === 'provider' ? { next_attempt_at: new Date(Date.now() + 5 * 60_000).toISOString(), last_error: unavailable } : {}),
        status: 'queued', locked_at: null, locked_by: null, lock_token: null, updated_at: new Date().toISOString(),
      })
      // An alarm can already be in transport with the same token.
      if (row.email_type === OPS_ALARM_EMAIL_TYPE) query = query.eq('locked_by', 'ops-alarm-claim')
      const release = await query.select('id').maybeSingle()
      if (release.error || !release.data) throw new Error('claim_changed')
    } catch {
      throw new MailWaitingForResume('Det gick inte att bekräfta att mejlet ligger kvar i kön.')
    }
  }
  if (reason === 'provider') throw new MailProviderNotReady(unavailable)
  throw new MailWaitingForResume('Mejlet väntar tills det gemensamma stoppet hävs.')
}

async function markOutboxBlockedByTenantState(
  row: TenantEmailOutboxRow,
  reason: string,
  companyStatus: string | null
) {
  const now = new Date().toISOString();
  let query = updateBeforeDelivery(row, {
    status: "blocked_tenant_state",
    blocked_reason: reason,
    blocked_at: now,
    company_status_snapshot: companyStatus,
    locked_at: null,
    locked_by: null,
    lock_token: null,
    updated_at: now,
  });
  if (row.email_type === OPS_ALARM_EMAIL_TYPE) {
    if (row.status === "processing") {
      query = query.eq("locked_by", "ops-alarm-claim");
    } else {
      query = query.eq("attempts", 0)
        .is("provider_message_id", null).is("failed_at", null).is("delivery_uncertain_at", null).is("sent_at", null);
    }
  }
  const { error } = await query;
  if (error) throw error;
}

async function checkAlarmClaim(
  row: TenantEmailOutboxRow,
  expectedStatus: 'queued' | 'failed' | 'blocked_tenant_state' | 'processing',
  lockToken: string,
): Promise<TenantEmailOutboxRow | null> {
  const { data, error } = await supabaseService.rpc('gridex_claim_ops_alarm_mail_v1', {
    p_company_id: row.company_id, p_outbox_id: row.id,
    p_expected_status: expectedStatus, p_lock_token: lockToken,
  });
  if (error) throw error;
  const current = data as (TenantEmailOutboxRow & { answer_alarm?: AnswerAlarm }) | null;
  if (expectedStatus === 'processing' && current?.answer_alarm) {
    // Använd samma låsta prövning för både mottagare, svarstid och aktuell länk.
    const mail = renderAnswerAlarm(current.answer_alarm);
    return { ...current, subject: mail.subject, html_body: mail.html, text_body: mail.text };
  }
  return current;
}

function usesCompanyEmailLog(row: DeliveryAttempt) {
  // These other delivery paths have their own reservations and recipient checks.
  return row.communication_log_id && row.email_type !== SIGNATURE_EMAIL_TYPE &&
    row.email_type !== WITHDRAWAL_EMAIL_TYPE && row.email_type !== OPS_ALARM_EMAIL_TYPE &&
    row.branding_snapshot?.customer_card_resend !== true;
}

async function deliveryEligibility(row: DeliveryAttempt): Promise<'current' | 'review' | 'conflict'> {
  const { data, error } = await tenantSelect(row.company_id, 'communication_logs',
    'customer_id,recipient_email,metadata,status,provider_message_id,sent_at,delivered_at,bounced_at,complained_at')
    .eq('id', row.communication_log_id).maybeSingle();
  if (error) throw error;
  const log = data as CommunicationLog | null;
  if (!log || (log.customer_id ?? null) !== (row.customer_id ?? null) ||
      clean(log.recipient_email)?.toLowerCase() !== clean(row.to_email)?.toLowerCase()) return 'conflict';
  const revision = log.metadata?.company_email_revision;
  if (revision != null) return revision === row.id ? 'current' : 'conflict';

  // Older log rows were reused without an outbox revision. A matching
  // address alone does not establish that this is the remaining attempt.
  if (log.provider_message_id || log.sent_at || log.delivered_at || log.bounced_at || log.complained_at ||
      ['sent', 'delivered', 'bounced', 'complained', 'cancelled'].includes(log.status)) return 'conflict';
  const siblings = await tenantSelect(row.company_id, 'tenant_email_outbox',
    'status,failure_reason,provider_message_id,sent_at', { count: 'exact' })
    .eq('communication_log_id', row.communication_log_id).neq('id', row.id);
  if (siblings.error) throw siblings.error;
  const others = (siblings.data ?? []) as TenantEmailOutboxRow[];
  if (siblings.count != null && others.length !== siblings.count) return 'conflict';
  // A receipt on an older row is evidence even if its status was overwritten.
  if (others.some(other => other.provider_message_id || other.sent_at)) return 'conflict';
  const active = others.filter(other => other.failure_reason === REVIEWED ||
    ['queued', 'processing', 'delivery_uncertain', 'sent'].includes(other.status));
  if (!active.length) return 'current';
  // Only an explicit operator choice may proceed past other copies held
  // by this check before transport. Never ignore an actual transport attempt.
  return active.every(other => other.status === 'delivery_uncertain' && other.failure_reason === REVIEW_REQUIRED)
    ? 'review' : 'conflict';
}

async function isCurrentDelivery(row: DeliveryAttempt) {
  const eligibility = await deliveryEligibility(row);
  return eligibility === 'current' || (eligibility === 'review' && row.failure_reason === REVIEWED);
}

async function postponeAfterFailedCheck(row: TenantEmailOutboxRow, reason: unknown) {
  try {
    await updateBeforeDelivery(row, {
      next_attempt_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      last_error: safeError(reason).slice(0, 500), updated_at: new Date().toISOString(),
    });
  } catch {
    // The row stays due; the original failure is what gets reported.
  }
}

async function claimRow(
  row: TenantEmailOutboxRow,
  expectedStatus: 'queued' | 'failed' | 'blocked_tenant_state' = 'queued',
) {
  if (row.status !== expectedStatus) return null;
  let decision: Awaited<ReturnType<typeof getTenantOperationDecision>>;
  try {
    decision = await getTenantOperationDecision(row.company_id, 'email.send');
  } catch (error) {
    // OPS-089: utan godkänd kontroll skickas inget för bolaget. Raden väntar utan att ett försök räknas.
    if (expectedStatus === 'queued' && row.email_type !== OPS_ALARM_EMAIL_TYPE) await postponeAfterFailedCheck(row, error);
    throw error;
  }
  if (!decision.allowed) {
    if (isSharedOutboundPause(decision.reason_code)) return null;
    await markOutboxBlockedByTenantState(row, decision.reason_code, decision.company_status);
    return null;
  }
  const now = new Date().toISOString();
  const lockToken = randomUUID();
  if (row.email_type === OPS_ALARM_EMAIL_TYPE) return checkAlarmClaim(row, expectedStatus, lockToken);
  const retry = expectedStatus !== 'queued' && row.communication_log_id;
  if (retry && !await isCurrentDelivery(row)) return null;
  const { data, error } = await updateBeforeDelivery(row, {
    status: "processing",
    locked_at: now,
    locked_by: "tenant-email-outbox",
    lock_token: lockToken,
    updated_at: now,
  }).select("*").maybeSingle();

  if (error) throw error;
  if (data && retry) {
    // The log could have been reused just before our claim committed.
    // While processing, the queue transaction cannot replace the log.
    let current = false;
    try {
      current = await isCurrentDelivery(row);
    } finally {
      if (!current) {
        const release = await tenantUpdate(row.company_id, 'tenant_email_outbox', {
          status: expectedStatus, locked_at: null, locked_by: null, lock_token: null, updated_at: new Date().toISOString(),
        }).eq('id', row.id).eq('status', 'processing').eq('lock_token', lockToken);
        if (release.error) throw release.error;
      }
    }
    if (!current) return null;
  }
  return data as TenantEmailOutboxRow | null;
}

type StoredReceipt = {
  id: string;
  company_id: string;
  communication_log_id: string;
  provider_message_id: string;
  sent_at: string;
};

const LOG_PENDING = 'Leverantören har tagit emot utskicket. Kommunikationsloggen kunde inte uppdateras.';

async function hasStoredReceipt(receipt: Omit<StoredReceipt, 'communication_log_id'> & { communication_log_id?: string | null }) {
  const query = tenantSelect(receipt.company_id, 'tenant_email_outbox', 'id')
    .eq('id', receipt.id).eq('status', 'sent')
    .eq('provider_message_id', receipt.provider_message_id).eq('sent_at', receipt.sent_at);
  if (receipt.communication_log_id) query.eq('communication_log_id', receipt.communication_log_id);
  else query.is('communication_log_id', null);
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return !!data;
}

export async function reconcileSentEmailLog(receipt: StoredReceipt) {
  if (await hasStoredReceipt(receipt)) await linkReceipt(receipt);
}

async function linkReceipt(receipt: StoredReceipt) {
  const { company_id: companyId, communication_log_id: logId, provider_message_id: messageId, sent_at: sentAt } = receipt;
  const sentLog = await markCommunicationSent(logId, messageId, companyId, sentAt, receipt.id).catch(async (error) => {
    // Retry only the local projection, and only while this exact receipt
    // is still current. The log write may itself have lost its response.
    if (!await hasStoredReceipt(receipt)) throw error;
    const saved = await tenantSelect(companyId, 'communication_logs', '*')
      .eq('id', logId).eq('status', 'sent')
      .eq('provider_message_id', messageId).eq('sent_at', sentAt).maybeSingle();
    if (saved.error) throw saved.error;
    if (saved.data) return saved.data as CommunicationLog;
    return markCommunicationSent(logId, messageId, companyId, sentAt, receipt.id);
  });
  if (sentLog) {
    try {
      await emitCommunicationSentDomainEvents(sentLog, { source: 'email_outbox' });
    } catch (error) {
      console.warn('[email-outbox] sent event failed', safeError(error));
    }
  } else {
    // A previous attempt can have saved the log but failed to apply an early
    // webhook. Resume only this receipt, without emitting another sent event.
    const linked = await tenantSelect(companyId, 'communication_logs', 'id')
      .eq('id', logId).eq('provider', 'resend')
      .eq('provider_message_id', messageId).maybeSingle();
    if (linked.error) throw linked.error;
    if (!linked.data) return;
    const pending = await supabaseService.from('communication_log_events').select('id')
      .eq('provider', 'resend').eq('provider_message_id', messageId).is('processed_at', null)
      .limit(1).maybeSingle();
    if (pending.error) throw pending.error;
    if (!pending.data) return;
  }
  try {
    const { replayPendingResendEventsForMessage } = await import("./resendWebhookEvents");
    await replayPendingResendEventsForMessage(messageId);
  } catch (error) {
    console.warn("[email-outbox] pending provider event replay failed", safeError(error));
  }
}

// Also reached by an explicit retry of an already sent row. Never call
// transport or re-open the row when only the local receipt link is missing.
async function finishSentLog(row: TenantEmailOutboxRow) {
  if (row.email_type === WITHDRAWAL_EMAIL_TYPE || !row.communication_log_id || !row.provider_message_id || !row.sent_at) return true;
  try {
    await linkReceipt({
      id: row.id, company_id: row.company_id, communication_log_id: row.communication_log_id,
      provider_message_id: row.provider_message_id, sent_at: row.sent_at,
    });
    return true;
  } catch (error) {
    console.warn("[email-outbox] communication log sent update failed", safeError(error));
    return LOG_PENDING;
  }
}

async function markOutboxSent(
  row: TenantEmailOutboxRow,
  providerMessageId: string | null,
) {
  if (row.email_type === WITHDRAWAL_EMAIL_TYPE) {
    const args = {
      p_company_id: row.company_id,
      p_outbox_id: row.id,
      p_lock_token: row.lock_token ?? null,
      p_provider_message_id: providerMessageId,
    };
    const receipt = await supabaseService.rpc('gridex_commit_withdrawal_email_acceptance_v1', args);
    if (!receipt.error && receipt.data === 'projected') return true;
    if (receipt.error) {
      // Reconcile only the same already obtained provider receipt. Do not call the provider twice.
      const readback = await supabaseService.rpc('gridex_commit_withdrawal_email_acceptance_v1', args);
      if (!readback.error && readback.data === 'projected') return true;
    }
    throw new Error('Leverantören har tagit emot bekräftelsen. Lokal avstämning återstår.');
  }

  if (!row.lock_token) return false;
  const now = new Date().toISOString();
  const { data, error } = await tenantUpdate(row.company_id, "tenant_email_outbox", {
      status: "sent",
      provider_message_id: providerMessageId,
      failure_reason: null,
      last_error: null,
      failed_at: null,
      dead_letter_at: null,
      sent_at: now,
      delivery_uncertain_at: null,
      locked_at: null,
      locked_by: null,
      lock_token: null,
      updated_at: now,
      ...sensitiveStorageMask(row, now),
    })
    .eq("id", row.id)
    .eq("status", "processing")
    .eq("lock_token", row.lock_token)
    .select("id")
    .maybeSingle();

  if (error) {
    if (!providerMessageId || !await hasStoredReceipt({
      id: row.id, company_id: row.company_id, communication_log_id: row.communication_log_id,
      provider_message_id: providerMessageId, sent_at: now,
    })) throw error;
  } else if (!data) return false;
  return finishSentLog({ ...row, status: 'sent', provider_message_id: providerMessageId, sent_at: now });
}

async function markOutboxDeliveryUncertain(
  row: TenantEmailOutboxRow,
  providerMessageId: string | null,
  errorMessage: string,
  reason = "delivery_uncertain_after_provider_send",
) {
  if (!row.lock_token) return;
  const now = new Date().toISOString();
  try {
    const { error } = await tenantUpdate(row.company_id, "tenant_email_outbox", {
      status: "delivery_uncertain",
      ...(providerMessageId ? { provider_message_id: providerMessageId } : {}),
      failure_reason: reason,
      last_error: errorMessage,
      delivery_uncertain_at: now,
      locked_at: null,
      locked_by: null,
      lock_token: null,
      updated_at: now,
    }).eq("id", row.id).eq("status", "processing").eq("lock_token", row.lock_token);
    if (error) throw error;
  } catch {
    // Transport may already be complete. Leave the claim for stale-lock
    // reconciliation instead of falling through to an automatic retry.
    console.warn("[email-outbox] delivery uncertainty could not be recorded");
  }
}

async function markWithdrawalProviderUncertain(row: TenantEmailOutboxRow, message: string) {
  if (!row.lock_token) return;
  const now = new Date().toISOString();
  const { error } = await supabaseService.from('tenant_email_outbox').update({
    status: 'delivery_uncertain',
    failure_reason: 'withdrawal_provider_outcome_uncertain',
    last_error: message,
    delivery_uncertain_at: now,
    next_attempt_at: null,
    locked_at: null,
    locked_by: null,
    lock_token: null,
    updated_at: now,
  }).eq('id', row.id).eq('company_id', row.company_id)
    .eq('email_type', WITHDRAWAL_EMAIL_TYPE).eq('status', 'processing').eq('lock_token', row.lock_token);
  if (error) throw error;
}

async function markOutboxFailed(
  row: TenantEmailOutboxRow,
  errorMessage: string,
) {
  if (!row.lock_token) return false;
  const attempts = Number(row.attempts ?? 0) + 1;
  const maxAttempts = Number(row.max_attempts ?? 5);
  const deadLetter = attempts >= maxAttempts;
  const now = new Date().toISOString();
  const nextAttempt = new Date(
    Date.now() + retryDelayMinutes(attempts) * 60_000,
  ).toISOString();

  const { data, error } = await tenantUpdate(row.company_id, "tenant_email_outbox", {
      status: deadLetter ? "failed" : "queued",
      attempts,
      // Retain which copy was approved through backoff. The transport
      // error still belongs in last_error.
      failure_reason: row.failure_reason === REVIEWED ? REVIEWED : errorMessage,
      last_error: errorMessage,
      failed_at: deadLetter ? now : null,
      delivery_uncertain_at: null,
      next_attempt_at: deadLetter ? null : nextAttempt,
      dead_letter_at: deadLetter ? now : null,
      locked_at: null,
      locked_by: null,
      lock_token: null,
      updated_at: now,
      ...(deadLetter ? sensitiveStorageMask(row, now) : {}),
    })
    .eq("id", row.id)
    .eq("status", "processing")
    .eq("lock_token", row.lock_token)
    .select("id")
    .maybeSingle();

  if (error) throw error;
  if (!data) return false;

  if (deadLetter && row.communication_log_id) {
    await markCommunicationFailed(row.communication_log_id, errorMessage, row.company_id, row.id).catch(
      (error) => {
        console.warn(
          "[email-outbox] communication log failed update failed",
          safeError(error),
        );
      },
    );
  }
  return true;
}

export async function sendTenantEmailOutboxRow(row: TenantEmailOutboxRow) {
  const decision = await getTenantOperationDecision(row.company_id, 'email.send');
  if (!decision.allowed) {
    if (isSharedOutboundPause(decision.reason_code)) return releasePausedMail(row);
    await markOutboxBlockedByTenantState(row, decision.reason_code, decision.company_status);
    throw new Error(`blocked_tenant_state:${decision.reason_code}`);
  }
  // GDPR art. 18: rows queued before a restriction are stopped here, before the
  // provider. A failed check throws and the row is retried, never sent unchecked.
  if (await isCustomerProcessingRestricted({ companyId: row.company_id, customerId: row.customer_id, operation: 'communications' })) {
    await markOutboxBlockedByTenantState(row, CUSTOMER_PROCESSING_RESTRICTED, null);
    throw new Error(`blocked_tenant_state:${CUSTOMER_PROCESSING_RESTRICTED}`);
  }
  if (!clean(row.from_email))
    throw new Error("Avsändare saknas för e-postutskicket.");
  if (!clean(row.to_email))
    throw new Error("Mottagare saknas för e-postutskicket.");
  if (!clean(row.subject))
    throw new Error("Ämnesrad saknas för e-postutskicket.");
  if (!clean(row.html_body))
    throw new Error("Mallinnehåll saknas för e-postutskicket.");

  if (row.email_type === SIGNATURE_EMAIL_TYPE) await requireCurrentSignatureEmail(row);
  const customerResend = row.branding_snapshot?.customer_card_resend === true;
  if (customerResend) {
    const { data, error } = await supabaseService.rpc('gridex_check_customer_email_resend_transport_v1', {
      p_company: row.company_id, p_outbox: row.id, p_lock_token: row.lock_token ?? null,
    });
    if (error) throw error;
    if (data !== 'current') throw new CustomerResendStopped('Omskicket är inte längre aktuellt.');
  }
  // Check under the actual claim, including when two workers reserved
  // different legacy copies of the same communication.
  if (usesCompanyEmailLog(row) && !await isCurrentDelivery(row)) {
    await markOutboxDeliveryUncertain(row, null, REVIEW_MESSAGE, REVIEW_REQUIRED);
    throw new AmbiguousEmailDelivery(REVIEW_MESSAGE);
  }
  if (row.failure_reason === REVIEWED) {
    // The operator's choice is not a transport lease. A stalled worker
    // must not use it after the lock expired or was taken over.
    const active = await tenantSelect(row.company_id, 'tenant_email_outbox', 'id')
      .eq('communication_log_id', row.communication_log_id).eq('id', row.id)
      .eq('status', 'processing').eq('lock_token', row.lock_token).eq('failure_reason', REVIEWED).maybeSingle();
    if (active.error) throw active.error;
    if (!active.data) throw new AmbiguousEmailDelivery(REVIEW_MESSAGE);
  }

  // The actual claimed copy must still be allowed after recipient and GDPR checks.
  // Alarms, authentication and statutory withdrawal receipts retain their own paths.
  let attachments = safeAttachments(row.attachments);
  const separateApproval = row.email_type === OPS_ALARM_EMAIL_TYPE ||
    row.email_type === WITHDRAWAL_EMAIL_TYPE || isSensitiveAuthEmailType(row.email_type);
  let permission: Awaited<ReturnType<typeof getTenantOperationDecision>>;
  try {
    permission = separateApproval
      ? await getTenantOperationDecision(row.company_id, 'email.send')
      : await getTenantOperationDecision(row.company_id, 'email.send', {
        channel: 'customer_email', id: row.id, lock: row.lock_token ?? null,
        from: row.from_email!, to: row.to_email, replyTo: row.reply_to_email,
        subject: row.subject, html: row.html_body, text: row.text_body, attachments,
      });
  } catch (error) {
    // requireReady misslyckades innan ens första mejlets tillstånd reserverades.
    // Köa samma oprövade rad. Förläng aldrig omförsök efter möjlig leverans.
    if (!separateApproval && !customerResend && row.email_type !== SIGNATURE_EMAIL_TYPE &&
        row.failure_reason !== REVIEWED && row.attempts === 0 && row.status === 'processing' && row.lock_token &&
        error instanceof EmailProviderBeforeRequestError) {
      return releasePausedMail(row, 'provider');
    }
    throw error;
  }
  if (!permission.allowed) {
    if (isSharedOutboundPause(permission.reason_code)) return releasePausedMail(row);
    await markOutboxBlockedByTenantState(row, permission.reason_code, permission.company_status);
    throw new Error('blocked_tenant_state:' + permission.reason_code);
  }

  if (row.email_type === OPS_ALARM_EMAIL_TYPE) {
    // Kontakten kan ha bytts under de övriga kontrollerna. Använd bara den
    // aktuella raden från samma låsta försök vid själva leveransen.
    const current = row.lock_token && await checkAlarmClaim(row, 'processing', row.lock_token);
    if (!current) throw new AlarmDeliveryStopped('Larmmejlet är inte längre aktuellt.');
    row = current;
    attachments = safeAttachments(row.attachments);
  }
  // Reserve only after the final stop check, before entering transport.
  if (row.email_type === WITHDRAWAL_EMAIL_TYPE) await requireCurrentWithdrawalEmail(row);
  // Resolving the provider happens before this kind of email can enter transport.
  const withdrawalProvider = row.email_type === WITHDRAWAL_EMAIL_TYPE ? getEmailProvider() : null;
  let result;
  try {
    result = await (withdrawalProvider ?? getEmailProvider()).sendEmail({
    from: row.from_email!,
    to: row.to_email,
    replyTo: row.reply_to_email ?? undefined,
    subject: row.subject,
    html: row.html_body,
    text: row.text_body ?? undefined,
    idempotencyKey: row.provider_idempotency_key ?? `tenant-email:${row.id}`,
    attachments,
    });
    if (withdrawalProvider && (result.status !== 'sent' || typeof result.providerMessageId !== 'string' || !result.providerMessageId.trim())) {
      throw new Error('Leverantören gav inget giltigt mottagningskvitto.');
    }
  } catch (error) {
    // De särskilda flödena för ånger, larm och inloggning har egna leveransregler.
    if (error instanceof EmailProviderRefusedError && !withdrawalProvider &&
        row.email_type !== OPS_ALARM_EMAIL_TYPE && !isSensitiveAuthEmailType(row.email_type)) {
      try {
        await markOutboxBlockedByTenantState(row, error.reason, null);
      } catch {
        // Ett uteblivet skrivkvitto får inte leda till ett nytt automatiskt utskick.
        throw new AmbiguousEmailDelivery("Det gick inte att bekräfta att mejlet stoppades.");
      }
      throw new Error("blocked_tenant_state:" + error.reason);
    }
    if (customerResend) {
      await markOutboxDeliveryUncertain(row, null, safeError(error));
      throw new CustomerResendStopped('Omskickets leverans behöver stämmas av.');
    }
    if (withdrawalProvider && !(error instanceof EmailProviderBeforeRequestError)) {
      const message = 'Leveransutfallet för ångerbekräftelsen är osäkert och behöver granskas före omsändning.';
      try {
        await markWithdrawalProviderUncertain(row, message);
      } catch {
        // A failed write leaves the current claim for the existing stale-worker review.
      }
      throw new UncertainWithdrawalEmail(message);
    }
    if (row.email_type !== SIGNATURE_EMAIL_TYPE) throw error;
    // The provider may have accepted the message before the connection failed.
    // Preserve the same durable intent/key and never retry it automatically.
    await markOutboxDeliveryUncertain(row, null, safeError(error));
    throw new UncertainSignatureEmail('Signeringsmejlets leverans är osäker och behöver granskas innan omsändning.');
  }

  return result.providerMessageId;
}

export async function processTenantEmailOutbox(
  input: ProcessTenantEmailOutboxInput = {},
) {
  await moveStaleProcessingToUncertain(input);
  const rows = await loadDueRows(input);
  const result = await processDueRows(rows);
  // Ett helt parti orörda omförsök får inte permanent skymma annan post.
  // Behåll bolagsgränsen och antalet tillåtna leveranser per körning.
  if (!result.claimed && rows.length === parseLimit(input.limit) &&
      rows.every(row => row.email_type === OPS_ALARM_EMAIL_TYPE && Number(row.attempts) > 0)) {
    const next = await processDueRows(await loadDueRows(input, true));
    return { ...next, scanned: result.scanned + next.scanned, skipped: result.skipped + next.skipped, errors: [...result.errors, ...next.errors] };
  }
  return result;
}

async function processDueRows(rows: TenantEmailOutboxRow[]) {
  const result = {
    scanned: rows.length,
    claimed: 0,
    sent: 0,
    retried: 0,
    failed: 0,
    skipped: 0,
    errors: [] as Array<{ id: string; error: string }>,
  };

  let firstFailure: unknown;
  let failedChecks = 0;
  for (const row of rows) {
    let claimed: TenantEmailOutboxRow | null;
    try {
      claimed = await claimRow(row);
    } catch (error) {
      if (row.email_type !== OPS_ALARM_EMAIL_TYPE) {
        firstFailure ??= error;
        failedChecks += 1;
      }
      result.errors.push({ id: row.id, error: safeError(error) });
      result.skipped += 1;
      continue;
    }
    if (!claimed) {
      result.skipped += 1;
      continue;
    }

    result.claimed += 1;
    try {
      const providerMessageId = await sendTenantEmailOutboxRow(claimed);
      try {
        const outcome = await markOutboxSent(claimed, providerMessageId);
        if (outcome === LOG_PENDING) result.errors.push({ id: claimed.id, error: LOG_PENDING });
        if (outcome) result.sent += 1;
        else result.skipped += 1;
      } catch (statusError) {
        const message = safeError(statusError);
        if (claimed.email_type === WITHDRAWAL_EMAIL_TYPE) {
          result.errors.push({ id: claimed.id, error: message });
          continue;
        }
        await markOutboxDeliveryUncertain(claimed, providerMessageId, message);
        result.errors.push({ id: claimed.id, error: `delivery_uncertain_after_provider_send: ${message}` });
        continue;
      }
    } catch (error) {
      if (error instanceof BlockedWithdrawalEmail) {
        // The provider has not been called. Release only this known claim;
        // a lost response may already have cancelled it in the database.
        const released = error.verificationUnavailable && await releaseWithdrawalVerificationClaim(claimed);
        if (released) result.retried += 1;
        else result.skipped += 1;
        if (error.verificationUnavailable) result.errors.push({ id: claimed.id, error: error.message });
        continue;
      }
      if (error instanceof UncertainWithdrawalEmail || error instanceof AmbiguousEmailDelivery) {
        result.skipped += 1;
        result.errors.push({ id: claimed.id, error: error.message });
        continue;
      }
      if (error instanceof MailProviderNotReady) {
        result.retried += 1;
        result.errors.push({ id: claimed.id, error: error.message });
        continue;
      }
      if (error instanceof MailWaitingForResume || error instanceof AlarmDeliveryStopped || error instanceof CancelledSignatureEmail || error instanceof UncertainSignatureEmail || error instanceof CustomerResendStopped) {
        result.skipped += 1;
        continue;
      }
      const message = safeError(error);
      if (message.startsWith('blocked_tenant_state:')) {
        result.skipped += 1;
        result.errors.push({ id: claimed.id, error: message });
        continue;
      }
      if (!await markOutboxFailed(claimed, message)) {
        result.skipped += 1;
        continue;
      }
      const attempts = Number(claimed.attempts ?? 0) + 1;
      const maxAttempts = Number(claimed.max_attempts ?? 5);
      if (attempts >= maxAttempts) result.failed += 1;
      else result.retried += 1;
      result.errors.push({ id: claimed.id, error: message });
    }
  }

  // Ett fel för ett bolag stoppar inte de andra. Gick inget brev alls att pröva är tjänsten nere.
  if (failedChecks > 0 && failedChecks === rows.length) throw firstFailure;
  return result;
}

/** Target one newly persisted signature intent; the normal cron remains recovery. */
export async function sendContractSignatureEmailNow(input: ContractSignatureEmailScope) {
  const { data, error } = await tenantSelect(input.companyId, 'tenant_email_outbox', '*')
    .eq('company_id', input.companyId).eq('customer_id', input.customerId)
    .eq('communication_log_id', input.communicationLogId).eq('email_type', SIGNATURE_EMAIL_TYPE).maybeSingle();
  if (error) throw error;
  if (!data) return { status: 'not_found' as const };
  const row = data as TenantEmailOutboxRow;
  const log = await signatureEmailLog(row);
  if (log?.contract_id !== input.contractId || log?.metadata?.signature_request_id !== input.signatureRequestId) {
    return { status: 'not_found' as const };
  }
  if (row.status === 'sent') await finishSentLog(row);
  if (row.status !== 'queued') return { status: row.status };
  const currentStatus = async () => {
    const current = await tenantSelect(input.companyId, 'tenant_email_outbox', 'status')
      .eq('id', row.id).eq('company_id', input.companyId).eq('customer_id', input.customerId)
      .eq('communication_log_id', input.communicationLogId).eq('email_type', SIGNATURE_EMAIL_TYPE).maybeSingle();
    if (current.error) throw current.error;
    const currentRow = current.data as { status: TenantEmailOutboxRow['status'] } | null;
    return { status: currentRow?.status ?? 'unknown' };
  };
  const claimed = await claimRow(row);
  if (!claimed) return currentStatus();
  try {
    const providerMessageId = await sendTenantEmailOutboxRow(claimed);
    try { if (!await markOutboxSent(claimed, providerMessageId)) return currentStatus(); }
    catch (error) {
      await markOutboxDeliveryUncertain(claimed, providerMessageId, safeError(error));
      return currentStatus();
    }
    return { status: 'sent' as const };
  } catch (error) {
    if (error instanceof MailWaitingForResume || error instanceof CancelledSignatureEmail || error instanceof UncertainSignatureEmail) return currentStatus();
    if (safeError(error).startsWith('blocked_tenant_state:')) return currentStatus();
    if (!await markOutboxFailed(claimed, safeError(error))) return currentStatus();
    return { status: Number(claimed.attempts ?? 0) + 1 >= Number(claimed.max_attempts ?? 5) ? 'failed' as const : 'queued' as const };
  }
}

/**
 * Operator-approved recovery for delivery_uncertain rows. Requeues the row so
 * the normal outbox worker picks it up again. Safe against double delivery:
 * the provider idempotency key is stable per outbox row
 * (tenant-email:{companyId}:{outboxId}), so Resend deduplicates if the
 * interrupted attempt actually went out.
 */
export async function requeueUncertainTenantEmail(input: {
  outboxId: string
  companyId: string
  actorUserId: string
  reviewedWithdrawalAttemptId?: string | null
  reviewedEmailAttemptId?: string | null
}) {
  const fields = 'id,company_id,customer_id,email_type,communication_log_id,branding_snapshot,to_email,failure_reason,last_error,status,updated_at,delivery_uncertain_at,attempts,next_attempt_at,delivery_review_id';
  const current = await tenantSelect(input.companyId, 'tenant_email_outbox', fields)
    .eq("id", input.outboxId).eq("status", "delivery_uncertain").maybeSingle();
  if (current.error) throw current.error;
  if (!current.data) return { ok: false as const, error: "Utskicket är inte i osäkert leveransläge längre." };
  const selected = current.data as DeliveryAttempt & { delivery_review_id: string | null };
  if (selected.email_type === WITHDRAWAL_EMAIL_TYPE) {
    const reviewedAttemptId = input.reviewedWithdrawalAttemptId
    if (!reviewedAttemptId || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(reviewedAttemptId)) {
      return { ok: false as const, error: 'Ladda om och granska det aktuella transportförsöket före omsändning.' };
    }
    const { data, error } = await supabaseService.rpc('gridex_requeue_uncertain_withdrawal_email_v1', {
      p_company_id: selected.company_id,
      p_outbox_id: input.outboxId,
      p_reviewed_attempt_id: reviewedAttemptId,
    });
    if (error) throw error;
    if (data === 'queued') return { ok: true as const, outboxId: input.outboxId };
    if (data === 'accepted_projection_pending') {
      return { ok: false as const, error: 'Leverantören har redan accepterat utskicket. Stäm av leveransstatus före vidare åtgärd.' };
    }
    if (data === 'suppressed_retention') {
      return { ok: false as const, error: 'Omsändning är spärrad efter gallring. Det tidigare leveransutfallet är fortfarande osäkert.' };
    }
    return { ok: false as const, error: 'Transportförsöket har ändrats. Ladda om och granska det nya utfallet.' };
  }

  const reviewed = input.reviewedEmailAttemptId;
  if (reviewed === undefined || reviewed !== selected.delivery_review_id) {
    return { ok: false as const, error: 'Transportförsöket har ändrats. Ladda om och granska det nya utfallet.' };
  }
  const eligibility = usesCompanyEmailLog(selected) ? await deliveryEligibility(selected) : 'current';
  if (eligibility === 'conflict') return { ok: false as const, error: REVIEW_MESSAGE };
  const reviewing = eligibility === 'review';
  const now = new Date().toISOString();
  let query = tenantUpdate(selected.company_id, "tenant_email_outbox", {
      status: "queued",
      last_error: null,
      failure_reason: reviewing ? REVIEWED : null,
      delivery_uncertain_at: null,
      next_attempt_at: now,
      locked_at: null,
      locked_by: null,
      lock_token: null,
      updated_at: now,
    })
    .eq("id", input.outboxId)
    .eq("status", "delivery_uncertain")
    .eq("email_type", selected.email_type);
  query = reviewed === null ? query.is('delivery_review_id', null) : query.eq('delivery_review_id', reviewed);
  if (selected.updated_at) query = query.eq('updated_at', selected.updated_at);
  if (selected.delivery_uncertain_at) query = query.eq('delivery_uncertain_at', selected.delivery_uncertain_at);

  const { data, error } = await query.select(fields).maybeSingle();
  if (error) throw error;
  if (!data) return { ok: false as const, error: "Utskicket är inte i osäkert leveransläge längre." };
  if (reviewing && !await isCurrentDelivery(data)) {
    // Two operators can have read the same pair before either committed.
    // Withdraw only this decision if it is still our untouched queued row.
    const restored = await updateBeforeDelivery(data, {
      status: 'delivery_uncertain', last_error: selected.last_error, failure_reason: selected.failure_reason,
      next_attempt_at: selected.next_attempt_at,
      delivery_uncertain_at: selected.delivery_uncertain_at, updated_at: new Date().toISOString(),
    });
    if (restored.error) throw restored.error;
    return { ok: false as const, error: REVIEW_MESSAGE };
  }
  return { ok: true as const, outboxId: String((data as { id: string }).id) };
}

export async function sendTenantEmailNow(outboxId: string, options?: { initialAttemptOnly?: boolean }) {
  const { data, error } = await supabaseService
    .from("tenant_email_outbox")
    .select("*")
    .eq("id", outboxId)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error("E-postutskicket hittades inte.");

  const row = data as TenantEmailOutboxRow;
  if (row.status === "sent") {
    const outcome = await finishSentLog(row);
    return { ok: true, messageId: row.provider_message_id ?? null, ...(outcome === LOG_PENDING ? { error: LOG_PENDING } : {}) };
  }
  if (row.status === "cancelled")
    return { ok: false, error: "Utskicket är avstängt eller annullerat." };
  if (row.status === "processing")
    return { ok: false, error: "Utskicket behandlas redan." };
  if (row.status === "delivery_uncertain")
    return { ok: false, error: "Leveransen är osäker efter ett avbrott och får inte skickas om automatiskt. Granska transportlogg och markera omsändning manuellt." };
  if (options?.initialAttemptOnly && (row.status !== 'queued' || Number(row.attempts) > 0))
    return { ok: false, error: "Utskicket har redan behandlats. Se kommunikationsloggen." };

  const claimed = await claimRow(row, row.status);
  if (!claimed) return { ok: false, error: "Utskicket behandlas redan." };

  try {
    const providerMessageId = await sendTenantEmailOutboxRow(claimed);
    try {
      const outcome = await markOutboxSent(claimed, providerMessageId);
      if (!outcome) {
        return { ok: false, error: "Leveransförsöket är inte längre aktuellt." };
      }
      return { ok: true, messageId: providerMessageId, ...(outcome === LOG_PENDING ? { error: LOG_PENDING } : {}) };
    } catch (statusError) {
      const message = safeError(statusError);
      if (claimed.email_type === WITHDRAWAL_EMAIL_TYPE) return { ok: false, error: message };
      await markOutboxDeliveryUncertain(claimed, providerMessageId, message);
      return { ok: false, error: `Leveransen är osäker efter lyckad provider-sändning: ${message}` };
    }
  } catch (error) {
    if (error instanceof BlockedWithdrawalEmail) {
      if (error.verificationUnavailable) await releaseWithdrawalVerificationClaim(claimed);
      return { ok: false, error: error.message };
    }
    if (error instanceof MailWaitingForResume || error instanceof AlarmDeliveryStopped || error instanceof CancelledSignatureEmail || error instanceof UncertainSignatureEmail || error instanceof CustomerResendStopped || error instanceof UncertainWithdrawalEmail || error instanceof AmbiguousEmailDelivery) {
      return { ok: false, error: error.message };
    }
    const message = safeError(error);
    if (!message.startsWith('blocked_tenant_state:')) await markOutboxFailed(claimed, message);
    return { ok: false, error: message };
  }
}
