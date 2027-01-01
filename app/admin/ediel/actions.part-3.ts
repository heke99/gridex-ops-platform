import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { listBusinessAckMessagesForSource } from '@/lib/ediel/inbound/businessAckMessages'
import {assertIncomingProdatEnergyProductReview,operatorEnergyProductAperakDecision} from '@/lib/ediel/prodat/prodatEnergyProduct'
// Extracted from actions.ts; keep public imports on the facade module.
import { resolveCertifiedUtiltsAckPlan, verifyUtiltsTestRunForAckOverride } from '@/lib/ediel/rulebook/utiltsAckPolicy'



import { requireEdielSendActionAccess, requireEdielWriteActionAccess } from "@/lib/ediel/actionAccess"

import { createAckDraftForMessage } from "@/lib/ediel/orchestrator"
import type { AckFamily, AckOutcome, EdielAperakApplicationError } from "@/lib/ediel/ack"
import { utiltsTgtReplyCase, utiltsTransactionAckReferencesForSource } from "@/lib/ediel/ack"

import { createEdielMessageEvent } from "@/lib/ediel/db"


import { runUtiltsRuntimeForMessage, serializeUtiltsRuntimeUtiltsErrMessageText } from "@/lib/ediel/utiltsEngine"











import { resolveRecommendedAckForInboundMessage } from "@/lib/ediel/testing/ackDecisionEngine"
import { validateAckPreflight } from "@/lib/ediel/core/ackPreflight"



import {assertPriorPermissionContext,type PriorPermissionContext as ProdatPermissionContext} from '@/lib/ediel/prodat/prodatPriorPermissionFlow'
import { loadPriorPermissionFlow } from "@/lib/ediel/prodat/loadPriorPermissionFlow"
import { supabaseService } from "@/lib/supabase/service"
import { validateProdatPermissionMessage } from "@/lib/ediel/testing/prodatPermissionEngine"
import { attachAperakErrorDetailsToMessage, resolveAndStoreProdatAperakErrors } from "@/lib/ediel/testing/aperakErrorRuleRegistry"


import { processEdielOperationalMessage } from "@/lib/ediel/operationalBridge"
import { utiltsReplyAttempt } from "@/lib/ediel/utilts/utiltsReplyAfterStore"
import { isHeldDgiE66PendingApproval, noteHeldDgiE66StillPendingFromFinalDecision, withHeldDgiE66Claim } from "@/lib/ediel/services/heldDgiE66Reprocess"









import { createSafeMasterdataProposalForMessage } from "@/lib/ediel/operationalVerification"

import type { EdielMessageRow, EdielTestRoleCode, EdielTestSuite } from "@/lib/ediel/types"

import { collectAperakApplicationErrors, formString, isPostgresUniqueViolation, parseEdielTestRoleCode, parseEdielTestSuite, requireScopedEdielMessageForAction, resolveTgtTestDataForAckAction, revalidateEdiel, revalidateRelatedMessage } from './actions.part-1'
import { isActiveEdielAckMessage, isOperationalAckMessage, isUtiltsErrAckMessage } from './actions.part-2'
import { assertNoExistingAckForSource } from './actions.part-4'

export type EdielOperationalMessageActionResult =
  | { status: "processed" }
  | { status: "manual_review_required" }
  | { status: "application_reply_exists"; existingAckMessageIds: string[] }
  | { status: "reply_failed_after_store"; reason: string; storedMeterValueCount: number; billingUnderlayId: string | null }
  | { status: "reprocess_in_progress" }
  | { status: "already_settled" };

// Form entry point: the result is for callers and tests; a form action resolves to void.
export async function processEdielOperationalMessageAction(formData: FormData): Promise<void> {
  await runEdielOperationalMessageAction(formData);
}

export async function runEdielOperationalMessageAction(formData: FormData): Promise<EdielOperationalMessageActionResult> {
  const context = await requireEdielWriteActionAccess();
  const edielMessageId = formString(formData.get("edielMessageId"));

  if (!edielMessageId) throw new Error("edielMessageId saknas");

  const sourceMessage = await requireScopedEdielMessageForAction(
    edielMessageId,
    context,
  );

  if (sourceMessage.direction !== "inbound") {
    throw new Error(
      "Engine kan bara skapa TGT-svar från ett inbound-meddelande.",
    );
  }

  // M-06: en DGI-E66 som hålls i väntan på uppdragets godkännande bearbetas bara under samma
  // per-meddelande-claim som den schemalagda ombearbetningen efter uppdragsbeslutet, så att de
  // aldrig bearbetar samma E66 samtidigt (ingen dubbel UTILTS-ERR E50).
  if (sourceMessage.company_id && isHeldDgiE66PendingApproval(sourceMessage)) {
    const claim = await withHeldDgiE66Claim({
      companyId: sourceMessage.company_id,
      messageId: edielMessageId,
      run: async (): Promise<EdielOperationalMessageActionResult> => {
        // Läs om under claimet (bolagsbundet): en schemalagd ombearbetning kan just ha besvarat E66.
        const current = await requireScopedEdielMessageForAction(edielMessageId, context);
        if (current.company_id !== sourceMessage.company_id || !isHeldDgiE66PendingApproval(current)) return { status: "already_settled" };
        return runOperationalMessageEngine(context, edielMessageId, current, true);
      },
    });
    if (claim.claimed) {
      if (claim.value.status === "already_settled") {
        await createEdielMessageEvent({
          actorUserId: context.userId,
          edielMessageId,
          eventType: "manual_note",
          eventStatus: "info",
          message: "Engine kördes inte: den hållna DGI-E66 har redan bearbetats om efter beslut om uppdraget (M-06).",
          payload: { phase: "dgi_e66_assignment_decision_reprocess_already_settled" },
        });
        revalidateEdiel(edielMessageId);
      }
      return claim.value;
    }
    await createEdielMessageEvent({
      actorUserId: context.userId,
      edielMessageId,
      eventType: "manual_note",
      eventStatus: "info",
      message:
        "Engine kördes inte: den hållna DGI-E66 bearbetas redan om efter beslut om uppdraget (M-06).",
      payload: { phase: "dgi_e66_assignment_decision_reprocess_in_progress" },
    });
    revalidateEdiel(edielMessageId);
    return { status: "reprocess_in_progress" };
  }

  return runOperationalMessageEngine(context, edielMessageId, sourceMessage);
}

async function runOperationalMessageEngine(
  context: Awaited<ReturnType<typeof requireEdielWriteActionAccess>>,
  edielMessageId: string,
  sourceMessage: Awaited<ReturnType<typeof requireScopedEdielMessageForAction>>,
  heldClaim = false,
): Promise<EdielOperationalMessageActionResult> {
  const existingAckMessages = await listBusinessAckMessagesForSource({
    sourceMessageId: edielMessageId, companyId: sourceMessage.company_id ?? context.companyId, environment: sourceMessage.environment, actorUserId: context.userId,
  });
  const activeAckMessages = existingAckMessages.filter(
    (message) =>
      isActiveEdielAckMessage(message) && isOperationalAckMessage(message),
  );

  const activeApplicationResponses = activeAckMessages.filter(
    (message) =>
      String(message.message_family) === "APERAK" ||
      isUtiltsErrAckMessage(message),
  );

  if (activeApplicationResponses.length > 0) {
    await createEdielMessageEvent({
      actorUserId: context.userId,
      edielMessageId,
      eventType: "manual_note",
      eventStatus: "info",
      message:
        "Engine kördes inte: det finns redan APERAK/UTILTS-ERR kopplat till detta inbound-meddelande. Skicka befintligt svar eller rensa fel testkoppling först.",
      payload: {
        phase: "utilts_tgt_application_response_duplicate_guard",
        existingAckMessageIds: activeApplicationResponses.map(
          (message) => message.id,
        ),
        existingAckFamilies: activeApplicationResponses.map((message) => ({
          id: message.id,
          family: message.message_family,
          code: message.message_code,
          status: message.status,
        })),
      },
    });

    await revalidateRelatedMessage(edielMessageId);
    revalidateEdiel(edielMessageId);
    return { status: "application_reply_exists", existingAckMessageIds: activeApplicationResponses.map((message) => message.id) };
  }

  if (
    activeAckMessages.some(
      (message) => String(message.message_family) === "CONTRL",
    )
  ) {
    await createEdielMessageEvent({
      actorUserId: context.userId,
      edielMessageId,
      eventType: "manual_note",
      eventStatus: "info",
      message:
        "CONTRL finns redan och applikationssvar saknas. Motorn bedömer källan på nytt enligt ordinarie regler.",
      payload: {
        phase: "utilts_tgt_missing_application_response_recovery",
        existingAckMessageIds: activeAckMessages.map((message) => message.id),
      },
    });
  }

  let needsReview = false;
  const replyAttempt = utiltsReplyAttempt(edielMessageId);
  try {
    const processed = await replyAttempt.run(() => processEdielOperationalMessage({
      actorUserId: context.userId,
      edielMessageId,
    }));
    needsReview = sourceMessage.message_family === "UTILTS" &&
      ["S01", "S02", "S03", "S04", "S05", "S08", "E31", "E66"].includes(sourceMessage.message_code ?? "") &&
      processed.kind !== "unsupported" && processed.processed === false;
    // Steg 8 (PR-F): read this invocation's final decision instead of evaluating again.
    if (heldClaim && sourceMessage.company_id) await noteHeldDgiE66StillPendingFromFinalDecision({ companyId: sourceMessage.company_id, actorUserId: context.userId, edielMessageId, result: processed,
      phase: "dgi_e66_engine_action_still_pending" });
  } catch (error) {
    // F107: the flow stored values and only the application reply failed. The
    // flow already recorded that durably on the source; report it instead of an
    // opaque 500. A failure before any store still throws unchanged.
    const storedWithoutReply = replyAttempt.summary(error);
    if (!storedWithoutReply) throw error;
    await revalidateRelatedMessage(edielMessageId);
    revalidateEdiel(edielMessageId);
    return storedWithoutReply;
  }

  await revalidateRelatedMessage(edielMessageId);
  revalidateEdiel(edielMessageId);
  return { status: needsReview ? "manual_review_required" : "processed" };
}

export type BackendProdatAperakDecision = {
  outcome: AckOutcome;
  applicationErrors: EdielAperakApplicationError[] | null;
  backendRuleKeys: string[];
  backendIssueCount: number;
  backendUnmappedRuleKeys: string[];
  selectedTgtCaseCode: string | null;
};

export type UtiltsErrMessageTextParams = {
  sourceMessage: EdielMessageRow;
  messageText?: string | null;
  relatedAcks?: readonly EdielMessageRow[];
  testSuite?: EdielTestSuite | null;
  roleCode?: EdielTestRoleCode | null;
  testCaseCode?: string | null;
};

export async function resolveUtiltsErrMessageTextForAckAction(
  params: UtiltsErrMessageTextParams,
): Promise<string | null> {
  if (String(params.sourceMessage.message_family) !== "UTILTS") {
    return params.messageText ?? null;
  }

  const runtime = runUtiltsRuntimeForMessage(params.sourceMessage);
  const ackPlan = await resolveCertifiedUtiltsAckPlan({
    runtime,
    message: params.sourceMessage,
    testCaseCode: params.testCaseCode ?? null,
  });
  if (ackPlan.shouldSendUtiltsErr && ackPlan.utiltsErrCodes.length > 0) {
    return serializeUtiltsRuntimeUtiltsErrMessageText(ackPlan);
  }

  const tgtResolution = await resolveTgtTestDataForAckAction({
    message: params.sourceMessage,
    testSuite: params.testSuite ?? null,
    roleCode: params.roleCode ?? null,
    requestedTestCaseCode: params.testCaseCode ?? null,
  });

  const recommendation = resolveRecommendedAckForInboundMessage({
    message: params.sourceMessage,
    relatedAcks: params.relatedAcks ?? [],
    tgtTestData: tgtResolution.testData,
  });

  if (recommendation.action?.ackFamily === "UTILTS_ERR") {
    return (
      recommendation.action.messageText ??
      params.messageText ??
      "UTILTS process- eller funktionsfel"
    );
  }

  return params.messageText ?? null;
}

export function edielIlikeLiteral(value: string): string {
  return value.replace(/[%_]/g, (match) => `\\${match}`);
}

export function uniqueNonEmpty(values: Array<string | null | undefined>): string[] {
  return Array.from(
    new Set(values.map((value) => String(value ?? "").trim()).filter(Boolean)),
  );
}

export async function resolveProdatPermissionContextForAck(
  message: EdielMessageRow,
): Promise<ProdatPermissionContext | null> {
  return loadPriorPermissionFlow(message, supabaseService);
}

export async function resolveBackendAperakDecision(params: {
  actorUserId: string;
  sourceMessage: EdielMessageRow;
  testSuite?: EdielTestSuite | null;
  roleCode?: EdielTestRoleCode | null;
  testCaseCode?: string | null;
  fallbackOutcome?: AckOutcome | null;
  fallbackApplicationErrors?: EdielAperakApplicationError[] | null;
  /** Operatören har avgjort ett hållet energiproduktfel (506): kvittera ur regelns vidFel. */
  operatorEnergyProductDecision?: boolean;
}): Promise<BackendProdatAperakDecision> {
  const fallbackOutcome = params.fallbackOutcome ?? "positive";

  if (params.sourceMessage.message_family === "UTILTS") {
    const runtime = runUtiltsRuntimeForMessage(params.sourceMessage);
    const ackPlan = await resolveCertifiedUtiltsAckPlan({
      runtime,
      message: params.sourceMessage,
      testCaseCode: params.testCaseCode ?? null,
    });

    if (ackPlan.shouldSendUtiltsErr) {
      const codes =
        serializeUtiltsRuntimeUtiltsErrMessageText(ackPlan) ||
        "UTILTS_ERR";

      await createEdielMessageEvent({
        actorUserId: params.actorUserId,
        edielMessageId: params.sourceMessage.id,
        eventType: "manual_note",
        eventStatus: "warning",
        message:
          "APERAK blockerad: UTILTS-runtime kräver UTILTS-ERR för funktions-/processfel.",
        payload: {
          selectedFamily: "UTILTS_ERR",
          utiltsErrCodes: ackPlan.utiltsErrCodes,
          utiltsErrDetails: ackPlan.utiltsErrDetails,
          runtimeClassification: runtime.validation.classification,
          validationIssues: runtime.validation.issues.map((issue) => ({
            code: issue.code,
            kind: issue.kind,
            severity: issue.severity,
            title: issue.title,
            utiltsErrCode: issue.utiltsErrCode ?? null,
            referenceNumber: issue.referenceNumber ?? null,
          })),
        },
      });

      throw new Error(
        `UTILTS funktions-/processfel ska besvaras med UTILTS-ERR (${codes}), inte APERAK. Använd rekommenderat svar eller välj UTILTS_ERR.`,
      );
    }

    const tgtResolution = await resolveTgtTestDataForAckAction({
      message: params.sourceMessage,
      testSuite: params.testSuite ?? null,
      roleCode: params.roleCode ?? null,
      requestedTestCaseCode: params.testCaseCode ?? null,
    });
    const utiltsRecommendation = resolveRecommendedAckForInboundMessage({
      message: params.sourceMessage,
      relatedAcks: [],
      tgtTestData: tgtResolution.testData,
    });

    if (utiltsRecommendation.action?.ackFamily === "UTILTS_ERR") {
      const codes = utiltsRecommendation.action.messageText ?? "UTILTS_ERR";

      await createEdielMessageEvent({
        actorUserId: params.actorUserId,
        edielMessageId: params.sourceMessage.id,
        eventType: "manual_note",
        eventStatus: "warning",
        message:
          "APERAK blockerad: UTILTS-beslutet kräver UTILTS-ERR för funktions-/processfel.",
        payload: {
          selectedFamily: "UTILTS_ERR",
          utiltsErrCodes: codes,
          matchedRule: utiltsRecommendation.matchedRule,
          selectedTgtCaseCode: tgtResolution.selectedRow?.testCaseCode ?? null,
          runtimeClassification: runtime.validation.classification,
        },
      });

      throw new Error(
        `UTILTS funktions-/processfel ska besvaras med UTILTS-ERR (${codes}), inte APERAK. Använd rekommenderat svar eller välj UTILTS_ERR.`,
      );
    }

    if (
      ackPlan.shouldSendAperak &&
      ackPlan.aperakOutcome === "negative"
    ) {
      return {
        outcome: "negative",
        applicationErrors: ackPlan.aperakApplicationErrors.map(
          (error) => ({
            ercCode: error.ercCode,
            fieldCode: error.fieldCode ?? null,
            text: error.text,
            referenceQualifier: error.referenceQualifier ?? null,
            referenceNumber: error.referenceNumber ?? null,
            lineItemReference: error.lineItemReference ?? null,
          }),
        ),
        backendRuleKeys: runtime.validation.issues
          .filter(
            (issue) =>
              issue.severity === "error" && issue.kind === "application",
          )
          .map((issue) => issue.code),
        backendIssueCount: runtime.validation.issues.length,
        backendUnmappedRuleKeys: [],
        selectedTgtCaseCode: null,
      };
    }

    if (
      ackPlan.shouldSendAperak &&
      ackPlan.aperakOutcome === "positive"
    ) {
      return {
        outcome: "positive",
        applicationErrors: null,
        backendRuleKeys: [],
        backendIssueCount: runtime.validation.issues.length,
        backendUnmappedRuleKeys: [],
        selectedTgtCaseCode: null,
      };
    }

    return {
      outcome: fallbackOutcome,
      applicationErrors: params.fallbackApplicationErrors ?? null,
      backendRuleKeys: [],
      backendIssueCount: runtime.validation.issues.length,
      backendUnmappedRuleKeys: [],
      selectedTgtCaseCode: null,
    };
  }

  if (params.sourceMessage.message_family !== "PRODAT") {
    return {
      outcome: fallbackOutcome,
      applicationErrors: params.fallbackApplicationErrors ?? null,
      backendRuleKeys: [],
      backendIssueCount: 0,
      backendUnmappedRuleKeys: [],
      selectedTgtCaseCode: null,
    };
  }

  if (!params.roleCode) {
    throw new Error("Aktörsroll saknas för TGT/APERAK-beslutet.");
  }

  // Assess selected wire fields before prior lookup, TGT selection or events.
  const permissionFields = validateProdatPermissionMessage({ message: params.sourceMessage, ackFamily: "APERAK" });
  try { assertIncomingProdatEnergyProductReview(params.sourceMessage.raw_payload); } catch(error) {
    // E-A903-KODER: hållningen före TGT gäller, men operatörens beslut slutar alltid i en
    // negativ APERAK byggd ur regelns vidFel (PRODAT-MOTT-506-SAKNAS / -FEL).
    if (params.operatorEnergyProductDecision && error instanceof Error && error.message === 'PRODAT_ENERGY_PRODUCT_ACK_REVIEW_REQUIRED') {
      const decided = operatorEnergyProductAperakDecision(params.sourceMessage.raw_payload);
      const applicationErrors = decided.map(item => item.error);
      if (applicationErrors.length) return {
        outcome: "negative", applicationErrors,
        backendRuleKeys: decided.map(item => item.ruleId),
        backendIssueCount: applicationErrors.length, backendUnmappedRuleKeys: [], selectedTgtCaseCode: null,
      };
    }
    throw Object.assign(error instanceof Error ? error : new Error(String(error)), {selectedFieldAssessment:permissionFields.selectedFieldAssessment});
  }

  const tgtResolution = await resolveTgtTestDataForAckAction({
    message: params.sourceMessage,
    testSuite: params.testSuite ?? "PRODAT",
    roleCode: params.roleCode,
    requestedTestCaseCode: params.testCaseCode ?? null,
  });

  const permissionContext = await resolveProdatPermissionContextForAck(
    params.sourceMessage,
  ).catch((error: unknown) => {
    // Unavailable history remains internal; retain independently assessed fields.
    throw Object.assign(error instanceof Error ? error : new Error(String(error)), {
      permissionFieldAssessment: permissionFields.fieldAssessment,
      selectedFieldAssessment: permissionFields.selectedFieldAssessment,
    });
  });
  const permissionDecision = validateProdatPermissionMessage({
    message: params.sourceMessage,
    testData: tgtResolution.testData,
  });

  try {
    assertPriorPermissionContext(params.sourceMessage, permissionContext, permissionFields.fieldAssessment);
  } catch(error) {
    throw Object.assign(error instanceof Error ? error : new Error(String(error)), {selectedFieldAssessment:permissionFields.selectedFieldAssessment});
  }

  if (permissionDecision.handled) {
    // TGT 8.2.1 requires wire evidence even when the ordinary permission fields pass.
    const checkReportStart = params.sourceMessage.environment === "test" &&
      params.sourceMessage.direction === "inbound" && params.sourceMessage.message_code === "Z14" &&
      params.roleCode === "esco" && (params.testSuite ?? "PRODAT") === "PRODAT" &&
      tgtResolution.testData?.suite === "PRODAT" && tgtResolution.testData.roleCode === "esco" &&
      permissionDecision.selectedTgtCaseCode === "8.2.1";
    let backendIssueCount = permissionDecision.issues.length;
    if (checkReportStart || permissionFields.selectedFieldAssessment?.applicationErrors.length) {
      const selectedResolution = await resolveAndStoreProdatAperakErrors({message:params.sourceMessage,testData:tgtResolution.testData});
      if (selectedResolution.unmappedIssues.length || (checkReportStart && !selectedResolution.errors.length)) throw new Error("PRODAT_SELECTED_ACK_REVIEW_REQUIRED");
      if (checkReportStart) backendIssueCount = selectedResolution.issueCount;
      permissionDecision.applicationErrors=selectedResolution.errors;
      permissionDecision.matchedRuleKeys=selectedResolution.matchedRuleKeys;
      permissionDecision.outcome="negative";
    }
    await createEdielMessageEvent({
      actorUserId: params.actorUserId,
      edielMessageId: params.sourceMessage.id,
      eventType: "manual_note",
      eventStatus:
        permissionDecision.outcome === "negative" ? "warning" : "success",
      message:
        permissionDecision.outcome === "negative"
          ? "PRODAT permission-engine valde negativ APERAK för Z14/Z15."
          : "PRODAT permission-engine valde positiv APERAK för tillståndsflödet.",
      payload: {
        selectedTgtCaseCode:
          permissionDecision.selectedTgtCaseCode ??
          tgtResolution.selectedRow?.testCaseCode ??
          null,
        outcome: permissionDecision.outcome,
        issues: permissionDecision.issues,
        permissionFieldAssessment: permissionDecision.fieldAssessment,
        backendRuleKeys: permissionDecision.matchedRuleKeys,
        permissionContext,
      },
    });

    return {
      outcome: permissionDecision.outcome,
      applicationErrors:
        permissionDecision.applicationErrors.length > 0
          ? permissionDecision.applicationErrors
          : null,
      backendRuleKeys: permissionDecision.matchedRuleKeys,
      backendIssueCount,
      backendUnmappedRuleKeys: [],
      selectedTgtCaseCode:
        permissionDecision.selectedTgtCaseCode ??
        tgtResolution.selectedRow?.testCaseCode ??
        null,
    };
  }

  const resolved = await resolveAndStoreProdatAperakErrors({
    message: params.sourceMessage,
    testData: tgtResolution.testData,
  });

  const backendUnmappedRuleKeys = resolved.unmappedIssues.map(
    (issue) => issue.ruleKey,
  );

  if (resolved.unmappedIssues.length > 0) {
    await createEdielMessageEvent({
      actorUserId: params.actorUserId,
      edielMessageId: params.sourceMessage.id,
      eventType: "manual_note",
      eventStatus: "error",
      message:
        "Negativ APERAK stoppad: backend saknar APERAK-regel för ett eller flera valideringsfel.",
      payload: {
        unmappedIssues: resolved.unmappedIssues,
        issueCount: resolved.issueCount,
        selectedTgtCaseCode: tgtResolution.selectedRow?.testCaseCode ?? null,
      },
    });

    throw new Error(
      `Negativ APERAK stoppad: saknar backendregel för ${backendUnmappedRuleKeys.join(", ")}.`,
    );
  }

  if (resolved.errors.length > 0) {
    return {
      outcome: "negative",
      applicationErrors: resolved.errors,
      backendRuleKeys: resolved.matchedRuleKeys,
      backendIssueCount: resolved.issueCount,
      backendUnmappedRuleKeys,
      selectedTgtCaseCode: tgtResolution.selectedRow?.testCaseCode ?? null,
    };
  }

  return {
    outcome: "positive",
    applicationErrors: null,
    backendRuleKeys: [],
    backendIssueCount: resolved.issueCount,
    backendUnmappedRuleKeys,
    selectedTgtCaseCode: tgtResolution.selectedRow?.testCaseCode ?? null,
  };
}

export async function createSafeMasterdataProposalAction(formData: FormData) {
  const context = await requireEdielWriteActionAccess();
  const edielMessageId = formString(formData.get("edielMessageId"));

  if (!edielMessageId) throw new Error("edielMessageId saknas");
  await requireScopedEdielMessageForAction(edielMessageId, context);

  await createSafeMasterdataProposalForMessage({
    actorUserId: context.userId,
    edielMessageId,
  });

  await revalidateRelatedMessage(edielMessageId);
  revalidateEdiel(edielMessageId);
}

export async function createAckDraftAction(formData: FormData) {
  const context = await requireEdielWriteActionAccess();
  const sourceMessageId = formString(formData.get("sourceMessageId"));
  const ackType = formString(formData.get("ackType")) as AckFamily | null;
  const outcome =
    (formString(formData.get("outcome")) as AckOutcome | null) ?? "positive";
  const messageText = formString(formData.get("messageText"));
  const applicationErrors = collectAperakApplicationErrors(formData);
  const testSuite = parseEdielTestSuite(formData.get("testSuite"));
  const roleCode = parseEdielTestRoleCode(formData.get("roleCode"));
  const testCaseCode = formString(formData.get("testCaseCode"));

  if (!sourceMessageId) throw new Error("sourceMessageId saknas");
  if (!ackType || !["CONTRL", "APERAK", "UTILTS_ERR"].includes(ackType)) {
    throw new Error("Ogiltig ackType");
  }

  const sourceMessage = await requireScopedEdielMessageForAction(
    sourceMessageId,
    context,
  );

  const backendDecision =
    ackType === "APERAK"
      ? await resolveBackendAperakDecision({
          actorUserId: context.userId,
          sourceMessage,
          testSuite,
          roleCode,
          testCaseCode,
          fallbackOutcome: outcome,
          fallbackApplicationErrors: applicationErrors,
          operatorEnergyProductDecision: formData.get("operatorEnergyProductDecision") === "true",
        })
      : null;

  const finalOutcome = backendDecision?.outcome ?? outcome;
  const finalApplicationErrors =
    ackType === "APERAK"
      ? (backendDecision?.applicationErrors ?? applicationErrors)
      : null;

  try {
    const ackMessage = await createAckDraftForMessage({
      actorUserId: context.userId,
      sourceMessageId,
      ackFamily: ackType,
      outcome: ackType === "UTILTS_ERR" ? undefined : finalOutcome,
      messageText:
        finalApplicationErrors && finalApplicationErrors.length > 0
          ? finalApplicationErrors
              .map(
                (error) => `${error.fieldCode ?? error.ercCode}: ${error.text}`,
              )
              .join(" | ")
          : ackType === "UTILTS_ERR"
            ? await resolveUtiltsErrMessageTextForAckAction({
                sourceMessage,
                messageText,
                testSuite,
                roleCode,
                testCaseCode,
              })
            : messageText,
      applicationErrors: finalApplicationErrors,
    });

    if (
      ackType === "APERAK" &&
      backendDecision &&
      backendDecision.backendRuleKeys.length > 0
    ) {
      await attachAperakErrorDetailsToMessage({
        sourceMessageId,
        aperakMessageId: ackMessage.id,
      });
    }

    await createEdielMessageEvent({
      actorUserId: context.userId,
      edielMessageId: ackMessage.id,
      eventType: "manual_note",
      eventStatus: "success",
      message: `${ackType}-utkast skapades via backendbeslut.`,
      payload: {
        sourceMessageId,
        ackType,
        requestedOutcome: outcome,
        finalOutcome,
        selectedTgtCaseCode: backendDecision?.selectedTgtCaseCode ?? null,
        backendRuleKeys: backendDecision?.backendRuleKeys ?? [],
        backendIssueCount: backendDecision?.backendIssueCount ?? 0,
        backendUnmappedRuleKeys: backendDecision?.backendUnmappedRuleKeys ?? [],
        applicationErrors: finalApplicationErrors,
      },
    });

    revalidateEdiel(sourceMessageId);
    await revalidateRelatedMessage(ackMessage.id);
  } catch (error) {
    if (!isPostgresUniqueViolation(error)) throw error;

    await createEdielMessageEvent({
      actorUserId: context.userId,
      edielMessageId: sourceMessageId,
      eventType: "manual_note",
      eventStatus: "warning",
      message:
        ackType +
        " finns redan för detta källmeddelande. Inget nytt utkast skapades.",
      payload: {
        reason: "duplicate_ack_unique_constraint",
        ackType,
        outcome: finalOutcome,
      },
    });

    revalidateEdiel(sourceMessageId);
  }
}

export async function createAndSendRecommendedAckAction(formData: FormData) {
  const context = await requireEdielSendActionAccess();
  const sourceMessageId = formString(formData.get("sourceMessageId"));
  const testSuite = parseEdielTestSuite(formData.get("testSuite"));
  const roleCode = parseEdielTestRoleCode(formData.get("roleCode"));
  const testCaseCode = formString(formData.get("testCaseCode"));

  if (!sourceMessageId) throw new Error("sourceMessageId saknas");

  const sourceMessage = await requireScopedEdielMessageForAction(
    sourceMessageId,
    context,
  );

  if (sourceMessage.message_family === "PRODAT") validateProdatPermissionMessage({message:sourceMessage});
  const relatedAcks = await listBusinessAckMessagesForSource({
    sourceMessageId, companyId: sourceMessage.company_id ?? context.companyId, environment: sourceMessage.environment, actorUserId: context.userId,
  });
  const tgtResolution = await resolveTgtTestDataForAckAction({
    message: sourceMessage,
    testSuite,
    roleCode,
    requestedTestCaseCode: testCaseCode,
  });
  const tgtTestData = tgtResolution.testData;

  const recommendation = resolveRecommendedAckForInboundMessage({
    message: sourceMessage,
    relatedAcks,
    tgtTestData,
  });

  if (!recommendation.action) {
    throw new Error(`${recommendation.title}: ${recommendation.description}`);
  }

  let backendResolvedAperakErrors: EdielAperakApplicationError[] | null = null;
  let backendRuleKeys: string[] = [];
  let backendIssueCount = 0;
  let backendUnmappedRuleKeys: string[] = [];
  let finalOutcome = recommendation.action.outcome;

  if (recommendation.action.ackFamily === "APERAK") {
    const backendDecision = await resolveBackendAperakDecision({
      actorUserId: context.userId,
      sourceMessage,
      testSuite,
      roleCode,
      testCaseCode,
      fallbackOutcome: recommendation.action.outcome ?? "positive",
      fallbackApplicationErrors:
        recommendation.action.applicationErrors ?? null,
    });

    backendResolvedAperakErrors = backendDecision.applicationErrors ?? [];
    backendRuleKeys = backendDecision.backendRuleKeys;
    backendIssueCount = backendDecision.backendIssueCount;
    backendUnmappedRuleKeys = backendDecision.backendUnmappedRuleKeys;
    finalOutcome = backendDecision.outcome;
  }

  await assertNoExistingAckForSource({
    actorUserId: context.userId,
    sourceMessageId,
    ackFamily: recommendation.action.ackFamily,
    preset: recommendation.title,
    companyId: sourceMessage.company_id ?? context.companyId,
    environment: sourceMessage.environment,
  });

  const finalApplicationErrors =
    recommendation.action.ackFamily === "APERAK"
      ? (backendResolvedAperakErrors ??
        recommendation.action.applicationErrors ??
        null)
      : null;

  const positiveCase = recommendation.action.ackFamily === "APERAK" &&
    finalOutcome === "positive" && sourceMessage.message_family === "UTILTS"
      ? utiltsTgtReplyCase(sourceMessage, "positive_aperak", testCaseCode)
      : null;
  const transactionScopedPositiveAperakRefs = positiveCase &&
    await verifyUtiltsTestRunForAckOverride({ message: sourceMessage, testCaseCode: positiveCase })
      ? utiltsTransactionAckReferencesForSource(sourceMessage)
      : [];

  if (transactionScopedPositiveAperakRefs.length > 1) {
    const ackMessageIds: string[] = [];
    const preflightIssues: unknown[] = [];

    for (const reference of transactionScopedPositiveAperakRefs) {
      const scopedMessageText = `ACW@${reference} ${recommendation.action.messageText ?? "Positiv APERAK per UTILTS-transaktion"}`;
      const ackMessage = await createAckDraftForMessage({
        actorUserId: context.userId,
        sourceMessageId,
        ackFamily: "APERAK",
        outcome: "positive",
        ackScope: "transaction",
        relatedTransactionReference: reference,
        messageText: scopedMessageText,
        applicationErrors: null,
      });

      const preflight = validateAckPreflight({
        ackMessage,
        sourceMessage,
      });

      await createEdielMessageEvent({
        actorUserId: context.userId,
        edielMessageId: ackMessage.id,
        eventType: "manual_note",
        eventStatus: preflight.ok ? "success" : "error",
        message: preflight.summary,
        payload: {
          phase: "preview_preflight",
          sourceMessageId,
          decisionKind: recommendation.kind,
          matchedRule: recommendation.matchedRule,
          ackFamily: "APERAK",
          outcome: "positive",
          ackScope: "transaction",
          relatedTransactionReference: reference,
          issues: preflight.issues,
          applicationErrors: null,
          backendRuleKeys,
          backendIssueCount,
          backendUnmappedRuleKeys,
        },
      });

      ackMessageIds.push(ackMessage.id);
      preflightIssues.push(...preflight.issues);

      if (!preflight.ok) {
        throw new Error(preflight.summary);
      }
    }

    await createEdielMessageEvent({
      actorUserId: context.userId,
      edielMessageId: sourceMessageId,
      eventType: "manual_note",
      eventStatus: "success",
      message: `${recommendation.title}: skapade ${ackMessageIds.length} positiva APERAK-preview per UTILTS-transaktion. Kontrollera payload och skicka varje kvittensrad.`,
      payload: {
        ackMessageIds,
        decisionKind: recommendation.kind,
        matchedRule: recommendation.matchedRule,
        ackFamily: "APERAK",
        outcome: "positive",
        ackScope: "transaction",
        transactionReferences: transactionScopedPositiveAperakRefs,
        canAutoSend: false,
        reasonItems: recommendation.reasonItems,
        syntaxIssues: recommendation.syntaxIssues,
        applicationErrors: null,
        backendRuleKeys,
        backendIssueCount,
        backendUnmappedRuleKeys,
        preflightIssues,
      },
    });

    revalidateEdiel(sourceMessageId);
    await mapWithConcurrency(ackMessageIds, 6, (ackMessageId) =>
        revalidateRelatedMessage(ackMessageId));
    return;
  }

  const ackMessage = await createAckDraftForMessage({
    actorUserId: context.userId,
    sourceMessageId,
    ackFamily: recommendation.action.ackFamily,
    outcome:
      recommendation.action.ackFamily === "UTILTS_ERR"
        ? undefined
        : finalOutcome,
    messageText:
      finalApplicationErrors && finalApplicationErrors.length > 0
        ? finalApplicationErrors
            .map(
              (error) => `${error.fieldCode ?? error.ercCode}: ${error.text}`,
            )
            .join(" | ")
        : (recommendation.action.messageText ?? null),
    applicationErrors: finalApplicationErrors,
  });

  if (
    recommendation.action.ackFamily === "APERAK" &&
    backendRuleKeys.length > 0
  ) {
    await attachAperakErrorDetailsToMessage({
      sourceMessageId,
      aperakMessageId: ackMessage.id,
    });
  }

  const preflight = validateAckPreflight({
    ackMessage,
    sourceMessage,
  });

  await createEdielMessageEvent({
    actorUserId: context.userId,
    edielMessageId: ackMessage.id,
    eventType: "manual_note",
    eventStatus: preflight.ok ? "success" : "error",
    message: preflight.summary,
    payload: {
      phase: "preview_preflight",
      sourceMessageId,
      decisionKind: recommendation.kind,
      matchedRule: recommendation.matchedRule,
      ackFamily: recommendation.action.ackFamily,
      outcome: finalOutcome ?? null,
      issues: preflight.issues,
      applicationErrors: finalApplicationErrors,
      backendRuleKeys,
      backendIssueCount,
      backendUnmappedRuleKeys,
    },
  });

  if (!preflight.ok) {
    throw new Error(preflight.summary);
  }

  await createEdielMessageEvent({
    actorUserId: context.userId,
    edielMessageId: sourceMessageId,
    eventType: "manual_note",
    eventStatus: "success",
    message: `${recommendation.title}: backend-beslut skapade ${recommendation.action.ackFamily}-preview. Kontrollera payload och skicka från kvittensraden.`,
    payload: {
      ackMessageId: ackMessage.id,
      decisionKind: recommendation.kind,
      matchedRule: recommendation.matchedRule,
      ackFamily: recommendation.action.ackFamily,
      outcome: finalOutcome ?? null,
      canAutoSend: false,
      reasonItems: recommendation.reasonItems,
      syntaxIssues: recommendation.syntaxIssues,
      applicationErrors: finalApplicationErrors,
      backendRuleKeys,
      backendIssueCount,
      backendUnmappedRuleKeys,
      preflightIssues: preflight.issues,
    },
  });

  revalidateEdiel(sourceMessageId);
  await revalidateRelatedMessage(ackMessage.id);
}

export async function createAndSendAckAction(formData: FormData) {
  const context = await requireEdielSendActionAccess();
  const sourceMessageId = formString(formData.get("sourceMessageId"));
  const ackType = formString(formData.get("ackType")) as AckFamily | null;
  const outcome =
    (formString(formData.get("outcome")) as AckOutcome | null) ?? "positive";
  const messageText = formString(formData.get("messageText"));
  const applicationErrors = collectAperakApplicationErrors(formData);
  const testSuite = parseEdielTestSuite(formData.get("testSuite"));
  const roleCode = parseEdielTestRoleCode(formData.get("roleCode"));
  const testCaseCode = formString(formData.get("testCaseCode"));

  if (!sourceMessageId) throw new Error("sourceMessageId saknas");
  if (!ackType || !["CONTRL", "APERAK", "UTILTS_ERR"].includes(ackType)) {
    throw new Error("Ogiltig ackType");
  }

  const sourceMessage = await requireScopedEdielMessageForAction(
    sourceMessageId,
    context,
  );

  const backendDecision =
    ackType === "APERAK"
      ? await resolveBackendAperakDecision({
          actorUserId: context.userId,
          sourceMessage,
          testSuite,
          roleCode,
          testCaseCode,
          fallbackOutcome: outcome,
          fallbackApplicationErrors: applicationErrors,
        })
      : null;

  const finalOutcome = backendDecision?.outcome ?? outcome;
  const finalApplicationErrors =
    ackType === "APERAK"
      ? (backendDecision?.applicationErrors ?? applicationErrors)
      : null;

  await assertNoExistingAckForSource({
    actorUserId: context.userId,
    sourceMessageId,
    ackFamily: ackType,
    preset: `${ackType} ${finalOutcome}`,
    companyId: sourceMessage.company_id ?? context.companyId,
    environment: sourceMessage.environment,
  });

  const ackMessage = await createAckDraftForMessage({
    actorUserId: context.userId,
    sourceMessageId,
    ackFamily: ackType,
    outcome: ackType === "UTILTS_ERR" ? undefined : finalOutcome,
    messageText:
      finalApplicationErrors && finalApplicationErrors.length > 0
        ? finalApplicationErrors
            .map(
              (error) => `${error.fieldCode ?? error.ercCode}: ${error.text}`,
            )
            .join(" | ")
        : ackType === "UTILTS_ERR"
          ? await resolveUtiltsErrMessageTextForAckAction({
              sourceMessage,
              messageText,
              testSuite,
              roleCode,
              testCaseCode,
            })
          : messageText,
    applicationErrors: finalApplicationErrors,
  });

  if (
    ackType === "APERAK" &&
    backendDecision &&
    backendDecision.backendRuleKeys.length > 0
  ) {
    await attachAperakErrorDetailsToMessage({
      sourceMessageId,
      aperakMessageId: ackMessage.id,
    });
  }

  const preflight = validateAckPreflight({
    ackMessage,
    sourceMessage,
  });

  await createEdielMessageEvent({
    actorUserId: context.userId,
    edielMessageId: ackMessage.id,
    eventType: "manual_note",
    eventStatus: preflight.ok ? "success" : "error",
    message: preflight.summary,
    payload: {
      phase: "manual_preview_preflight",
      sourceMessageId,
      ackType,
      requestedOutcome: outcome,
      finalOutcome,
      selectedTgtCaseCode: backendDecision?.selectedTgtCaseCode ?? null,
      issues: preflight.issues,
      applicationErrors: finalApplicationErrors,
      backendRuleKeys: backendDecision?.backendRuleKeys ?? [],
      backendIssueCount: backendDecision?.backendIssueCount ?? 0,
      backendUnmappedRuleKeys: backendDecision?.backendUnmappedRuleKeys ?? [],
    },
  });

  if (!preflight.ok) {
    throw new Error(preflight.summary);
  }

  await createEdielMessageEvent({
    actorUserId: context.userId,
    edielMessageId: sourceMessageId,
    eventType: "manual_note",
    eventStatus: "success",
    message: `${ackType} preview skapades via backendbeslut. Kontrollera payload och skicka från kvittensraden.`,
    payload: {
      ackMessageId: ackMessage.id,
      ackType,
      requestedOutcome: outcome,
      finalOutcome,
      selectedTgtCaseCode: backendDecision?.selectedTgtCaseCode ?? null,
      preflightIssues: preflight.issues,
      applicationErrors: finalApplicationErrors,
      backendRuleKeys: backendDecision?.backendRuleKeys ?? [],
      backendIssueCount: backendDecision?.backendIssueCount ?? 0,
      backendUnmappedRuleKeys: backendDecision?.backendUnmappedRuleKeys ?? [],
    },
  });

  revalidateEdiel(sourceMessageId);
  await revalidateRelatedMessage(ackMessage.id);
}
