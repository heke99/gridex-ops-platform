// Extracted from edielMailboxPoller.ts; keep public imports on the facade module.




import { eraseAnsweredWrongRecipientContent } from '@/lib/ediel/operations/wrongRecipientErasure'
import { postgrestEq } from "@/lib/ediel/matching/postgrestFilter"
import { createInboundOverdueTasks } from "@/lib/inbound-mail/inboundOverdueMonitor"
import { watchZ03lDeadlines } from "@/lib/ediel/operations/z03lDeadlineWatch"
import { watchBrpLossDeadlines } from "@/lib/ediel/brpLoss"
import { watchGridTerminationNotices } from "@/lib/customer-contracts/terminationGridNotice"


import { E66_FIRST_ROUND_EXTRA_MS, E66_ROUNDS_BUDGET_MS, runE66Rounds } from "@/lib/inbound-mail/durableE66Rounds"
import { claimInboundAnswers, finishInboundAnswers } from "@/lib/inbound-mail/inboundAnswerQueue"
import type { InboundEngineRunResult } from './edielMailboxPoller.part-1'
import { decideInboundEnvironmentGate } from "@/lib/ediel/inbound/environmentGate"
import { tenantDb } from "@/lib/supabase/tenantDb"
import { assertEdielTenantActor } from "@/lib/ediel/services/authorization"
import type { Database } from "@/supabase/database.types"
import { listEdielMessageEvents, listEdielTestRunMessages, listEdielMessagesByIds } from "@/lib/ediel/db"
import { isPlatformSharedMailbox, NO_ACTIVE_EDIEL_MAILBOX_ERROR, edielMailboxLeaseMs, envInt, listConfiguredEdielMailboxes, mailboxDebugItem, normalizeEnvironment, nowIso, selectDueEdielMailboxes } from './edielMailboxPoller.part-1'
import { ensureDiagnosticEdielMessagesForInboundEmails, listEdielMessageIdsForInboundEmails, listRecentParsedInboundEmailIds, listSplitPartEdielMessageIds, logInboundPollRun, mapWithConcurrency, pollEdielMailbox, processQueuedInboundProcessingJobs } from './edielMailboxPoller.part-2'

/** Messages other than E66 files are answered until this time. The rest of the run is left for the E66 files. */
const OTHER_ANSWERS_UNTIL_MS = 150_000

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
    reportDisabledTestMailbox?: boolean;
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
  // Every production run with an actor uses the steps, also one that a person starts.
  const durableScope = (input.resumeDurableE66 ?? environment === 'production') && businessRuntimeAllowed && environment && input.actorUserId
    ? { environment, actorUserId: input.actorUserId } : null;
  const requestRetryScope = input.resumeDurableE66RequestRetry && businessRuntimeAllowed && environment && input.actorUserId
    ? { environment, actorUserId: input.actorUserId } : null;
  const durableRuntime = durableScope ? await import("@/lib/inbound-mail/runDurableE66") : null;
  const startedAt = nowIso();
  const engineStarted = Date.now();
  const workerId = input.workerId ?? `inbound-mail-engine-${startedAt}`;
  const force = input.force ?? input.forcePoll ?? false;
  const markSeen = input.markSeen !== false;
  const sharedOnly = input.sharedOnly ?? (!input.companyId && !input.mailboxId);
  let testMailboxAbsent = false;
  const configuredMailboxes = await listConfiguredEdielMailboxes({
    companyId: input.companyId,
    environment,
    mailboxId: input.mailboxId,
    sharedOnly,
    ...(input.reportDisabledTestMailbox && input.allowMissingMailboxConfig && !force ? {
      onTestMailboxAbsent: () => { testMailboxAbsent = true },
    } : {}),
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
  // SV.11: innehåll till fel mottagare töms före hämtningen, så att brevet kan tas bort i samma körning.
  if (sharedOnly) {
    await eraseAnsweredWrongRecipientContent().catch((error: unknown) => {
      console.warn("[wrong-recipient-erasure] Innehållet kunde inte tas bort", error instanceof Error ? error.message : (error as { code?: string } | null)?.code);
    });
  }
  // Schemakörningen får 300 sekunder. Hämtningen får de första 90, övriga meddelanden besvaras före E66-filerna och inget nytt påbörjas efter 200.
  const scheduled = input.includeSeenRecent !== true && input.continueUnreadRun !== true;
  const results = await mapWithConcurrency(
    mailboxes,
    envInt("EDIEL_INBOUND_MAILBOX_CONCURRENCY", 3),
    (mailbox) => pollEdielMailbox({
      mailbox,
      actorUserId:input.actorUserId??null,
      workerId,
      maxMessages:
        input.messageLimitPerMailbox ??
        envInt("EDIEL_INBOUND_MESSAGE_LIMIT_PER_MAILBOX", scheduled ? 200 : 25),
      ...(scheduled ? { fetchUntil: engineStarted + 90_000 } : {}),
      markSeen,
      includeSeenRecent: input.includeSeenRecent,
      continueUnreadRun: input.continueUnreadRun,
      unreadProgressScope: input.unreadProgressScope,
      trackUids: input.includeSeenRecent !== true,
      recentDays: input.recentDays,
      forceLock: force,
    }),
  );

  // Ett jobb räknar ett försök redan när det reserveras. Schemakörningen reserverar därför få åt gången,
  // så att en avbruten körning inte lämnar många jobb reserverade utan att ha påbörjats.
  const processLimit = input.processLimit ?? envInt("EDIEL_INBOUND_PROCESS_LIMIT", 50);
  const processBatch = scheduled && input.processLimit === undefined ? Math.min(processLimit, 10) : processLimit;
  const processQueue = () => processQueuedInboundProcessingJobs({
    workerId,
    environment,
    limit: processBatch,
    actorUserId: input.actorUserId ?? null,
    ...(durableRuntime ? { completeE66Classification: durableRuntime.completeE66Classification } : {}),
    allowTestEnvironmentBusinessEffects: input.allowTestEnvironmentBusinessEffects === true,
  });
  const queueResult = await processQueue();
  // Hämtningen kan ge fler mejl än en omgång klarar. En full omgång följs av en till så länge tiden räcker.
  let jobs = queueResult.processed + queueResult.failed;
  while (scheduled && input.processLimit === undefined && jobs >= processBatch && Date.now() < engineStarted + 130_000) {
    const more = await processQueue();
    jobs = more.processed + more.failed;
    queueResult.processed += more.processed;
    queueResult.failed += more.failed;
    queueResult.recoveredAckOriginals = [...(queueResult.recoveredAckOriginals ?? []), ...(more.recoveredAckOriginals ?? [])];
  }
  const overdueTasks = await createInboundOverdueTasks();
  // T25, T05 och KQ7 för skickad Z03L prövas var för sig från styrkt mottagning.
  await watchZ03lDeadlines().catch((error: unknown) => {
    console.warn("[z03l-deadlines] Bevakningen kunde inte köras", error instanceof Error ? error.message : (error as { code?: string } | null)?.code);
  });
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
  const autoProcessErrors: string[] = [];
  const fetchedEdielMessageIds = input.createDiagnosticMessagesForUnresolved
    ? await ensureDiagnosticEdielMessagesForInboundEmails(
        diagnosticInboundEmailIds, history, (failure) => autoProcessErrors.push(failure),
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
  const splitPartIds = await listSplitPartEdielMessageIds(diagnosticInboundEmailIds);
  const edielMessageIds = [...new Set([...fetchedEdielMessageIds, ...splitPartIds, ...recoveredAckIds])];
  let autoProcessedEdielMessages = 0;
  const qualificationReviews: import("./runDurableE66").QualificationReviewCounts = {};
  let deferredE66Requests = 0;
  let e66RequestRetryStatus: InboundEngineRunResult["debug"]["e66RequestRetryStatus"];
  let polledE66RequestScope: import("@/lib/inbound-mail/e66RequestRetry").PolledE66RequestScope | undefined;
  // The database takes at most 100 mailboxes per call. An empty list is still one call.
  const mailboxGroups = Array.from({ length: Math.max(1, Math.ceil(configuredMailboxes.length / 100)) },
    (_, group) => configuredMailboxes.slice(group * 100, (group + 1) * 100).map((mailbox) => mailbox.id));
  if (requestRetryScope) {
    polledE66RequestScope = {
      environment: requestRetryScope.environment,
      mailboxIds: configuredMailboxes.map((mailbox) => mailbox.id),
    };
    try {
      const { runScheduledE66RequestRetry } = await import("@/lib/inbound-mail/runScheduledE66RequestRetry");
      for (const mailboxIds of mailboxGroups) {
        const status = await runScheduledE66RequestRetry({
          environment: requestRetryScope.environment,
          mailboxIds,
          actorUserId: requestRetryScope.actorUserId,
          companyId: input.companyId ?? null,
        });
        if (e66RequestRetryStatus === undefined || status !== "idle") e66RequestRetryStatus = status;
      }
    } catch {
      e66RequestRetryStatus = "error";
      autoProcessErrors.push("e66-request-retry: Kunde inte återuppta väntande begäran.");
    }
  }
  let legacyEdielMessageIds = edielMessageIds;
  let runRounds: (() => Promise<unknown>) | null = null;
  if (durableRuntime && durableScope) {
    const { e66StepsStopped, reportE66Stop } = await import("@/lib/inbound-mail/e66Steps");
    const stopped = e66StepsStopped();
    const e66Scope = {
      environment: durableScope.environment,
      actorUserId: durableScope.actorUserId,
      companyId: input.companyId ?? null,
    };
    const e66Scopes = mailboxGroups.map((mailboxIds) => ({ ...e66Scope, mailboxIds }));
    // A missing case must not hold up the replies of the other files.
    for (const scope of e66Scopes) await reportE66Stop(scope).catch((error: unknown) => {
      autoProcessErrors.push(`e66-stop: ${error instanceof Error ? error.message : "failed"}`);
    });
    const prepareWork = async () => {
      const work: Awaited<ReturnType<typeof durableRuntime.prepareDurableE66Work>> = { scopes: [], ownedSources: new Set() };
      for (const scope of e66Scopes) {
        const part = await durableRuntime.prepareDurableE66Work({ ...scope, sourceIds: edielMessageIds });
        work.scopes.push(...part.scopes);
        for (const id of part.ownedSources) work.ownedSources.add(id);
      }
      return work;
    };
    const work = await prepareWork();
    legacyEdielMessageIds = edielMessageIds.filter((id) => !work.ownedSources.has(id));
    // CONTRL has the shortest time limit and depends only on the syntax. Every
    // received file gets it before any file is decided or stored.
    const { queueDraftedE66Replies } = await import("@/lib/inbound-mail/queueDraftedE66Replies");
    // Arbete får starta i 200 + 20 s. En sista lagring kan ta 45 s (20270120673101).
    // Starta därefter inga fler svar eller köningar så att 35 s av körningens 300 s återstår för avslut.
    const e66WorkUntil = engineStarted + E66_ROUNDS_BUDGET_MS + E66_FIRST_ROUND_EXTRA_MS;
    const e66ReplyUntil = e66WorkUntil + 45_000;
    const queueReplies = async (contrlOnly: boolean) => {
      try {
        for (const scope of e66Scopes) autoProcessErrors.push(...await queueDraftedE66Replies(scope, contrlOnly, e66ReplyUntil));
      } catch (error) {
        autoProcessErrors.push(`e66-replies: ${describeAutoProcessError(error)}`);
      }
    };
    const { draftE66Contrls } = await import("@/lib/inbound-mail/draftE66Contrls");
    const draftContrls = async () => {
      try {
        for (const scope of e66Scopes) autoProcessErrors.push(...await draftE66Contrls(scope, e66ReplyUntil));
      } catch (error) {
        autoProcessErrors.push(`e66-contrl: ${describeAutoProcessError(error)}`);
      }
    };
    await draftContrls();
    await queueReplies(true);
    // One file per company and round, until nothing is left or the time is up.
    // The qualification only drafts replies. They are queued after each round,
    // also for a file that has no other work left.
    runRounds = async () => autoProcessErrors.push(...(await runE66Rounds({
      first: work.scopes,
      next: async () => stopped || !scheduled ? [] : (await prepareWork()).scopes,
      run: async (scope) => {
        let worked = false;
        const errors = await durableRuntime.runDurableE66Scope(scope, state => {
          qualificationReviews[state] = (qualificationReviews[state] ?? 0) + 1;
        }, stopped, () => { worked = true; }, () => Date.now() < e66WorkUntil);
        return { worked, errors };
      },
      // A run can hold more files than one batch of CONTRL.
      queueReplies: async () => {
        // A series that waits for a person still gets its reply within the time limit.
        if (!stopped) {
          try {
            const { draftWaitingE66Replies } = await import("@/lib/inbound-mail/draftWaitingE66Replies");
            for (const scope of e66Scopes) autoProcessErrors.push(...await draftWaitingE66Replies(scope, e66ReplyUntil));
          } catch (error) {
            autoProcessErrors.push(`e66-waiting: ${describeAutoProcessError(error)}`);
          }
        }
        await draftContrls();
        await queueReplies(stopped);
      },
      until: engineStarted + E66_ROUNDS_BUDGET_MS,
      concurrency: 4,
    })).errors);
  }
  // Every other message has a CONTRL within the same short time limit as the E66 files, whose CONTRL is already
  // queued. So the others come before the work on the E66 files, for all companies, and still leave time for it.
  const answers = scheduled && durableScope && !input.companyId && !input.mailboxId
    ? await claimInboundAnswers(durableScope.environment, legacyEdielMessageIds) : { sources: legacyEdielMessageIds, token: null };
  const answersUntil = Math.max(engineStarted + OTHER_ANSWERS_UNTIL_MS, Math.min(Date.now() + 40_000, engineStarted + E66_ROUNDS_BUDGET_MS));
  if (answers.sources.length > 0) {
    try {
      const { E66RequestDeferred } = await import("@/lib/inbound-mail/e66RequestRetry");
      const { processInboundEdielMessage } =
        await import("@/lib/ediel/flows/inboundProcessing");
      const { isInterruption } = await import("@/lib/ediel/core/interruptedAnswers");
      const processOne = async (edielMessageId: string) => {
          // Meddelandet är sparat och står först i nästa körning.
          if (scheduled && Date.now() >= answersUntil) return { edielMessageId, status: "postponed" as const };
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
            return { edielMessageId, status: "failed" as const, error: describeAutoProcessError(error), interrupted: isInterruption(error) };
          }
      };
      const processing = await mapWithConcurrency(
        answers.sources,
        // Each message can read three sources at once during the same-mail and actor checks.
        Math.min(2, envInt("EDIEL_INBOUND_MESSAGE_CONCURRENCY", 2)),
        processOne,
      );
      // An answer that was stopped by a time limit or a lock is made in a second run, one message at a time.
      for (const [index, item] of processing.entries())
        if ("interrupted" in item && item.interrupted) processing[index] = await processOne(item.edielMessageId);
      const done: string[] = [];
      let postponedAnswers = 0;
      for (const item of processing) {
        // Ett andra avbrott är fortfarande inget beslut. Låt nästa körning ta meddelandet även utan nya mejl.
        if (item.status !== "postponed" && !("interrupted" in item && item.interrupted)) done.push(item.edielMessageId);
        if (item.status === "failed") autoProcessErrors.push(`${item.edielMessageId}: ${item.error}`);
        else if (item.status === "deferred") deferredE66Requests += 1;
        else if (item.status === "postponed") postponedAnswers += 1;
        else autoProcessedEdielMessages += 1;
      }
      await finishInboundAnswers(answers, done);
      if (postponedAnswers > 0) console.info("[inbound-mail] Tiden tog slut. Resten behandlas nästa körning", { postponedAnswers });
    } catch (error) {
      autoProcessErrors.push(
        error instanceof Error
          ? error.message
          : "Kunde inte ladda inboundProcessing.",
      );
    }
  }
  const from = process.env.EDIEL_SMTP_FROM?.trim().toLowerCase();
  const replyBox = scheduled && environment && from && !input.companyId && !input.replayPlatformHistory
    ? configuredMailboxes.find(box => box.environment === environment && box.email_address?.trim().toLowerCase() === from)
    : undefined;
  // Kopior kan få tid även efter en lång svarskö, men aldrig använda de extra 20 s som första E66-turen har.
  const sameMailUntil = scheduled
    ? Math.min(engineStarted + E66_ROUNDS_BUDGET_MS, Math.max(answersUntil, Date.now() + 20_000))
    : Infinity;
  if (input.actorUserId && (replyBox || allInboundEmailMessageIds.length > 0) && Date.now() < sameMailUntil) {
    try {
      const { answerSameMail } = await import("@/lib/inbound-mail/answerSameMail");
      autoProcessErrors.push(...await answerSameMail(allInboundEmailMessageIds, input.actorUserId, sameMailUntil,
        replyBox && environment ? { mailboxId: replyBox.id, companyId: replyBox.company_id, environment } : undefined));
    } catch (error) {
      autoProcessErrors.push(`same-mail: ${describeAutoProcessError(error)}`);
    }
  }
  if (runRounds) await runRounds();
  let customerOperationJobs: { claimed: number; completed: number; needsReview: number; failed: number; errors: string[] } | null = null;
  // Kundjobb får inte ta tiden för sista E66-turen och avslutet. Kön har också en egen körning var femte minut.
  const claimUntil = scheduled ? engineStarted + E66_ROUNDS_BUDGET_MS : undefined;
  if (claimUntil === undefined || Date.now() < claimUntil) {
    try {
      const { processCustomerOperationJobs } = await import("@/lib/customer-operations/automation");
      customerOperationJobs = await processCustomerOperationJobs({
        workerId: `${workerId}:customer-operations`,
        limit: envInt("CUSTOMER_OPERATION_JOB_PROCESS_LIMIT", 20),
        claimUntil,
      });
    } catch (error) {
      autoProcessErrors.push(`customer-operations: ${describeAutoProcessError(error)}`);
    }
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
        configuredMailboxes.length === 0 && !testMailboxAbsent ? NO_ACTIVE_EDIEL_MAILBOX_ERROR : null,
      ...(testMailboxAbsent ? { mailboxStatus: "disabled" as const } : {}),
      autoProcessedEdielMessages,
      ...(answers.warning ? { answerQueueWarning: answers.warning } : {}),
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

type ManualSource = Pick<Database["public"]["Tables"]["inbound_email_messages"]["Row"],
  "id" | "company_id" | "mailbox_id" | "environment" | "imap_account_scope" | "imap_folder" |
  "imap_uid_validity" | "imap_uid">;

// The existing AGT action names the run explicitly. A caller cannot use this
// cursor as a general history search or as authority to select a tenant.
function manualAgtRun(scope: string | undefined, companyId: string): string {
  let tuple: unknown;
  try { tuple = JSON.parse(scope ?? ""); } catch { tuple = null; }
  if (!Array.isArray(tuple) || tuple.length !== 4 || tuple[0] !== "agt" || tuple[1] !== companyId ||
      typeof tuple[2] !== "string" || !tuple[2].trim()) throw new Error("Ogiltig AGT-körning.");
  return tuple[2];
}

// A manual pickup can store transport originals. Only the scheduled platform
// worker may claim jobs, resolve tenants or run business effects for the batch.
export async function syncCompanyEdielMailbox(input: {
  companyId: string; actorUserId: string; environment: string;
  mailboxId?: string | null; sharedOnly: boolean; force: boolean; limit: number;
  includeSeenRecent?: boolean; continueUnreadRun?: boolean;
  unreadProgressScope?: string; recentDays?: number;
}) {
  const { companyId, actorUserId, sharedOnly, mailboxId } = input;
  const environment = normalizeEnvironment(input.environment);
  if (!companyId.trim() || !actorUserId.trim() || actorUserId === "system" || !environment ||
      (mailboxId != null && !mailboxId.trim())) {
    throw new Error("Bolag, användare och giltig miljö krävs för brevlådesynk.");
  }
  const runId = input.continueUnreadRun ? manualAgtRun(input.unreadProgressScope, companyId) : null;
  if (runId && environment !== "test") throw new Error("AGT kräver testmiljö.");
  if (environment === "production") {
    await assertEdielTenantActor({ companyId, actorUserId, permission: "communication.write" });
  } else {
    await assertEdielTenantActor({ companyId, actorUserId,
      permissionAnyOf: ["communication.write", "ediel_testing.write", "ediel.send", "communication.send"] });
  }
  const boxes = await listConfiguredEdielMailboxes({
    companyId: sharedOnly ? null : companyId, environment, mailboxId, sharedOnly,
  });
  if (!boxes.length || boxes.some(box => !box.is_active || box.environment !== environment ||
      (mailboxId && box.id !== mailboxId) ||
      (sharedOnly ? !isPlatformSharedMailbox(box) : box.company_id !== companyId))) {
    throw new Error(NO_ACTIVE_EDIEL_MAILBOX_ERROR);
  }
  const { selected } = selectDueEdielMailboxes(boxes,
    { force: input.force, leaseMs: edielMailboxLeaseMs() }, envInt("EDIEL_INBOUND_MAILBOX_POLL_LIMIT", 10));
  const db = tenantDb(companyId);
  const readAssigned = async (verified: Set<string>) => {
    if (!verified.size) return [];
    const ids = await listEdielMessageIdsForInboundEmails([...verified]);
    const rows = await listEdielMessagesByIds(ids, { companyId });
    return rows.filter(row => ids.includes(row.id) && row.company_id === companyId &&
      row.inbound_email_message_id && verified.has(row.inbound_email_message_id) &&
      row.environment === environment && row.direction === "inbound" && row.status !== "cancelled" &&
      row.test_flag === (environment === "test" ? 1 : 0) &&
      row.tenant_resolution_status === "tenant_resolved" &&
      (!("resolved_company_id" in row) || row.resolved_company_id == null || row.resolved_company_id === companyId));
  };
  let incomplete = false;
  const batches = await mapWithConcurrency(selected, envInt("EDIEL_INBOUND_MAILBOX_CONCURRENCY", 3),
    async mailbox => {
      const originalsForMailbox = <Columns extends string>(columns: Columns) => {
        // Only a verified platform mailbox may also hold company-less transport originals.
        // The logical message still has to be assigned to this company in readAssigned.
        const shared = () => db.unscoped().from("inbound_email_messages").select(columns)
          .or(`company_id.is.null,${postgrestEq("company_id", companyId)}`);
        const query = sharedOnly ? shared()
          : db.from("inbound_email_messages").select(columns) as ReturnType<typeof shared>;
        return query.eq("environment", environment).eq("mailbox_id", mailbox.id);
      };
      const owned = (row: { company_id: string | null; mailbox_id: string | null; environment: string | null }) =>
        row.mailbox_id === mailbox.id && row.environment === environment &&
        (row.company_id === companyId || (sharedOnly && row.company_id === null));
      const resumed: Awaited<ReturnType<typeof readAssigned>> = [];
      const result = await pollEdielMailbox({
        mailbox, actorUserId: sharedOnly ? null : actorUserId, manualCompanyPickup: true,
        maxMessages: Number.isFinite(input.limit) ? Math.min(100, Math.max(1, Math.floor(input.limit))) : 10,
        forceLock: false, markSeen: false, trackUids: false,
        includeSeenRecent: input.includeSeenRecent, recentDays: input.recentDays,
        continueUnreadRun: input.continueUnreadRun,
        unreadProgressScope: JSON.stringify(["company", companyId, input.unreadProgressScope ?? null]),
        async resolveManualUids({ accountScope, folder, validity, uids }) {
          if (!runId) throw new Error("AGT-körning saknas.");
          const links = await listEdielTestRunMessages({ companyId, testRunId: runId });
          const linked = new Set(links.filter(link => link.company_id === companyId &&
            link.test_run_id === runId && link.expected_direction === "inbound").map(link => link.ediel_message_id));
          const pending = new Set(uids);
          for (let offset = 0; offset < uids.length; offset += 100) {
            const page = uids.slice(offset, offset + 100);
            const { data, error }: { data: ManualSource[] | null; error: unknown } = await originalsForMailbox(
              "id,company_id,mailbox_id,environment,imap_account_scope,imap_folder,imap_uid_validity,imap_uid",
            ).eq("imap_account_scope", accountScope).eq("imap_folder", folder)
              .eq("imap_uid_validity", validity).in("imap_uid", page);
            if (error) throw new Error("Kunde inte verifiera väntande original.");
            const sources = new Map<string, number>();
            const seen = new Set<number>();
            for (const row of data ?? []) {
              if (row.imap_uid == null || !page.includes(row.imap_uid) || seen.has(row.imap_uid) ||
                  row.mailbox_id !== mailbox.id || row.environment !== environment ||
                  row.imap_account_scope !== accountScope || row.imap_folder !== folder ||
                  row.imap_uid_validity !== validity) throw new Error("Motstridig transportidentitet.");
              seen.add(row.imap_uid);
              if (owned(row)) sources.set(row.id, row.imap_uid);
              else incomplete = true;
            }
            const assigned = await readAssigned(new Set(sources.keys()));
            // Keep each physical original until a later read proves the
            // attachment. Losing the lease or failing after return is retryable.
            // The AGT engine records its source event only after the entire
            // response plan. A saved inbound link can precede a failed draft.
            for (const source of assigned) {
              if (!linked.has(source.id) ||
                  (source.message_family !== "PRODAT" && source.message_family !== "UTILTS")) continue;
              const events = await listEdielMessageEvents(source.id, companyId);
              const completed = events.some(event => event.company_id === companyId &&
                event.ediel_message_id === source.id && event.event_type === "manual_note" &&
                event.event_status === "success" && event.payload?.agt === true &&
                event.payload.testRunId === runId && Array.isArray(event.payload.createdMessageIds) &&
                event.payload.createdMessageIds.length > 0 &&
                event.payload.createdMessageIds.every(id => typeof id === "string" && id.trim()));
              if (!completed) linked.delete(source.id);
            }
            const remaining = assigned.filter(row => !linked.has(row.id));
            const delivered = new Set(assigned.filter(row => linked.has(row.id)).map(row => row.inbound_email_message_id));
            const waiting = new Set(remaining.map(row => row.inbound_email_message_id));
            for (const [id, uid] of sources) {
              if (delivered.has(id) && !waiting.has(id)) pending.delete(uid);
              else if (!waiting.has(id)) incomplete = true;
            }
            if (seen.size !== page.length) incomplete = true;
            resumed.push(...remaining);
          }
          return [...pending];
        },
      });
      if (result.mailboxId !== mailbox.id || result.environment !== environment) {
        throw new Error("Brevlådans miljö eller identitet har ändrats.");
      }
      if (result.outcome !== "complete" || result.errors.length) incomplete = true;
      if (result.outcome !== "complete" && result.outcome !== "partial") return [];
      if (input.continueUnreadRun) return resumed;

      const originals = [...new Set([...result.inboundEmailMessageIds, ...result.dedupedInboundEmailMessageIds])];
      if (!originals.length) return [];
      const { data, error } = await originalsForMailbox("id,company_id,mailbox_id,environment").in("id", originals);
      if (error) throw new Error("Kunde inte verifiera brevlådans original.");
      return readAssigned(new Set((data ?? []).filter(row => originals.includes(row.id) && owned(row)).map(row => row.id)));
    });
  const messages = batches.flat();
  const configurationError = incomplete ? "Brevlådesynken väntar på plattformsbehandling eller ny hämtning." : null;
  return Object.assign(messages, { pollResult: { debug: { configurationError, errorsByMailbox: [] } } });
}
