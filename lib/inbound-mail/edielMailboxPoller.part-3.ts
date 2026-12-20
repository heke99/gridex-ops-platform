// Extracted from edielMailboxPoller.ts; keep public imports on the facade module.




import { createInboundOverdueTasks } from "@/lib/inbound-mail/inboundOverdueMonitor"
import { watchBrpLossDeadlines } from "@/lib/ediel/brpLoss"
import { watchGridTerminationNotices } from "@/lib/customer-contracts/terminationGridNotice"


import type { InboundEngineRunResult } from './edielMailboxPoller.part-1'
import { decideInboundEnvironmentGate } from "@/lib/ediel/inbound/environmentGate"
import { isPlatformSharedMailbox, NO_ACTIVE_EDIEL_MAILBOX_ERROR, edielMailboxLeaseMs, envInt, listConfiguredEdielMailboxes, mailboxDebugItem, normalizeEnvironment, nowIso, selectDueEdielMailboxes } from './edielMailboxPoller.part-1'
import { ensureDiagnosticEdielMessagesForInboundEmails, listEdielMessageIdsForInboundEmails, listRecentParsedInboundEmailIds, logInboundPollRun, mapWithConcurrency, pollEdielMailbox, processQueuedInboundProcessingJobs } from './edielMailboxPoller.part-2'

export async function runInboundEdielMailEngine(
  input: {
    companyId?: string | null;
    environment?: string | null;
    mailboxId?: string | null;
    workerId?: string;
    pollLimit?: number;
    messageLimitPerMailbox?: number;
    processLimit?: number;
    force?: boolean;
    forcePoll?: boolean;
    markSeen?: boolean;
    includeSeenRecent?: boolean;
    continueUnreadRun?: boolean;
  unreadProgressScope?: string;
    recentDays?: number;
    allowMissingMailboxConfig?: boolean;
    actorUserId?: string | null;
    sharedOnly?: boolean;
    createDiagnosticMessagesForUnresolved?: boolean;
    /** Explicit platform-admin poll only. Company tests also poll shared inboxes. */
    replayPlatformHistory?: boolean;
    resumeDurableE66?: boolean;
    resumeDurableE66RequestRetry?: boolean;
    /** Native proof harness only; see lib/ediel/inbound/environmentGate.ts. */
    allowTestEnvironmentBusinessEffects?: boolean;
  } = {},
): Promise<InboundEngineRunResult> {
  const environment = normalizeEnvironment(input.environment);
  if (input.environment != null && environment === null) {
    throw new Error("inbound_processing_environment_invalid");
  }
  if (input.resumeDurableE66 && !(environment && input.actorUserId)) throw new Error("inbound_e66_scope_required");
  if (input.resumeDurableE66RequestRetry && !(environment && input.actorUserId)) throw new Error("e66_scheduled_request_scope_required");
  // Miljöspärren: den beständiga E66-körningen och E66-omförsöken är
  // affärseffekter och körs aldrig för testmiljöns brevlåda.
  const businessRuntimeAllowed = decideInboundEnvironmentGate(environment, {
    allowTestEnvironmentBusinessEffects: input.allowTestEnvironmentBusinessEffects,
  }) === null;
  const durableScope = input.resumeDurableE66 && businessRuntimeAllowed && environment && input.actorUserId
    ? { environment, actorUserId: input.actorUserId } : null;
  const requestRetryScope = input.resumeDurableE66RequestRetry && businessRuntimeAllowed && environment && input.actorUserId
    ? { environment, actorUserId: input.actorUserId } : null;
  const durableRuntime = durableScope ? await import("@/lib/inbound-mail/runDurableE66") : null;
  const startedAt = nowIso();
  const workerId = input.workerId ?? `inbound-mail-engine-${startedAt}`;
  const force = input.force ?? input.forcePoll ?? false;
  const markSeen = input.markSeen !== false;
  const sharedOnly = input.sharedOnly ?? (!input.companyId && !input.mailboxId);
  const configuredMailboxes = await listConfiguredEdielMailboxes({
    companyId: input.companyId,
    environment,
    mailboxId: input.mailboxId,
    sharedOnly,
  });

  if (configuredMailboxes.length === 0 && !input.allowMissingMailboxConfig) {
    throw new Error(
      `${NO_ACTIVE_EDIEL_MAILBOX_ERROR} Kontrollera att adressen är entydig och att en aktiv brevlåda är registrerad i rätt miljö.`,
    );
  }

  const eligibilityOptions = { force, leaseMs: edielMailboxLeaseMs() };
  const { selected: mailboxes, due: dueMailboxes, skippedLocked, skippedNotDue } = selectDueEdielMailboxes(
    configuredMailboxes,
    eligibilityOptions,
    input.pollLimit ?? envInt("EDIEL_INBOUND_MAILBOX_POLL_LIMIT", 10),
  );
  const results = await mapWithConcurrency(
    mailboxes,
    envInt("EDIEL_INBOUND_MAILBOX_CONCURRENCY", 3),
    (mailbox) => pollEdielMailbox({
      mailbox,
      actorUserId:input.actorUserId??null,
      workerId,
      maxMessages:
        input.messageLimitPerMailbox ??
        envInt("EDIEL_INBOUND_MESSAGE_LIMIT_PER_MAILBOX", 25),
      markSeen,
      includeSeenRecent: input.includeSeenRecent,
      continueUnreadRun: input.continueUnreadRun,
      unreadProgressScope: input.unreadProgressScope,
      trackUids: input.includeSeenRecent !== true,
      recentDays: input.recentDays,
      forceLock: force,
    }),
  );

  const queueResult = await processQueuedInboundProcessingJobs({
    workerId,
    environment,
    limit: input.processLimit ?? envInt("EDIEL_INBOUND_PROCESS_LIMIT", 50),
    actorUserId: input.actorUserId ?? null,
    ...(durableRuntime ? { completeE66Classification: durableRuntime.completeE66Classification } : {}),
    allowTestEnvironmentBusinessEffects: input.allowTestEnvironmentBusinessEffects === true,
  });
  const overdueTasks = await createInboundOverdueTasks();
  // BRP-bortfall (BRP-BORTFALL-FRIST): stänger återställda bortfall och larmar
  // efter fristen. Ett fel här stoppar inte pollningen; uppgifterna finns kvar.
  await watchBrpLossDeadlines().catch((error: unknown) => {
    console.warn("[brp-loss-watch] Bevakningen kunde inte köras", error instanceof Error ? error.message : error);
  });
  // G2-UPPSAGNING-2027: bevakningen av anmälan till nätföretaget körs med samma cykel.
  await watchGridTerminationNotices({ checkedAt: new Date().toISOString() }).catch((error) => {
    console.warn("[inbound-overdue] Bevakningen av uppsägningsanmälan kunde inte köras", error);
  });
  const inboundEmailMessageIds = results.flatMap(
    (item) => item.inboundEmailMessageIds,
  );
  const allInboundEmailMessageIds = results.flatMap((item) => [
    ...item.inboundEmailMessageIds,
    ...item.dedupedInboundEmailMessageIds,
  ]);
  const historyMailboxes = input.createDiagnosticMessagesForUnresolved && input.replayPlatformHistory &&
    sharedOnly && !input.companyId && environment
    ? mailboxes.filter(mailbox => isPlatformSharedMailbox(mailbox) && mailbox.environment === environment &&
        results.some(result => result.outcome === 'complete' && result.mailboxId === mailbox.id &&
          result.environment === environment))
    : [];
  const history = environment && historyMailboxes.length
    ? await listRecentParsedInboundEmailIds(historyMailboxes.map(mailbox => mailbox.id), environment, input.processLimit ?? 50)
    : new Map<string, { mailboxId: string; environment: 'test' | 'production' }>();
  const diagnosticInboundEmailIds = [...new Set([...allInboundEmailMessageIds, ...history.keys()])];
  const fetchedEdielMessageIds = input.createDiagnosticMessagesForUnresolved
    ? await ensureDiagnosticEdielMessagesForInboundEmails(
        diagnosticInboundEmailIds, history,
      )
    : await listEdielMessageIdsForInboundEmails(allInboundEmailMessageIds);
  // A queue retry can complete even when IMAP returns no (unseen) mail.
  const configuredMailboxById = new Map(configuredMailboxes.map((mailbox) => [mailbox.id, mailbox]));
  const recoveredAckIds = (queueResult.recoveredAckOriginals ?? []).flatMap((original) => {
    const mailbox = configuredMailboxById.get(original.mailboxId);
    return mailbox && mailbox.environment === original.environment &&
        (!input.companyId || input.companyId === original.companyId) &&
        (!mailbox.company_id || mailbox.company_id === original.companyId) &&
        (!input.environment || input.environment === mailbox.environment)
      ? [original.edielMessageId] : [];
  });
  const edielMessageIds = [...new Set([...fetchedEdielMessageIds, ...recoveredAckIds])];
  let autoProcessedEdielMessages = 0;
  const autoProcessErrors: string[] = [];
  const qualificationReviews: import("./runDurableE66").QualificationReviewCounts = {};
  let deferredE66Requests = 0;
  let e66RequestRetryStatus: InboundEngineRunResult["debug"]["e66RequestRetryStatus"];
  let polledE66RequestScope: import("@/lib/inbound-mail/e66RequestRetry").PolledE66RequestScope | undefined;
  if (requestRetryScope) {
    polledE66RequestScope = {
      environment: requestRetryScope.environment,
      mailboxIds: configuredMailboxes.map((mailbox) => mailbox.id),
    };
    try {
      const { runScheduledE66RequestRetry } = await import("@/lib/inbound-mail/runScheduledE66RequestRetry");
      e66RequestRetryStatus = await runScheduledE66RequestRetry({
        ...polledE66RequestScope,
        actorUserId: requestRetryScope.actorUserId,
        companyId: input.companyId ?? null,
      });
    } catch {
      e66RequestRetryStatus = "error";
      autoProcessErrors.push("e66-request-retry: Kunde inte återuppta väntande begäran.");
    }
  }
  let legacyEdielMessageIds = edielMessageIds;
  if (durableRuntime && durableScope) {
    const work = await durableRuntime.prepareDurableE66Work({
      ...durableScope,
      companyId: input.companyId ?? null,
      mailboxIds: configuredMailboxes.map((mailbox) => mailbox.id),
      sourceIds: edielMessageIds,
    });
    legacyEdielMessageIds = edielMessageIds.filter((id) => !work.ownedSources.has(id));
    const durableErrors = await mapWithConcurrency(work.scopes, 2, async (scope) =>
      durableRuntime.runDurableE66Scope(scope, state => {
        qualificationReviews[state] = (qualificationReviews[state] ?? 0) + 1;
      }));
    autoProcessErrors.push(...durableErrors.flat());
  }
  if (legacyEdielMessageIds.length > 0) {
    try {
      const { E66RequestDeferred } = await import("@/lib/inbound-mail/e66RequestRetry");
      const { processInboundEdielMessage } =
        await import("@/lib/ediel/flows/inboundProcessing");
      const processing = await mapWithConcurrency(
        legacyEdielMessageIds,
        envInt("EDIEL_INBOUND_MESSAGE_CONCURRENCY", 4),
        async (edielMessageId) => {
          try {
            const message = await processInboundEdielMessage({
              actorUserId: input.actorUserId ?? "system",
              edielMessageId,
              ...(polledE66RequestScope ? { polledE66RequestScope } : {}),
            });
            // RAD 61: a persisted routing hold is an operational warning for
            // this exact message, not a processed result.
            if (message?.processing_status === "routing_unresolved")
              return { edielMessageId, status: "failed" as const, error: "routing_unresolved" };
            return { edielMessageId, status: "processed" as const };
          } catch (error) {
            if (error instanceof E66RequestDeferred) return { edielMessageId, status: "deferred" as const };
            return { edielMessageId, status: "failed" as const, error: describeAutoProcessError(error) };
          }
        },
      );
      for (const item of processing) {
        if (item.status === "failed") autoProcessErrors.push(`${item.edielMessageId}: ${item.error}`);
        else if (item.status === "deferred") deferredE66Requests += 1;
        else autoProcessedEdielMessages += 1;
      }
    } catch (error) {
      autoProcessErrors.push(
        error instanceof Error
          ? error.message
          : "Kunde inte ladda inboundProcessing.",
      );
    }
  }
  let customerOperationJobs: { claimed: number; completed: number; needsReview: number; failed: number; errors: string[] } | null = null;
  try {
    const { processCustomerOperationJobs } = await import("@/lib/customer-operations/automation");
    customerOperationJobs = await processCustomerOperationJobs({
      workerId: `${workerId}:customer-operations`,
      limit: envInt("CUSTOMER_OPERATION_JOB_PROCESS_LIMIT", 20),
    });
  } catch (error) {
    autoProcessErrors.push(`customer-operations: ${describeAutoProcessError(error)}`);
  }

  const fetchedMessages = results.reduce((sum, item) => sum + item.fetched, 0);
  const storedEmails = results.reduce((sum, item) => sum + item.stored, 0);

  const result: InboundEngineRunResult = {
    workerId,
    startedAt,
    finishedAt: nowIso(),
    mailboxesChecked: mailboxes.length,
    configuredMailboxes: configuredMailboxes.length,
    dueMailboxes: dueMailboxes.length,
    skippedLockedMailboxes: skippedLocked.length,
    skippedNotDueMailboxes: skippedNotDue.length,
    fetchedMessages,
    storedEmails,
    dedupedEmails: results.reduce((sum, item) => sum + item.deduped, 0),
    processedJobs: queueResult.processed,
    failedJobs: queueResult.failed,
    overdueTasks,
    inboundEmailMessageIds,
    edielMessageIds,
    debug: {
      configuredMailboxes: configuredMailboxes.map((mailbox) =>
        mailboxDebugItem(mailbox),
      ),
      dueMailboxes: dueMailboxes.map((mailbox) => mailboxDebugItem(mailbox)),
      skippedLocked: skippedLocked.map((mailbox) =>
        mailboxDebugItem(mailbox, "locked"),
      ),
      skippedNotDue: skippedNotDue.map((mailbox) =>
        mailboxDebugItem(mailbox, "not_due"),
      ),
      messagesFetched: fetchedMessages,
      messagesStored: storedEmails,
      jobsProcessed: queueResult.processed,
      customerOperationJobs,
      errorsByMailbox: results
        .filter((result) => result.errors.length > 0)
        .map((result) => ({
          mailboxId: result.mailboxId,
          mailboxName: result.mailboxName,
          errors: result.errors,
        })),
      configurationError:
        configuredMailboxes.length === 0 ? NO_ACTIVE_EDIEL_MAILBOX_ERROR : null,
      autoProcessedEdielMessages,
      autoProcessErrors,
      ...(e66RequestRetryStatus ? { e66RequestRetryStatus, deferredE66Requests } : {}),
    },
    results,
  };

  await logInboundPollRun(result, input.environment ?? null, markSeen, qualificationReviews).catch(() => {
    console.warn("[inbound-mail] Kunde inte spara körhistorik");
  });
  return result;
}

// PostgREST/RPC errors are plain objects, not Error instances; keep their message for the operator.
export function describeAutoProcessError(error: unknown): string {
  if (error instanceof Error) return error.message;
  const message = error && typeof error === "object" ? (error as { message?: unknown }).message : null;
  return typeof message === "string" && message.trim() ? message : "Okänt fel";
}
