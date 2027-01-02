"use server";
import { adminProblem } from '@/lib/admin/adminProblem'

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePlatformAdminActionAccess } from "@/lib/admin/guards";
import { processInboundEmailMessage } from "@/lib/inbound-mail/edielInboundProcessor";
import {
  listConfiguredEdielMailboxes,
  pollEdielMailbox,
  processQueuedInboundProcessingJobs,
  runInboundEdielMailEngine,
  syncActiveInboundProcessingJobForMessageWithReason,
} from "@/lib/inbound-mail/edielMailboxPoller";
import { closeUnreadableMailCase, concludedFileReview, concludedUnreadable } from "@/lib/inbound-mail/unreadableMailCase";
import { supabaseService } from "@/lib/supabase/service";
import { resolveImapSecureForSave } from "@/lib/inbound-mail/imapTls";

function text(formData: FormData, key: string): string | null {
  const value = formData.get(key);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function requiredText(formData: FormData, key: string, label: string): string {
  const value = text(formData, key);
  if (!value) throw new Error(`${label} saknas.`);
  return value;
}

function normalizeEnvironment(value: string | null): "test" | "production" {
  if (value === "test" || value === "production") return value;
  throw new Error("Miljö måste vara test eller production.");
}

function validateSecretReference(value: string): string {
  const normalized = value.trim();
  if (!normalized.startsWith("env:")) {
    throw new Error(
      "Secret reference måste peka på env, t.ex. env:EDIEL_IMAP_PASS eller env:EDIEL_SMTP_PASS.",
    );
  }

  if (/password\s*=|pass\s*=|pwd\s*=|:\/\/[^/]*:[^/@]+@/i.test(normalized)) {
    throw new Error(
      "Lösenord får inte sparas i databasen. Spara bara secret_reference.",
    );
  }

  return normalized;
}

function optionalSecretReference(value: string | null): string | null {
  return value ? validateSecretReference(value) : null;
}

function optionalNumber(value: string | null, fallback: number): number {
  const parsed = Number(value ?? fallback);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

function checkboxValue(formData: FormData, key: string, fallback = false): boolean {
  const value = formData.get(key);
  if (value == null) return fallback;
  return value === "on" || value === "true" || value === "1";
}

function requireUuid(formData: FormData, key: string, label: string): string {
  const id = requiredText(formData, key, label);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error(`${label} är ogiltigt.`);
  }
  return id;
}

function requireMailboxId(formData: FormData): string {
  return requireUuid(formData, "mailbox_id", "Mailbox-id");
}

export async function runInboundMailEngineAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess();
  await runInboundEdielMailEngine({
    environment: text(formData, "environment"),
    forcePoll: true,
    sharedOnly: true,
    actorUserId: admin.userId,
    markSeen: false,
    includeSeenRecent: true,
    continueUnreadRun: true,
    recentDays: 14,
    messageLimitPerMailbox: 50,
    processLimit: 100,
    createDiagnosticMessagesForUnresolved: true,
    replayPlatformHistory: true,
  });
  revalidatePath("/admin/inbound-mail");
}

export async function resumeEdielImapUidAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess();
  const mailboxId = requireMailboxId(formData);
  const scope = requiredText(formData, "scope", "IMAP-scope");
  const rawUid = requiredText(formData, "uid", "IMAP-UID");
  if (!/^[a-f0-9]{64}$/.test(scope) || !/^[1-9][0-9]{0,9}$/.test(rawUid) || Number(rawUid)>0xffffffff) {
    throw new Error("IMAP-referensen är ogiltig.");
  }
  const rows = await listConfiguredEdielMailboxes({ mailboxId });
  if (rows.length !== 1 || rows[0].id !== mailboxId) throw new Error(adminProblem('GX-INBOUND-MAIL-F122', "Den aktiva Ediel-brevlådan kunde inte läsas."));
  const result = await pollEdielMailbox({
    mailbox:rows[0], actorUserId:admin.userId,
    markSeen:false, maxMessages:1, resumeUid:{scope,uid:Number(rawUid)},
  });
  revalidatePath("/admin/inbound-mail");
  if (result.skippedLocked) throw new Error("Brevlådan används av en annan körning.");
  if (result.errors.length || result.stored+result.deduped!==1) {
    throw new Error("Exakt återläsning kunde inte slutföras. Kontrollera brevlådans status och UID-period.");
  }
}

export async function processInboundMailQueueAction() {
  const admin = await requirePlatformAdminActionAccess();
  await processQueuedInboundProcessingJobs({ actorUserId: admin.userId });
  revalidatePath("/admin/inbound-mail");
}

export async function saveSharedMailboxProfileAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess();
  const mailboxId = text(formData, "mailbox_id");
  const environment = normalizeEnvironment(text(formData, "environment"));
  const mailboxName = requiredText(formData, "mailbox_name", "Mailboxnamn");
  const emailAddress = requiredText(formData, "email_address", "E-postadress");
  const imapHost = requiredText(formData, "imap_host", "IMAP-host");
  const username = requiredText(formData, "username", "IMAP-användare");
  const secretReference = validateSecretReference(
    requiredText(formData, "secret_reference", "IMAP secret reference"),
  );
  const imapPort = optionalNumber(text(formData, "imap_port"), 993);
  const imapFolder = text(formData, "imap_folder") ?? "INBOX";
  // true = IMAPS, false = mandatory STARTTLS; cleartext cannot be saved.
  const imapSecure = resolveImapSecureForSave({
    formData,
    host: imapHost,
    port: imapPort,
    secure: checkboxValue(formData, "imap_secure", imapPort === 993),
    environment,
  });

  const smtpHost = text(formData, "smtp_host") ?? "smtp.strato.de";
  const smtpPort = optionalNumber(text(formData, "smtp_port"), 465);
  const smtpSecure = checkboxValue(formData, "smtp_secure", smtpPort === 465);
  const smtpFrom = text(formData, "smtp_from") ?? emailAddress;
  const smtpUsername = text(formData, "smtp_username") ?? smtpFrom;
  const smtpSecretReference = optionalSecretReference(
    text(formData, "smtp_secret_reference") ?? "env:EDIEL_SMTP_PASS",
  );
  // Reactivation omits the recipient. Only an explicit empty field restores route selection.
  const recipientUpdate = formData.has("smtp_to") ? { smtp_to: text(formData, "smtp_to") } : {};

  const existing = mailboxId
    ? await supabaseService
        .from("ediel_mailboxes")
        .select("id, metadata")
        .eq("id", mailboxId)
        .is("company_id", null)
        .eq("environment", environment)
        .maybeSingle()
    : await supabaseService
        .from("ediel_mailboxes")
        .select("id, metadata")
        .is("company_id", null)
        .eq("environment", environment)
        .eq("mailbox_name", mailboxName)
        .maybeSingle();

  if (existing.error) throw existing.error;
  if (mailboxId && !existing.data) throw new Error("Brevlådan tillhör inte den valda plattformsmiljön.");

  const existingMetadata =
    existing.data && typeof existing.data.metadata === "object" && existing.data.metadata
      ? (existing.data.metadata as Record<string, unknown>)
      : {};

  const payload = {
    company_id: null,
    environment,
    mailbox_name: mailboxName,
    email_address: emailAddress,
    imap_host: imapHost,
    imap_port: imapPort,
    smtp_host: smtpHost,
    smtp_port: smtpPort,
    smtp_from: smtpFrom,
    ...recipientUpdate,
    username,
    secret_reference: secretReference,
    is_active: true,
    poll_interval_minutes: 1,
    last_error: null,
    metadata: {
      ...existingMetadata,
      scope: "platform_shared",
      imap_folder: imapFolder,
      imap_secure: imapSecure,
      smtp_username: smtpUsername,
      smtp_secret_reference: smtpSecretReference,
      smtp_secure: smtpSecure,
      smtp_provider: "strato",
      managedFrom: "admin/inbound-mail",
    },
    updated_at: new Date().toISOString(),
    updated_by: admin.userId,
  };

  const query = existing.data?.id
    ? supabaseService
        .from("ediel_mailboxes")
        .update(payload)
        .eq("id", existing.data.id)
        .is("company_id", null)
        .eq("environment", environment)
        .select("id").single()
    : supabaseService.from("ediel_mailboxes").insert({
        ...payload,
        created_by: admin.userId,
      }).select("id").single();

  const { data: saved, error } = await query;
  if (error) throw error;

  await supabaseService
    .from("audit_logs")
    .insert({
      company_id: null,
      actor_user_id: admin.userId,
      action: "SUPERADMIN_SHARED_EDIEL_MAILBOX_SAVED",
      entity_type: "ediel_mailboxes",
      entity_id: saved.id,
      new_values: {
        environment,
        mailbox_name: mailboxName,
        email_address: emailAddress,
        imap_host: imapHost,
        imap_port: imapPort,
        smtp_host: smtpHost,
        smtp_port: smtpPort,
        smtp_from: smtpFrom,
        ...recipientUpdate,
        username,
        secret_reference: secretReference,
        metadata: payload.metadata,
      },
    })
    .then(() => null);

  revalidatePath("/admin/inbound-mail");
  revalidatePath("/admin/ediel/mailboxes");
  revalidatePath("/admin/inbound-mail/diagnostics");
}

export async function deactivateSharedMailboxProfileAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess();
  const mailboxId = requireMailboxId(formData);
  const { error } = await supabaseService
    .from("ediel_mailboxes")
    .update({
      is_active: false,
      locked_at: null,
      locked_by: null,
      last_error: "Avaktiverad av superadmin. Mailbox pollas inte.",
      updated_at: new Date().toISOString(),
      updated_by: admin.userId,
    })
    .eq("id", mailboxId)
    .is("company_id", null)
    .select("id").single();
  if (error) throw error;

  await supabaseService.from("audit_logs").insert({
    company_id: null,
    actor_user_id: admin.userId,
    action: "SUPERADMIN_SHARED_EDIEL_MAILBOX_DEACTIVATED",
    entity_type: "ediel_mailboxes",
    entity_id: mailboxId,
  }).then(() => null);

  revalidatePath("/admin/inbound-mail");
  revalidatePath("/admin/ediel/mailboxes");
}

export async function deleteSharedMailboxProfileAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess();
  const mailboxId = requireMailboxId(formData);
  const confirm = text(formData, "confirm_delete");
  if (confirm !== "DELETE") {
    throw new Error("Skriv DELETE för att radera mailboxen.");
  }

  const { error } = await supabaseService
    .from("ediel_mailboxes")
    .delete()
    .eq("id", mailboxId)
    .is("company_id", null)
    .select("id").single();
  if (error) throw error;

  await supabaseService.from("audit_logs").insert({
    company_id: null,
    actor_user_id: admin.userId,
    action: "SUPERADMIN_SHARED_EDIEL_MAILBOX_DELETED",
    entity_type: "ediel_mailboxes",
    entity_id: mailboxId,
  }).then(() => null);

  revalidatePath("/admin/inbound-mail");
  revalidatePath("/admin/ediel/mailboxes");
}

export async function reprocessInboundEmailAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess();
  const id = text(formData, "id");
  if (!id) throw new Error("Inbound mail-id saknas.");
  const outcome = await processInboundEmailMessage({
    inboundEmailMessageId: id,
    actorUserId: admin.userId,
  });
  // Direct reprocess bypasses the queue worker; keep the related job in sync
  // so open-review UI/RPC cannot stay sticky after a successful Processa om.
  // OPS-1711-36: the receipt and the queue sync are reported separately, with
  // the reason when the sync abstains (for example while a worker holds the job).
  const jobSync = await syncActiveInboundProcessingJobForMessageWithReason({
    inboundEmailMessageId: id,
    outcomeStatus: outcome.status,
  });
  // Mejlet är färdigbehandlat. Ett ärende om att det inte gick att läsa får då inte stå kvar.
  if (outcome.status !== "manual_review") {
    await closeUnreadableMailCase({ mailId: id, companyId: outcome.companyId, resolution: "mail_became_readable", actorUserId: admin.userId });
  }
  // Samma mejl i en andra brevlåda har inget eget innehåll. Bara filens svar kan återstå.
  if (outcome.sameMailAgain) {
    const { answerSameMail } = await import("@/lib/inbound-mail/answerSameMail");
    const [failure] = await answerSameMail([id], admin.userId);
    if (failure) throw new Error(`Mejlet är redan behandlat, men filens svar kunde inte köas: ${failure}`);
  }
  revalidatePath("/admin/inbound-mail");
  revalidatePath(`/admin/inbound-mail/${id}`);
  const feedback = new URLSearchParams({ reprocess: outcome.status, job_sync: jobSync });
  redirect(`/admin/inbound-mail/${encodeURIComponent(id)}?${feedback}`);
}

export async function resolveInboundManualReviewAction(formData: FormData) {
  const admin = await requirePlatformAdminActionAccess();
  const jobId = requireUuid(formData, "job_id", "Jobb-id");
  const inboundEmailMessageId = requireUuid(
    formData,
    "inbound_email_message_id",
    "Inbound mail-id",
  );
  const resolution = requiredText(formData, "resolution", "Lösning");
  if (resolution.length > 2000) throw new Error("Lösningen är för lång.");
  const nextStatusRaw = requiredText(formData, "next_status", "Nästa status");
  // Accept legacy "completed" from older UI builds, but persist canonical "done".
  const nextStatus = nextStatusRaw === "completed" ? "done" : nextStatusRaw;
  if (!["queued", "done", "failed"].includes(nextStatus)) {
    throw new Error("Nästa status är ogiltig.");
  }

  const jobLookup = await supabaseService
    .from("inbound_processing_jobs")
    .select("id, inbound_email_message_id, status, review_resolved_at, inbound_email_messages(company_id, match_status)")
    .eq("id", jobId)
    .maybeSingle();
  if (jobLookup.error) throw jobLookup.error;
  if (!jobLookup.data) {
    throw new Error("inbound_processing_job_not_found");
  }
  if (jobLookup.data.inbound_email_message_id !== inboundEmailMessageId) {
    throw new Error("inbound_processing_job_message_mismatch");
  }

  // Granskningen avslutas, och då även ärendet om att mejlet inte gick att läsa. Ärendet stängs först:
  // går det inte att stänga är granskningen kvar och kan avslutas igen.
  const mail = [jobLookup.data.inbound_email_messages].flat()[0];
  if (nextStatus !== "queued" && jobLookup.data.status === "manual_review" && !jobLookup.data.review_resolved_at) {
    await closeUnreadableMailCase({
      mailId: inboundEmailMessageId, companyId: mail?.company_id ?? null, includeNotice: concludedUnreadable(mail?.match_status) || concludedFileReview(mail?.match_status),
      resolution: "manual_review_resolved", actorUserId: admin.userId,
    });
  }

  const { error } = await supabaseService.rpc("canonical_resolve_inbound_manual_review", {
    p_job_id: jobId,
    p_inbound_email_message_id: inboundEmailMessageId,
    p_resolution: resolution,
    p_next_status: nextStatus,
    p_actor_user_id: admin.userId,
  });
  if (error) throw error;

  revalidatePath("/admin/inbound-mail");
  revalidatePath(`/admin/inbound-mail/${inboundEmailMessageId}`);
}
