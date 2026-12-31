import { checkTestStart, requiresTestSetup } from '@/lib/ediel/testing/testStart'
import { prepareDurableE66Work } from "@/lib/inbound-mail/runDurableE66"
import { listBusinessAckMessagesForSource } from '@/lib/ediel/inbound/businessAckMessages'
import { unstable_rethrow } from 'next/navigation'
import {resolveTgtReportingBuildContext} from '@/lib/ediel/testing/tgtReportingPermissionContext'
import {assertTgtReportingDraft} from '@/lib/ediel/testing/tgtReportingPermissionDraft'
import {resolveTgtDateEventRoute,resolveTgtDateEventBuildContext,dateEventRuntimeSuite} from '@/lib/ediel/testing/tgtDateEventContext'
import {assertTgtDateEventDraft} from '@/lib/ediel/testing/tgtDateEventSource'
import { buildTgtRegisterFactNotes } from '@/lib/ediel/testing/tgtRegisterFacts'
import { getEdielTgtTestDataForCase } from '@/lib/ediel/testing/tgtTestData'
import { requireCompanyScopedActionAccess } from '@/lib/admin/guards'
// Extracted from actions.ts; keep public imports on the facade module.

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { isPlatformAdminContext, requirePlatformAdminActionAccess } from "@/lib/admin/guards"
import { requireEdielCompanyWriteActionAccess, requireEdielCompanySendActionAccess, requireEdielSendActionAccess, requireEdielWriteActionAccess } from "@/lib/ediel/actionAccess"
import { getOperationalCompanyScope } from "@/lib/tenant/scope"
import { pollAndIngestEdielMailbox, sendQueuedEdielMessage } from "@/lib/ediel/orchestrator"



import { attachEdielMessageToTestRun, createEdielMessageEvent, getEdielMessageById, listEdielTestRuns, updateEdielTestRunStatus } from "@/lib/ediel/db"
import { isHeldDgiE66PendingApproval, withHeldDgiE66Claim } from "@/lib/ediel/services/heldDgiE66Reprocess"









import { registerEdielFile } from "@/lib/ediel/fileEngine"
import { instantMicros } from "@/lib/time/instantMicros"
import { eligibleTgtMessage, belongsToTgtStep, matchesExpectedStep, getEdielTgtTestCaseByCode } from "@/lib/ediel/testing/tgtRegistry"

import { buildEdielTgtDraft } from "@/lib/ediel/testing/tgtEdifact"
import {buildEdielTgtRegisteredCustomerEventDraft} from '@/lib/ediel/testing/tgtEdifact.part-4'
import {prepareTgtCustomerEventOriginal,prepareTgtCustomerLifeEventSource} from '@/lib/ediel/testing/tgtCustomerLifeEventSource'
import {assertEdielTenantActor} from '@/lib/ediel/services/authorization'
import { bindSourceQualifiedNegativeFixtureDraft, resolveSourceQualifiedNegativeFixtureDraft } from '@/lib/ediel/testing/negativeFixtureAuthority'
import {bindSourceQualifiedPositiveFixtureDraft,resolveSourceQualifiedPositiveFixtureDraft} from '@/lib/ediel/testing/positiveFixtureAuthority'
import {tgtCanonicalDraftRouteRequest} from '@/lib/ediel/testing/tgtCanonicalDraftRoute'
import {createCanonicalOutboundMessage} from '@/lib/ediel/core/kernel'
import { getEdielTgtDynamicTestDataForCase, upsertEdielTgtDynamicTestData } from "@/lib/ediel/testing/tgtTestDataStore"

import { validateAckPreflight } from "@/lib/ediel/core/ackPreflight"
import { validateL7PayloadPreflight } from "@/lib/ediel/testing/agtRunMetadata"



import { supabaseService } from "@/lib/supabase/service"



import { autoAttachImportedMessageToActiveTgtRun, createMockPortalMessageForNextStep, recordCompleteTgtRunsForMessage, runTgtAutopilotForRun } from "@/lib/ediel/testing/tgtAutopilot"

import { processInboundEdielMessage } from "@/lib/ediel/flows/inboundProcessing"
import { requireCompanyOperationalForWrites } from "@/lib/tenant/governance"
import { assertCompanyLiveEdielForOutbound } from "@/lib/tenant/liveAccess"
import { createEdielSupplierAgtOutboundCommand, createEdielSupplierAgtRun } from "@/lib/ediel/testing/agtEngine"

import { agtImportProfile } from "./agt/importProfile"
import { startEdielTestRun, startThroughGate } from "@/lib/ediel/testing/startTestRun"
import { getEdielSystemTestSettings, getEdielSystemTestRuntimeContext, requireEdielSystemTestRuntimeContext } from "@/lib/ediel/systemTestSettings"
import { isAgtSystemTestCase } from "@/lib/ediel/systemTestPackages"
import { syncActorTestingForMessage } from "@/lib/ediel/actorTestingEngine"


import type { EdielMessageRow } from "@/lib/ediel/types"

import { collectTestDataFileEntries, describeReceivedUploadFields, encodedUploadFilesText, formFileText, formFilesText, formNumber, formString, inferInboundTgtTestCaseCode, isAgtL7OutboundMessage, isTestOrCertificationEdielMessage, mergeUploadedFileResults, parseDirection, parseEdielTestRoleCode, parseEdielTestSuite, parseFileEngineMode, requireScopedEdielMessageForAction, requireScopedEdielTestRunForAction, revalidateEdiel, revalidateRelatedMessage } from './actions.part-1'

export async function deleteAllEdielMessagesAction(formData?: FormData) {
  const context = await requirePlatformAdminActionAccess();
  if (formData?.get("dryRun") !== "on" || formData.get("cleanupScope") !== "test_only") {
    throw new Error("Direktradering är spärrad. Använd beslutad gallring av meddelandeinnehåll.");
  }
  const { companyId } = await getOperationalCompanyScope(context.userId);
  if (!companyId) throw new Error("Välj bolag för att förhandsgranska testdata.");
  const { count, error } = await supabaseService.from("ediel_messages")
    .select("id", { count: "exact", head: true })
    .eq("company_id", companyId).eq("environment", "test").eq("test_flag", 1);
  if (error) throw error;
  if (typeof count !== "number") throw new Error("Antal testmeddelanden kunde inte fastställas.");
  const { error: logError } = await supabaseService.from("ediel_cleanup_runs").insert({
    company_id: companyId, environment: "test", scope: "test_only", dry_run: true,
    status: "dry_run", affected_count: count, actor_user_id: context.userId,
    filter: { source: "/admin/ediel/messages", test_only: true },
    reason: "Förhandsgranskning av testmeddelanden för valt bolag.",
    started_at: new Date().toISOString(), finished_at: new Date().toISOString(),
  });
  if (logError) throw logError;
  revalidateEdiel();
}

export async function sendEdielMessageAction(formData: FormData) {
  const context = await requireEdielSendActionAccess();
  const edielMessageId = formString(formData.get("edielMessageId"));
  if (!edielMessageId) throw new Error("edielMessageId saknas");

  const message = await requireScopedEdielMessageForAction(
    edielMessageId,
    context,
  );

  const messageCompanyId =
    typeof (message as unknown as { company_id?: unknown }).company_id ===
    "string"
      ? (message as unknown as { company_id: string }).company_id
      : null;

  try {
    if (message.direction === "outbound" && messageCompanyId) {
      await requireCompanyOperationalForWrites(messageCompanyId);

      if (!isTestOrCertificationEdielMessage(message)) {
        await assertCompanyLiveEdielForOutbound(messageCompanyId);
      }
    }

    if (isAgtL7OutboundMessage(message)) {
      const blockers = validateL7PayloadPreflight(message.raw_payload ?? "");

      await createEdielMessageEvent({
        actorUserId: context.userId,
        edielMessageId,
        eventType: "manual_note",
        eventStatus: blockers.length === 0 ? "success" : "error",
        message:
          blockers.length === 0
            ? "L7/Z09 preflight OK innan skick."
            : `L7/Z09 preflight blockerar skick: ${blockers.join(" | ")}`,
        payload: {
          phase: "send_preflight",
          agt: true,
          testCaseCode: "L7",
          issues: blockers,
        },
      });

      if (blockers.length > 0) {
        throw new Error(
          `L7/Z09 preflight blockerar skick: ${blockers.join(" | ")}`,
        );
      }
    }

    if (
      ["CONTRL", "APERAK", "UTILTS_ERR"].includes(
        String(message.message_family),
      )
    ) {
      if (!message.related_message_id) {
        throw new Error(
          "Kvittensen saknar kopplat källmeddelande och kan inte skickas säkert.",
        );
      }

      const sourceMessage = await getEdielMessageById(
        message.related_message_id,
        { companyId: messageCompanyId },
      );
      if (!sourceMessage)
        throw new Error("Källmeddelande för kvittensen hittades inte");

      const preflight = validateAckPreflight({
        ackMessage: message,
        sourceMessage,
      });

      await createEdielMessageEvent({
        actorUserId: context.userId,
        edielMessageId,
        eventType: "manual_note",
        eventStatus: preflight.ok ? "success" : "error",
        message: preflight.summary,
        payload: {
          phase: "send_preflight",
          issues: preflight.issues,
          sourceMessageId: sourceMessage.id,
        },
      });

      if (!preflight.ok) {
        throw new Error(preflight.summary);
      }
    }

    await sendQueuedEdielMessage({
      actorUserId: context.userId,
      edielMessageId,
    });

    if (messageCompanyId && message.environment === "test") {
      // The message is already sent. A later check of the test catches up if this fails.
      await recordCompleteTgtRunsForMessage({ actorUserId: context.userId, companyId: messageCompanyId, edielMessageId })
        .catch((evidenceError: unknown) => console.error("Could not update the test run after sending", { edielMessageId, evidenceError }));
    }

    await revalidateRelatedMessage(edielMessageId);
  } catch (error) {
    unstable_rethrow(error)
    const errorMessage = error instanceof Error ? error.message : String(error);

    try {
      await createEdielMessageEvent({
        actorUserId: context.userId,
        edielMessageId,
        eventType: "manual_note",
        eventStatus: "error",
        message: `Skick stoppades: ${errorMessage}`,
        payload: {
          phase: "send_action_error",
          messageFamily: message.message_family,
          messageCode: message.message_code,
          relatedMessageId: message.related_message_id ?? null,
          errorMessage,
        },
      });
    } catch (eventError) {
      console.error("Could not persist Ediel send error event", eventError);
    }

    console.error("Ediel send stopped", {
      edielMessageId,
      family: message.message_family,
      code: message.message_code,
      errorMessage,
    });

    revalidateEdiel(edielMessageId);
    await revalidateRelatedMessage(edielMessageId);

    // Surface the failure to the operator instead of silently redirecting —
    // the error event above keeps the full context on the message timeline.
    throw new Error(`Skicket stoppades: ${errorMessage}`);
  }

  redirect(`/admin/ediel/messages/${edielMessageId}`);
}

export async function pollMailboxAction(formData: FormData) {
  const context = await requireEdielWriteActionAccess();
  const scope = await getOperationalCompanyScope(context.userId);
  const requestedCompanyId = formString(formData.get("companyId"));
  const mailbox = formString(formData.get("mailbox"));
  const mailboxId =
    formString(formData.get("mailboxId")) ??
    formString(formData.get("mailbox_id"));
  const communicationRouteId = formString(formData.get("communicationRouteId"));
  const environment =
    formString(formData.get("environment")) === "production"
      ? "production"
      : formString(formData.get("environment")) === "test"
        ? "test"
        : null;
  const companyId = isPlatformAdminContext(context)
    ? (requestedCompanyId ?? scope.companyId)
    : scope.companyId;

  // A route id never selects the tenant: the poll runs for an explicit company.
  if (communicationRouteId && !companyId) {
    throw new Error(
      "Välj bolag för mailboximporten. Ett route-id räcker inte för att välja bolag.",
    );
  }
  if (!companyId) {
    throw new Error("Mailboximport måste köras mot ett valt bolag.");
  }

  await requireCompanyOperationalForWrites(companyId);
  const limitRaw = formString(formData.get("limit"));
  const limit = limitRaw ? Number(limitRaw) : 10;

  await pollAndIngestEdielMailbox({
    actorUserId: context.userId,
    mailbox,
    mailboxId,
    communicationRouteId,
    companyId,
    environment,
    force: true,
    sharedOnly: isPlatformAdminContext(context) && !mailboxId,
    limit: Number.isFinite(limit) && limit > 0 ? limit : 10,
  });

  revalidateEdiel();
}

export async function registerEdielFileAction(formData: FormData) {
  const context = await requireEdielWriteActionAccess();
  const scope = await getOperationalCompanyScope(context.userId);
  const requestedCompanyId = formString(formData.get("companyId"));
  const mode = parseFileEngineMode(formData.get("mode"));
  const systemTestActorRole =
    mode === "agt" ? "supplier" : formString(formData.get("actorRole"));
  const companyId = isPlatformAdminContext(context)
    ? (requestedCompanyId ?? scope.companyId)
    : scope.companyId;

  if ((mode === "tgt" || mode === "agt") && !companyId) {
    throw new Error(
      "Välj bolag innan systemtestfil importeras. TGT/AGT måste använda bolagets Ediel-ID från databasen.",
    );
  }

  if (companyId) {
    await requireCompanyOperationalForWrites(companyId);
  }

  const uploaded = await formFileText(formData.get("edielFile"));
  const pastedPayload = formString(formData.get("rawPayload"));
  const rawPayload = uploaded.text ?? pastedPayload;

  if (!rawPayload) {
    throw new Error("Ladda upp en fil eller klistra in EDIFACT/CSV-innehåll.");
  }

  const direction = parseDirection(formData.get("direction"));
  const agt = mode === "agt" && companyId ? await agtImportProfile(
    companyId, direction, rawPayload, formString(formData.get("agtTestCaseCode")), uploaded.fileName,
  ) : null;
  const systemTestContext = mode === "tgt"
    ? await requireEdielSystemTestRuntimeContext({ companyId, testSuite: "TGT", actorRole: systemTestActorRole })
    : agt?.runtime;

  const message = await registerEdielFile({
    actorUserId: context.userId,
    companyId,
    direction,
    mode,
    rawPayload,
    fileName: uploaded.fileName,
    mailbox: formString(formData.get("mailbox")) ?? "file-engine",
    mailboxMessageId: formString(formData.get("mailboxMessageId")),
    senderEmail: formString(formData.get("senderEmail")),
    receiverEmail: formString(formData.get("receiverEmail")),
    subject: formString(formData.get("subject")),
    ownActorEdielId: systemTestContext?.actorEdielId ?? null,
    ownActorName: systemTestContext?.actorName ?? null,
    testPortalEdielId: systemTestContext?.testPortalEdielId ?? null,
    testPortalName: systemTestContext?.testPortalName ?? null,
    testPortalEmail: systemTestContext?.testPortalEmail ?? null,
    testPortalReceiverSubAddress:
      systemTestContext?.defaultReceiverSubaddress ?? null,
    testPortalSenderSubAddress: systemTestContext?.senderSubaddress ?? null,
  });

  const createdMessage = await getEdielMessageById(message.id, { companyId });
  if (createdMessage) {
    if (mode === "tgt") {
      const testCompanyId = companyId;
      if (!testCompanyId) {
        throw new Error(
          "TGT-import saknar tenant efter registrering och kan inte kopplas till ett test-run.",
        );
      }
      const autoAttachResult = await autoAttachImportedMessageToActiveTgtRun({
        companyId: testCompanyId,
        edielMessage: createdMessage,
      });

      if (autoAttachResult) {
        await runTgtAutopilotForRun({
          actorUserId: context.userId,
          companyId: testCompanyId,
          testRunId: autoAttachResult.testRunId,
        });
      }
    }
  }

  if (mode === "agt") {
    if (!createdMessage || !agt || !agt.matches(createdMessage, message.id)) {
      throw Error("Det sparade AGT-meddelandet matchar inte importen.");
    }
    if (direction === "inbound") {
      try {
        const synced = await syncActorTestingForMessage({
          actorUserId: context.userId,
          edielMessage: createdMessage,
          explicitTestCaseCode: agt.testCase.testCaseCode,
          explicitTestRunId: formString(formData.get("testRunId")) ?? undefined,
          autoRespond: true,
          autoSend: false,
        });
        if (!synced || synced.companyId !== agt.runtime.companyId || synced.testKey !== agt.testCase.testCaseCode) {
          throw Error("Filen är sparad men kunde inte synkas. Kontrollera vald AGT-körning.");
        }
      } catch (cause) {
        try {
          await createEdielMessageEvent({
            actorUserId: context.userId,
            edielMessageId: createdMessage.id,
            eventCompanyId: agt.runtime.companyId,
            eventType: "manual_note",
            eventStatus: "warning",
            message: "Filen är sparad men aktörstestet kunde inte synkas. Kontrollera testkörningen.",
            payload: { actorTesting: true, testCaseCode: agt.testCase.testCaseCode },
          });
        } catch (auditError) {
          throw new Error("Filen är sparad men synkningen och varningsloggen misslyckades.", {
            cause: new AggregateError([cause, auditError]),
          });
        }
        throw new Error("Filen är sparad men kunde inte synkas. Kontrollera vald AGT-körning.", { cause });
      }
    }
  }

  await revalidateRelatedMessage(message.id);
  revalidateEdiel(message.id);
}

export async function createEdielAgtRunAction(formData: FormData) {
  const { context, companyId } = await requireEdielCompanyWriteActionAccess(formString(formData.get("companyId")));

  const testCaseCode = formString(formData.get("testCaseCode"));
  const suite = parseEdielTestSuite(formData.get("testSuite"));
  const actorName = formString(formData.get("actorName"));
  const actorEdielId = formString(formData.get("actorEdielId"));

  if (!testCaseCode) throw new Error("testCaseCode saknas");

  if (!companyId) throw new Error("Välj bolag innan AGT-körningen skapas");

  const testSuite = suite === "PRODAT" || suite === "UTILTS" ? suite : /^UL/i.test(testCaseCode) ? "UTILTS" : "PRODAT";
  await startThroughGate({ companyId, roleCode: "supplier", testSuite }, () => createEdielSupplierAgtRun({
    actorUserId: context.userId,
    companyId,
    testCaseCode,
    suite: suite === "PRODAT" || suite === "UTILTS" ? suite : null,
    actorName,
    actorEdielId,
  }));

  revalidateEdiel();
}

export async function createEdielAgtOutboundCommandAction(formData: FormData) {
  const access = await requireEdielCompanyWriteActionAccess(formString(formData.get("companyId")));
  const { context } = access;

  const testRunId = formString(formData.get("testRunId"));
  const testCaseCode = formString(formData.get("testCaseCode"));
  const actorName = formString(formData.get("actorName"));
  const actorEdielId = formString(formData.get("actorEdielId"));

  if (!testCaseCode) throw new Error("testCaseCode saknas");

  let companyId = access.companyId;
  if (testRunId && !formString(formData.get("companyId")) && isPlatformAdminContext(context)) {
    // Plattformens administratör får låta körningen avgöra bolaget.
    companyId = (await requireScopedEdielTestRunForAction(testRunId, context)).company_id;
  } else if (testRunId && companyId) {
    // Samma svar för en körning i ett annat bolag som för en som inte finns.
    const { data, error } = await supabaseService.from("ediel_test_runs").select("id")
      .eq("id", testRunId).eq("company_id", companyId).maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Testkörningen hittades inte i valt bolag.");
  }
  if (!companyId) throw new Error("Välj bolag innan AGT-meddelandet skapas");
  // Åtgärden skickar direkt. Då krävs sändbehörighet innan något skapas.
  await requireEdielCompanySendActionAccess(companyId);

  const message = await createEdielSupplierAgtOutboundCommand({
    actorUserId: context.userId,
    companyId,
    testRunId,
    testCaseCode,
    actorName,
    actorEdielId,
  });

  const sent = await sendQueuedEdielMessage({
    actorUserId: context.userId,
    edielMessageId: message.id,
  });

  await revalidateRelatedMessage(sent.id);
  revalidateEdiel(sent.id);
}

export const createEdielAgtOutboundDraftAction =
  createEdielAgtOutboundCommandAction;

export async function createEdielAgtResponsesForInboundAction(
  formData: FormData,
) {
  const context = await requireEdielWriteActionAccess();

  const sourceMessageId = formString(formData.get("sourceMessageId"));
  const testRunId = formString(formData.get("testRunId"));
  const testCaseCode = formString(formData.get("testCaseCode"));

  if (!sourceMessageId) throw new Error("sourceMessageId saknas");
  const sourceMessage = await requireScopedEdielMessageForAction(sourceMessageId, context);
  if (!sourceMessage.company_id) throw new Error("Källmeddelandet saknar tenantkoppling");

  if (!testRunId || !testCaseCode || !sourceMessage.raw_payload) {
    throw new Error("Välj AGT-körning, testfall och ett sparat original.");
  }
  await requireCompanyOperationalForWrites(sourceMessage.company_id);
  const profile = await agtImportProfile(sourceMessage.company_id, "inbound",
    sourceMessage.raw_payload, testCaseCode, null, "stored");
  if (!profile.matches(sourceMessage, sourceMessageId) || profile.testCase.direction !== "portal_to_actor" ||
      profile.testCase.messageFamily !== sourceMessage.message_family ||
      profile.testCase.messageCode !== sourceMessage.message_code) {
    throw new Error("Meddelandet matchar inte vald AGT-källa.");
  }
  // An explicit choice must still resolve to the current run. Never create
  // an unlinked response or dispatch mail from the manual draft action.
  const synced = await syncActorTestingForMessage({
    actorUserId: context.userId,
    edielMessage: sourceMessage,
    explicitTestCaseCode: profile.testCase.testCaseCode,
    explicitTestRunId: testRunId,
    autoRespond: true,
    autoSend: false,
  });
  if (!synced) throw new Error("Kontrollera vald AGT-körning och original.");

  await revalidateRelatedMessage(sourceMessageId);
  await Promise.all(synced.createdAckMessages.map((message) => revalidateRelatedMessage(message.id)));
  revalidateEdiel(sourceMessageId);
}

export async function createEdielTgtRunFromTemplateAction(formData: FormData) {
  const context = await requirePlatformAdminActionAccess();
  const testSuite = parseEdielTestSuite(formData.get("testSuite"));
  const roleCode = parseEdielTestRoleCode(formData.get("roleCode"));
  const testCaseCode = formString(formData.get("testCaseCode")) ?? "";
  const encryptionMode = formString(formData.get("encryptionMode")) === "smime" ? "smime" : "none";
  const setupPackage = formString(formData.get("setupPackage"));
  const runtimeTestSuite = formString(formData.get("runtimeTestSuite"));
  const isAgtRuntime = isAgtSystemTestCase({
    setupPackage,
    runtimeTestSuite,
    testCaseCode,
    roleCode,
    suite: testSuite,
  });
  const runtimeSuite = isAgtRuntime ? "AGT" : "TGT";
  const environmentType = formString(formData.get("environmentType")) ?? (isAgtRuntime ? "agt_test" : "tgt_test");
  const certificateEnvironment = formString(formData.get("certificateEnvironment")) ?? (isAgtRuntime ? "production" : "test");
  const transportEnvironment = formString(formData.get("transportEnvironment")) ?? (isAgtRuntime ? "production_smtp" : "test");
  const definition = getEdielTgtTestCaseByCode(
    testSuite,
    roleCode,
    testCaseCode,
  );
  const scope = await getOperationalCompanyScope(context.userId);
  const requestedCompanyId = formString(formData.get("companyId"));
  const companyId = requestedCompanyId ?? scope.companyId;

  if (!companyId) {
    throw new Error(
      "Välj bolag innan TGT/systemtest startas. Testet måste använda bolagets Ediel-ID från databasen.",
    );
  }

  await requireCompanyOperationalForWrites(companyId);
  const systemTestSettings = await getEdielSystemTestSettings({ companyId, testSuite: runtimeSuite,
    // AGT has one setting per message family and package.
    ...(isAgtRuntime ? { actorRole: roleCode, messageFamily: testSuite, environmentType } : {}) });
  const runtimeContext = await getEdielSystemTestRuntimeContext({ companyId, testSuite: runtimeSuite, actorRole: roleCode,
    ...(isAgtRuntime ? { messageFamily: testSuite, environmentType } : {}) });
  if (!runtimeContext) {
    const query = new URLSearchParams({ companyId, startStatus: "missing_test_profile" });
    redirect(`/admin/ediel/system-tests/cases/${encodeURIComponent(testCaseCode)}?${query}`);
  }

  if (!definition) {
    throw new Error(
      `Okänt TGT-testfall: ${testSuite}/${roleCode}/${testCaseCode}`,
    );
  }

  const startNote = await checkTestStart(definition.testCaseCode, companyId, formData)
  if (startNote === null || (requiresTestSetup(definition.testCaseCode) && (isAgtRuntime || environmentType !== "tgt_test"))) {
    const query = new URLSearchParams({ companyId, startStatus: "setup_required" })
    redirect(`/admin/ediel/system-tests/cases/${encodeURIComponent(definition.testCaseCode)}?${query}`)
  }

  const testRun = await startEdielTestRun({
    actorUserId: context.userId,
    companyId,
    testSuite: definition.suite,
    roleCode: definition.roleCode,
    testCaseCode: definition.testCaseCode,
    title: definition.title,
    approvalVersion: definition.approvalVersion,
    notes: [
      definition.purpose,
      ...(startNote ? [startNote] : []),
      `Testdata: ${definition.testDataHint}`,
      ...definition.notes,
      `Runtime suite: ${runtimeSuite}. Environment type: ${environmentType}.`,
      `Certificate environment: ${certificateEnvironment}. Transport environment: ${transportEnvironment}.`,
      isAgtRuntime
        ? "AGT: actor test uses production SMTP/certificate readiness while keeping AGT logical flow."
        : "Autopilot: första Gridex-fil skapas automatiskt om första steget ägs av Gridex.",
    ].join("\n"),
    status: "running",
    startedAt: new Date().toISOString(),
    actorRole: definition.roleCode,
    messageFamily: definition.suite,
    businessCode: definition.expectedSteps[0]?.code ?? null,
    encryptionMode,
    routeProfileId: systemTestSettings?.routeProfileId ?? null,
    environmentType,
    expectedFlow: definition.expectedSteps,
  });

  let autopilotResult: Awaited<ReturnType<typeof runTgtAutopilotForRun>>;
  try {
    autopilotResult = await runTgtAutopilotForRun({
      actorUserId: context.userId,
      companyId,
      testRunId: testRun.id,
    });
  } catch (error) {
    unstable_rethrow(error)
    const message = error instanceof Error ? error.message : String(error);
    await updateEdielTestRunStatus({
      actorUserId: context.userId,
      companyId,
      testRunId: testRun.id,
      status: "failed",
      failureReason: `Autopilot kunde inte skapa nästa steg automatiskt: ${message}`,
    });
    throw error;
  }

  const auditResult = await supabaseService
    .from("audit_logs")
    .insert({
      action: "ediel.tgt_run.started",
      entity_type: "ediel_test_run",
      entity_id: testRun.id,
      actor_user_id: context.userId,
      metadata: {
        testSuite: definition.suite,
        roleCode: definition.roleCode,
        testCaseCode: definition.testCaseCode,
        autopilot: autopilotResult,
      },
    });
  if (auditResult.error && auditResult.error.code !== "42P01" && auditResult.error.code !== "42703") {
    throw auditResult.error;
  }

  revalidateEdiel();
  revalidatePath("/admin/ediel/system-tests");
  revalidatePath(
    `/admin/ediel/system-tests/cases/${encodeURIComponent(definition.testCaseCode)}`,
  );
  redirect(
    `/admin/ediel/system-tests/cases/${encodeURIComponent(definition.testCaseCode)}`,
  );
}

export async function attachEdielMessageToTestRunAction(formData: FormData) {
  const context = await requireEdielWriteActionAccess();
  const testRunId = formString(formData.get("testRunId"));
  const edielMessageId = formString(formData.get("edielMessageId"));
  const stepNo = formNumber(formData.get("stepNo"));
  const expectedDirection = parseDirection(formData.get("expectedDirection"));
  const expectedFamily = formString(formData.get("expectedFamily"));
  const expectedCode = formString(formData.get("expectedCode"));

  if (!testRunId) throw new Error("testRunId saknas");
  if (!edielMessageId) throw new Error("Välj ett Ediel-meddelande att koppla");

  const run = await requireScopedEdielTestRunForAction(testRunId, context);
  const message = await requireScopedEdielMessageForAction(edielMessageId, context);
  if (message.company_id !== run.company_id) {
    throw new Error("Meddelande och testkörning tillhör olika tenants");
  }

  // AGT evidence must go through its original and run checks, never a
  // submitted step description. The shared TGT registry also lists AGT cases.
  const parsed = message.parsed_payload;
  if (run.id !== testRunId || message.id !== edielMessageId || run.environment !== "test" ||
      !("environment_type" in run) || run.environment_type !== "tgt_test" ||
      run.is_stale !== false || run.completed_at || !["draft", "running"].includes(run.status) ||
      isAgtSystemTestCase({ setupPackage: run.setup_package, roleCode: run.role_code,
        suite: run.test_suite, testCaseCode: run.test_case_code }) ||
      parsed?.agt === true || message.validation_report?.agt === true ||
      (parsed?.fileEngine as { mode?: unknown } | undefined)?.mode === "agt" ||
      message.validation_report?.fileEngineMode === "agt" ||
      String((parsed?.systemTest as { suite?: unknown } | undefined)?.suite).toUpperCase() === "AGT") {
    throw new Error("Manuell koppling kräver en aktiv TGT-körning och ett TGT-meddelande.");
  }
  // Multiple steps can use the same direction and family (e.g. 1.2.5
  // outbound PRODAT steps 1 and 4). Validate the selected step in place.
  const step = getEdielTgtTestCaseByCode(run.test_suite, run.role_code, run.test_case_code)
    ?.expectedSteps.find(candidate => candidate.stepNo === stepNo);
  const started = instantMicros(run.started_at ?? run.created_at);
  const observed = instantMicros(message.created_at);
  if (!step || started === null || observed === null || observed < started ||
      !eligibleTgtMessage(message, run.company_id) || !belongsToTgtStep(message, run, step) ||
      !matchesExpectedStep(message, step) || step.direction !== expectedDirection ||
      step.family !== expectedFamily || step.code !== expectedCode) {
    throw new Error("Meddelandet matchar inte valt TGT-steg.");
  }
  await requireCompanyOperationalForWrites(run.company_id);
  await attachEdielMessageToTestRun({
    companyId: run.company_id,
    testRunId,
    edielMessageId,
    stepNo: step.stepNo,
    expectedDirection: step.direction,
    expectedFamily: step.family,
    expectedCode: step.code,
  });

  await revalidateRelatedMessage(edielMessageId);
  revalidateEdiel();
}

export async function saveEdielTgtPortalTestDataAction(formData: FormData) {
  const context = await requireEdielWriteActionAccess();
  const testSuite = parseEdielTestSuite(formData.get("testSuite"));
  const roleCode = parseEdielTestRoleCode(formData.get("roleCode"));
  const testCaseCode = formString(formData.get("testCaseCode")) ?? "";
  const title = formString(formData.get("title"));
  const pastedText = formString(formData.get("rawText")) ?? "";
  const uploaded = await formFilesText(formData.getAll("testDataFile"));
  // Keep pasted text first when both text and files exist. This preserves the
  // visible order the admin copied from Edielportalen, while uploaded files can
  // fill missing fields through dedupe without changing sourceOrder.
  const rawText = [pastedText, uploaded.text].filter(Boolean).join("\n\n");

  if (!testCaseCode) throw new Error("testCaseCode saknas");
  if (!rawText) {
    throw new Error(
      "Klistra in testdata från Edielportalen eller ladda upp Excel/CSV innan du sparar.",
    );
  }

  await upsertEdielTgtDynamicTestData({
    suite: testSuite,
    roleCode,
    testCaseCode,
    title:
      uploaded.fileNames.length > 0
        ? `${title ?? `TGT ${testCaseCode}`} · ${uploaded.fileNames.join(", ")}`
        : title,
    rawText,
    actorUserId: context.userId,
  });

  revalidateEdiel();
}

export async function saveEdielInboundMessageTestDataAction(
  formData: FormData,
) {
  const context = await requireEdielWriteActionAccess();
  const sourceMessageId = formString(formData.get("sourceMessageId"));
  const testSuite = parseEdielTestSuite(formData.get("testSuite"));
  const roleCode = parseEdielTestRoleCode(formData.get("roleCode"));
  const title = formString(formData.get("title"));
  const pastedText = formString(formData.get("rawText")) ?? "";
  const nativeUploaded = await formFilesText(
    collectTestDataFileEntries(formData),
  );
  const encodedUploaded = await encodedUploadFilesText(
    formData.get("uploadedFilesJson"),
  );
  const uploaded = mergeUploadedFileResults(nativeUploaded, encodedUploaded);
  const uploadedText = [pastedText, uploaded.text]
    .filter(Boolean)
    .join("\n\n")
    .trim();

  if (!sourceMessageId) throw new Error("sourceMessageId saknas");
  if (!uploadedText) {
    throw new Error(
      `Klistra in testdata eller ladda upp Excel/CSV från Edielportalen. Servern tog emot: ${describeReceivedUploadFields(formData)}.`,
    );
  }

  const sourceMessage = await requireScopedEdielMessageForAction(
    sourceMessageId,
    context,
  );

  const testCaseCode = inferInboundTgtTestCaseCode({
    provided: formString(formData.get("testCaseCode")),
    title,
    rawText: uploadedText,
    fileNames: uploaded.fileNames,
    messageCode: sourceMessage.message_code,
  });
  if (!testCaseCode)
    throw new Error(
      "Kunde inte avgöra testfall från filnamn, rubrik eller meddelandekod. Ange testfall som override.",
    );

  const rawText = [
    `GRIDCORE_SOURCE_MESSAGE_ID:${sourceMessageId}`,
    `GRIDCORE_SOURCE_MESSAGE_CODE:${sourceMessage.message_code ?? ""}`,
    uploadedText,
  ].join("\n");

  const saved = await upsertEdielTgtDynamicTestData({
    suite: testSuite,
    roleCode,
    testCaseCode,
    title:
      uploaded.fileNames.length > 0
        ? `${title ?? `TGT ${testCaseCode}`} · ${uploaded.fileNames.join(", ")}`
        : title,
    rawText,
    actorUserId: context.userId,
  });

  await createEdielMessageEvent({
    actorUserId: context.userId,
    edielMessageId: sourceMessageId,
    eventType: "manual_note",
    eventStatus: "success",
    message: `TGT-testdata ${testCaseCode} sparad och kan användas av backendbeslutet för detta inbound-meddelande.`,
    payload: {
      testSuite,
      roleCode,
      testCaseCode,
      testDataId: saved.id,
      fileNames: uploaded.fileNames,
    },
  });

  revalidateEdiel(sourceMessageId);
}

export async function createEdielTgtDraftAction(formData: FormData) {
  const context = await requireEdielWriteActionAccess();
  const testSuite = parseEdielTestSuite(formData.get("testSuite"));
  const roleCode = parseEdielTestRoleCode(formData.get("roleCode"));
  const testCaseCode = formString(formData.get("testCaseCode")) ?? "";
  const stepNo = formNumber(formData.get("stepNo"));
  const testRunId = formString(formData.get("testRunId"));

  if (!stepNo) throw new Error("Välj vilket TGT-steg som ska genereras");

  let companyId = formString(formData.get("companyId"));
  const run=testRunId ? await requireScopedEdielTestRunForAction(testRunId,context) : null;
  if (run) {
    if ((companyId && companyId!==run.company_id) || run.role_code!==roleCode || run.test_case_code!==testCaseCode || run.test_suite!==testSuite) throw new Error('TGT_RUN_CONTEXT_MISMATCH');
    companyId=run.company_id;
  }
  if (!companyId) {
    const scope = await getOperationalCompanyScope(context.userId);
    companyId = scope.companyId;
  }
  if (!companyId) {
    throw new Error(
      "Välj bolag innan TGT-utkast skapas. Utkastet måste använda bolagets Ediel-ID från databasen.",
    );
  }
  await requireCompanyScopedActionAccess(companyId,{anyOf:['ediel_testing.write','communication.write']});
  await requireCompanyOperationalForWrites(companyId);
  const definition=getEdielTgtTestCaseByCode(testSuite,roleCode,testCaseCode);
  const step=definition?.expectedSteps.find(candidate=>candidate.stepNo===stepNo);
  if (!definition || !step || step.actor !== 'gridex') throw new Error('TGT_STEP_CONTEXT_INVALID');
  const systemTestContext = await requireEdielSystemTestRuntimeContext({
    companyId,
    testSuite: run?dateEventRuntimeSuite(run):"TGT",
    actorRole: roleCode,
    // ACKs use the selected case's source-family profile.
    messageFamily:definition.suite,
  });

  const importedTestData = await getEdielTgtDynamicTestDataForCase(
    testSuite,
    roleCode,
    testCaseCode,
  );

  const dateBuild=run && step?.family==='PRODAT' ? await resolveTgtDateEventBuildContext({run,stepNo,code:step.code,runtime:systemTestContext,
    testData:importedTestData ?? getEdielTgtTestDataForCase(testSuite,roleCode,testCaseCode)}) : undefined;
  const reportingBuild=run&&step.family==='PRODAT'&&step.code==='Z13'?await resolveTgtReportingBuildContext({run,stepNo,runtime:systemTestContext}):undefined;
  const registerFacts=reportingBuild?.facts??dateBuild?.facts;
  // Current tenant actor authority precedes any classified source read.
  if(run&&step.family==='PRODAT'&&step.code==='Z09')await assertEdielTenantActor({companyId,actorUserId:context.userId,permissionAnyOf:['communication.write','ediel_testing.write']});
  const classifiedOriginal=run?await prepareTgtCustomerEventOriginal({companyId,runId:run.id,stepNo,actorUserId:context.userId,family:step.family,code:step.code}):undefined;
  const buildParams = {
    actorUserId: context.userId,
    testSuite,
    roleCode,
    testCaseCode,
    stepNo,
    importedTestData:reportingBuild?.testData??importedTestData,
    registerFacts,dateEventContext:dateBuild?.context,reportingContext:reportingBuild?.context,
    testRunId:run?.id ?? null,
    systemTestContext,
  };
  const draft=classifiedOriginal?buildEdielTgtRegisteredCustomerEventDraft(buildParams,classifiedOriginal):buildEdielTgtDraft(buildParams);
  let deathStatusContext;
  if(classifiedOriginal&&run){
    const route=await resolveTgtDateEventRoute(run,step.code,systemTestContext);
    if(!route.communicationRouteId)throw Error('tgt_customer_event_actual_route_required');
    if(route.senderId!==draft.messageInput.senderEdielId||route.receiverId!==draft.messageInput.receiverEdielId
      ||route.senderSubaddress!==(draft.messageInput.senderSubAddress??null)||route.receiverSubaddress!==(draft.messageInput.receiverSubAddress??null)
      ||route.applicationReference!==draft.messageInput.applicationReference)throw Error('tgt_customer_event_original_route_mismatch');
    draft.messageInput.communicationRouteId=route.communicationRouteId;
    draft.messageInput.routeProfileId=route.routeProfileId;
    draft.messageInput.mailbox=route.mailbox;
    draft.messageInput.receiverEmail=route.receiverEmail;
    deathStatusContext=await prepareTgtCustomerLifeEventSource({draft,companyId,runId:run.id,stepNo,actorUserId:context.userId});
  }

  const blockingIssues = draft.validationIssues.filter(
    (issue) => issue.severity === "error",
  );
  if (blockingIssues.length > 0) {
    const qualification=run ? await resolveSourceQualifiedNegativeFixtureDraft({companyId,runId:run.id,stepNo,actorUserId:context.userId,
      rawPayload:draft.messageInput.rawPayload ?? '',diagnosticCodes:blockingIssues.map(issue=>issue.code)}) : null;
    if (!qualification) throw new Error(
      `TGT-utkastet är blockerat: ${blockingIssues
        .map((issue) => `${issue.title}: ${issue.description}`)
        .join(" | ")}`,
    );
    bindSourceQualifiedNegativeFixtureDraft(draft.messageInput,qualification);
    draft.messageInput.status='prepared';
    draft.messageInput.parsedPayload={...draft.messageInput.parsedPayload,readyForDownload:true,negativeFixtureEvidence:{registrationId:qualification.registrationId,originalFileSha256:qualification.originalFileSha256,expectedOutcome:'negative'}};
  } else if (draft.messageInput.messageFamily==='PRODAT'||draft.messageInput.messageFamily==='UTILTS') {
    const qualification=run?await resolveSourceQualifiedPositiveFixtureDraft({companyId,runId:run.id,stepNo,actorUserId:context.userId,
      rawPayload:draft.messageInput.rawPayload??'',diagnosticCodes:[]}):null;
    if(!qualification)throw new Error('ediel_positive_fixture_original_required');
    bindSourceQualifiedPositiveFixtureDraft(draft.messageInput,qualification);
  }

  assertTgtDateEventDraft(draft.messageInput,dateBuild?.context);
  assertTgtReportingDraft(draft.messageInput,reportingBuild?.context);
  const message = await createCanonicalOutboundMessage({actorUserId:context.userId,requestType:tgtCanonicalDraftRouteRequest(draft.messageInput),baseInput:draft.messageInput,reportingContext:reportingBuild?.context,dateEventContext:dateBuild?.context,deathStatusContext});

  if (testRunId) {
    await attachEdielMessageToTestRun({
      companyId,
      testRunId,
      edielMessageId: message.id,
      stepNo: draft.step.stepNo,
      expectedDirection: draft.step.direction,
      expectedFamily: draft.step.family,
      expectedCode: draft.step.code,
    });
  }

  await revalidateRelatedMessage(message.id);
  revalidateEdiel(message.id);
}

/** An explicit operator assertion attached to this authorized test run. This
 * stores evidence only: no status promotion, message creation or market send. */
export async function saveEdielTgtRegisterFactsAction(formData:FormData) {
  const context=await requireEdielWriteActionAccess();
  const testRunId=formString(formData.get('testRunId'));
  const stepNo=formNumber(formData.get('stepNo'));
  if (!testRunId || !stepNo) throw new Error('PRODAT_REGISTER_SOURCE_EVIDENCE_INVALID');
  const run=await requireScopedEdielTestRunForAction(testRunId,context);
  await requireCompanyScopedActionAccess(run.company_id, {
    anyOf: ['ediel_testing.write', 'communication.write'],
  });
  await requireCompanyOperationalForWrites(run.company_id);
  const step=getEdielTgtTestCaseByCode(run.test_suite,run.role_code,run.test_case_code)?.expectedSteps.find(candidate=>candidate.stepNo===stepNo);
  if (!step || step.actor!=='gridex' || step.family!=='PRODAT' || !['Z01','Z02','Z03','Z04','Z05','Z06','Z08','Z09','Z10'].includes(step.code)) throw new Error('PRODAT_REGISTER_SOURCE_EVIDENCE_INVALID');
  const raw=formString(formData.get('registerFacts'));
  const sourceNote=formString(formData.get('sourceNote'));
  if (!raw || raw.length>32768 || !sourceNote) throw new Error('PRODAT_REGISTER_SOURCE_EVIDENCE_INVALID');
  const facts:unknown=JSON.parse(raw);
  const imported=await getEdielTgtDynamicTestDataForCase(run.test_suite,run.role_code,run.test_case_code);
  const dateEventRoute=facts && typeof facts==='object' && 'dateEventObjects' in facts
    ? await resolveTgtDateEventRoute(run,step.code,await requireEdielSystemTestRuntimeContext({companyId:run.company_id,testSuite:dateEventRuntimeSuite(run),actorRole:run.role_code,messageFamily:'PRODAT'})):undefined;
  const notes=buildTgtRegisterFactNotes({run,stepNo,code:step.code,actorId:context.userId,sourceNote,facts,dateEventRoute,
    testData:imported ?? getEdielTgtTestDataForCase(run.test_suite,run.role_code,run.test_case_code)});
  const {data,error}=await supabaseService.from('ediel_test_runs').update({notes,updated_by:context.userId})
    .eq('company_id',run.company_id).eq('id',run.id).eq('updated_at',run.updated_at).select('id').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('PRODAT_REGISTER_FACTS_CONCURRENT_UPDATE');
  revalidateEdiel();
}

export async function runEdielTgtAutopilotAction(formData: FormData) {
  const context = await requireEdielWriteActionAccess();
  const testRunId = formString(formData.get("testRunId"));

  if (!testRunId) throw new Error("testRunId saknas");

  const run = await requireScopedEdielTestRunForAction(testRunId, context);
  await runTgtAutopilotForRun({
    actorUserId: context.userId,
    companyId: run.company_id,
    testRunId,
  });

  revalidateEdiel();
}

export async function createMockPortalMessageForNextTgtStepAction(
  formData: FormData,
) {
  const context = await requireEdielWriteActionAccess();
  const testRunId = formString(formData.get("testRunId"));

  if (!testRunId) throw new Error("testRunId saknas");

  const run = await requireScopedEdielTestRunForAction(testRunId, context);
  const result = await createMockPortalMessageForNextStep({
    actorUserId: context.userId,
    companyId: run.company_id,
    testRunId,
  });

  await revalidateRelatedMessage(result.messageId);
  revalidateEdiel(result.messageId);
}

export async function markEdielTgtRunStatusAction(formData: FormData) {
  const context = await requireEdielWriteActionAccess();
  const testRunId = formString(formData.get("testRunId"));
  const statusRaw = formString(formData.get("status"));
  const failureReason = formString(formData.get("failureReason"));

  if (!testRunId) throw new Error("testRunId saknas");
  if (
    statusRaw !== "running" &&
    statusRaw !== "failed" &&
    statusRaw !== "cancelled"
  ) {
    throw new Error("Ogiltig TGT-status");
  }

  const run = await requireScopedEdielTestRunForAction(testRunId, context);
  await updateEdielTestRunStatus({
    actorUserId: context.userId,
    companyId: run.company_id,
    testRunId,
    status: statusRaw,
    failureReason,
    completedAt:
      statusRaw === "failed" ||
      statusRaw === "cancelled"
        ? new Date().toISOString()
        : null,
  });

  revalidateEdiel();
}

export async function archiveEdielTgtRunAction(formData: FormData) {
  const context = await requireEdielWriteActionAccess();
  const testRunId = formString(formData.get("testRunId"));
  const reason =
    formString(formData.get("reason")) ?? "Arkiverad från TGT workbench.";

  if (!testRunId) throw new Error("testRunId saknas");

  const run = await requireScopedEdielTestRunForAction(testRunId, context);
  await updateEdielTestRunStatus({
    actorUserId: context.userId,
    companyId: run.company_id,
    testRunId,
    status: "cancelled",
    failureReason: reason,
    completedAt: new Date().toISOString(),
  });

  revalidateEdiel();
}

export async function archiveOlderEdielTgtRunsForCaseAction(
  formData: FormData,
) {
  const context = await requireEdielWriteActionAccess();
  const keepTestRunId = formString(formData.get("keepTestRunId"));
  const testSuite = parseEdielTestSuite(formData.get("testSuite"));
  const roleCode = parseEdielTestRoleCode(formData.get("roleCode"));
  const testCaseCode = formString(formData.get("testCaseCode"));

  if (!keepTestRunId) throw new Error("keepTestRunId saknas");
  if (!testCaseCode) throw new Error("testCaseCode saknas");

  const keepRun = await requireScopedEdielTestRunForAction(keepTestRunId, context);
  const runs = await listEdielTestRuns({ scope: "tenant", companyId: keepRun.company_id });
  const sameCaseRuns = runs.filter(
    (run) =>
      run.id !== keepTestRunId &&
      run.status !== "cancelled" &&
      run.test_suite === testSuite &&
      run.role_code === roleCode &&
      run.test_case_code === testCaseCode,
  );

  await Promise.all(
    sameCaseRuns.map((run) =>
      updateEdielTestRunStatus({
        actorUserId: context.userId,
        companyId: keepRun.company_id,
        testRunId: run.id,
        status: "cancelled",
        failureReason: `Arkiverad automatiskt från TGT workbench. Nyare/vald run behölls: ${keepTestRunId}.`,
        completedAt: new Date().toISOString(),
      }),
    ),
  );

  revalidateEdiel();
}

export function isActiveEdielAckMessage(message: EdielMessageRow): boolean {
  const status = String(message.status ?? "").toLowerCase();
  return !["cancelled", "failed", "error", "rejected"].includes(status);
}

export function isUtiltsErrAckMessage(message: EdielMessageRow): boolean {
  return (
    String(message.message_family) === "UTILTS_ERR" ||
    (String(message.message_family) === "UTILTS" &&
      String(message.message_code ?? "").toUpperCase() === "ERR")
  );
}

export function isOperationalAckMessage(message: EdielMessageRow): boolean {
  return (
    String(message.message_family) === "CONTRL" ||
    String(message.message_family) === "APERAK" ||
    isUtiltsErrAckMessage(message)
  );
}

async function hasDurableE66Owner(message: EdielMessageRow, actorUserId: string): Promise<boolean> {
  if (message.message_family !== "UTILTS" || message.message_code !== "E66" ||
      !message.company_id || !message.inbound_email_message_id) return false;

  const { data, error } = await supabaseService
    .from("inbound_email_messages")
    .select("mailbox_id")
    .eq("id", message.inbound_email_message_id)
    .eq("company_id", message.company_id)
    .eq("environment", message.environment)
    .maybeSingle();
  if (error) throw error;
  if (!data?.mailbox_id) return false;

  const { ownedSources } = await prepareDurableE66Work({
    actorUserId,
    companyId: message.company_id,
    environment: message.environment,
    mailboxIds: [data.mailbox_id],
    sourceIds: [message.id],
  });
  return ownedSources.has(message.id);
}

export async function recalculateInboundAckAction(formData: FormData) {
  const context = await requireEdielWriteActionAccess();
  const edielMessageId = formString(formData.get("edielMessageId"));

  if (!edielMessageId) throw new Error("edielMessageId saknas");

  const sourceMessage = await requireScopedEdielMessageForAction(
    edielMessageId,
    context,
  );

  if (sourceMessage.direction !== "inbound") {
    throw new Error("ACK kan bara räknas om från inbound-meddelanden.");
  }
  if (String(sourceMessage.message_standard) === "email") {
    throw new Error("Raden är ett mejl som mottagningen inte kunde läsa in, inte ett Ediel-meddelande. Det finns ingen kvittens att räkna om.");
  }

  // M-06: en hållen DGI-E66 räknas bara om under samma per-meddelande-claim som ombearbetningen
  // efter uppdragsbeslutet, och bara om den fortfarande hålls när claimet är taget.
  if (sourceMessage.company_id && isHeldDgiE66PendingApproval(sourceMessage)) {
    const companyId = sourceMessage.company_id;
    const claim = await withHeldDgiE66Claim({ companyId, messageId: edielMessageId, run: async () => {
      const current = await requireScopedEdielMessageForAction(edielMessageId, context);
      if (current.company_id !== companyId || !isHeldDgiE66PendingApproval(current)) return "already_settled" as const;
      await rerunInboundRuntimeDecision(context, edielMessageId, current);
      return "recalculated" as const;
    } });
    if (claim.claimed && claim.value === "recalculated") return;
    await createEdielMessageEvent({
      actorUserId: context.userId,
      edielMessageId,
      eventType: "manual_note",
      eventStatus: "info",
      message: claim.claimed
        ? "Omräkningen kördes inte: den hållna DGI-E66 har redan bearbetats om efter beslut om uppdraget (M-06)."
        : "Omräkningen kördes inte: den hållna DGI-E66 bearbetas redan om efter beslut om uppdraget (M-06).",
      payload: {
        recalculationAction: "rerun_inbound_runtime_decision",
        phase: claim.claimed ? "dgi_e66_assignment_decision_reprocess_already_settled" : "dgi_e66_assignment_decision_reprocess_in_progress",
      },
    });
    await revalidateRelatedMessage(edielMessageId);
    revalidateEdiel(edielMessageId);
    return;
  }

  await rerunInboundRuntimeDecision(context, edielMessageId, sourceMessage);
}

async function rerunInboundRuntimeDecision(
  context: Awaited<ReturnType<typeof requireEdielWriteActionAccess>>,
  edielMessageId: string,
  sourceMessage: Awaited<ReturnType<typeof requireScopedEdielMessageForAction>>,
): Promise<void> {
  const scope = {
    sourceMessageId: edielMessageId,
    companyId: sourceMessage.company_id ?? context.companyId,
    environment: sourceMessage.environment,
    actorUserId: context.userId,
  };
  const previousAckMessageIds = (await listBusinessAckMessagesForSource(scope))
    .map((message) => message.id);
  let currentAckMessageIds: string[];
  let durableOwner = false;
  try {
    durableOwner = await hasDurableE66Owner(sourceMessage, context.userId);
    if (!durableOwner) {
      // The runtime retains a qualified ACK or creates a new one through its owner.
      await processInboundEdielMessage({
        actorUserId: context.userId,
        edielMessageId,
      });
    }
    currentAckMessageIds = (await listBusinessAckMessagesForSource(scope))
      .map((message) => message.id);
  } catch (error) {
    await createEdielMessageEvent({
      actorUserId: context.userId,
      edielMessageId,
      eventType: "manual_note",
      eventStatus: "warning",
      message: "Omräkningens utfall kunde inte bekräftas. Kontrollera kvittensstatus före omtag.",
      payload: {
        recalculationAction: "rerun_inbound_runtime_decision",
        result: "unconfirmed",
        previousAckMessageIds,
      },
    }).catch(() => {
      console.warn("ediel_ack_recalculation_audit_failed", { edielMessageId });
    });
    throw error;
  }

  await createEdielMessageEvent({
    actorUserId: context.userId,
    edielMessageId,
    eventType: "manual_note",
    eventStatus: "info",
    message: durableOwner
      ? "Det skyddade E66-originalet hanteras av den ordinarie arbetskön. Kvittensstatus lästes om."
      : "Inbound ACK/routing kördes på nytt. Kvittensens leveransstatus följer utkorgen.",
    payload: {
      recalculationAction: "rerun_inbound_runtime_decision",
      result: durableOwner ? "durable_owner_retained" : "runtime_completed",
      previousAckMessageIds,
      currentAckMessageIds,
    },
  });

  await revalidateRelatedMessage(edielMessageId);
  revalidateEdiel(edielMessageId);
}
