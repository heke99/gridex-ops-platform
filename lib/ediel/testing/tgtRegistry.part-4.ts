// Extracted from tgtRegistry.ts; keep public imports on the facade module.
import type { EdielMessageRow, EdielTestRoleCode, EdielTestRunRow, EdielTestSuite } from "@/lib/ediel/types"

import type { EdielTgtExpectedStep, EdielTgtRunEvaluation, EdielTgtTestCaseDefinition } from './tgtRegistry.part-1'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { evaluateIncomingProdatPermissionAckFields } from '@/lib/ediel/prodat/prodatPermissionAckFields'
import { EDIEL_TGT_TEST_CASES } from './tgtRegistry.part-3'

export function getEdielTgtTestCases(): EdielTgtTestCaseDefinition[] {
  return [...EDIEL_TGT_TEST_CASES];
}

export function getEdielTgtTestCaseByCode(
  suite: EdielTestSuite,
  roleCode: EdielTestRoleCode,
  testCaseCode: string,
): EdielTgtTestCaseDefinition | null {
  const normalizedCode = testCaseCode.trim().toUpperCase();
  return (
    EDIEL_TGT_TEST_CASES.find(
      (testCase) =>
        testCase.suite === suite &&
        testCase.roleCode === roleCode &&
        testCase.testCaseCode.toUpperCase() === normalizedCode,
    ) ?? null
  );
}

export function normalizeCode(value: string | null | undefined): string {
  return String(value ?? "")
    .trim()
    .toUpperCase();
}

export function messageOutcome(row: EdielMessageRow): "positive" | "negative" | null {
  const direct = row.ack_outcome;
  if (direct === "positive" || direct === "negative") return direct;

  const payloadOutcome = row.parsed_payload?.ackOutcome;
  if (payloadOutcome === "positive" || payloadOutcome === "negative")
    return payloadOutcome;

  if (
    row.syntax_check_status === "ok" ||
    row.syntax_check_status === "warning" ||
    row.functional_check_status === "ok" ||
    row.functional_check_status === "warning"
  )
    return "positive";
  if (
    row.syntax_check_status === "failed" ||
    row.functional_check_status === "failed"
  )
    return "negative";

  return null;
}

export type EdielTgtRunEvaluationOptions = {
  /**
   * Messages explicitly linked through ediel_test_run_messages belong to this
   * run even when their created_at is earlier than the run. This matters when
   * an inbound message is imported first and linked/recalculated afterwards.
   */
  explicitMessageIds?: Iterable<string> | null;
};

export function isSentGridexOutboundStep(
  message: EdielMessageRow,
  step: EdielTgtExpectedStep,
): boolean {
  if (step.actor !== "gridex" || step.direction !== "outbound") return true;

  // The expected Gridex steps in TGT are "Skicka ..." steps. A draft proves
  // that a payload exists, but it must not count as a passed Edielportal step.
  return message.status === "sent";
}

export function stepStatusRank(message: EdielMessageRow): number {
  const status = String(message.status ?? "").toLowerCase();
  if (status === "sent" || status === "acknowledged" || status === "validated") return 4;
  if (status === "failed") return 3;
  if (status === "queued" || status === "prepared") return 2;
  if (status === "draft") return 1;
  return 0;
}

export function pickBestStepCandidate(
  candidates: EdielMessageRow[],
  predicate: (message: EdielMessageRow) => boolean,
): EdielMessageRow | null {
  const matches = candidates.filter(predicate);
  if (matches.length === 0) return null;

  return matches.sort((a, b) => {
    const rankDiff = stepStatusRank(b) - stepStatusRank(a);
    if (rankDiff !== 0) return rankDiff;
    return String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""));
  })[0] ?? null;
}

// Only the original BGM and each LIN's F223 identify the variant. A negative
// APERAK case can intentionally contain other invalid business fields.
export function originalZ14Variant(message: EdielMessageRow) {
  let wire;
  try {
    wire = tokenizeEdifact(message.raw_payload ?? "");
  } catch (error) {
    if (error instanceof Error && error.message === "edifact_dangling_release_character") return null;
    throw error;
  }
  const { segments, una } = wire;
  // The field reader selects one UNH. A batch must first be split into
  // attributable messages, never silently evaluated as its first member.
  if (segments.filter(segment => segment.tag === "UNH").length !== 1) return null;
  const { code, objects } = evaluateIncomingProdatPermissionAckFields({
    rawSegments: segments.map(segment => segment.raw), una,
  });
  const reason = objects[0]?.reason;
  if (code !== "Z14" || !reason || !objects.every(object => object.reason === reason)) return null;
  switch (reason) {
    case "Z96": return "Z14N";
    case "S17": return "Z14V";
    case "S18": return "Z14VH";
    default: return null;
  }
}

export function matchesTgtVariant(message: EdielMessageRow, step: EdielTgtExpectedStep): boolean {
  if (step.family !== "PRODAT" || step.code !== "Z14" || step.direction !== "inbound") return true;
  const variant = originalZ14Variant(message);
  return variant !== null && step.z14Variants?.includes(variant) === true;
}

// Legacy runs may omit environment metadata. Explicit links only waive
// the creation-time cutoff, never company, routing or test-mode checks.
export function eligibleTgtRun(testRun: EdielTestRunRow, expectedCompany: string | null | undefined): boolean {
  const companyId = testRun.company_id;
  return companyId === expectedCompany &&
    typeof companyId === "string" && companyId.length > 0 && companyId.trim() === companyId &&
    (testRun.environment === undefined || testRun.environment === "test") &&
    (!("environment_type" in testRun) ||
      testRun.environment_type === "tgt_test" ||
      testRun.environment_type === "agt_test" ||
      testRun.environment_type === "bilateral_test");
}

export function eligibleTgtMessage(message: EdielMessageRow, companyId: string | null | undefined): boolean {
  return !!companyId && message.company_id === companyId &&
    message.status !== "cancelled" && message.environment === "test" && message.test_flag === 1 &&
    (!("resolved_company_id" in message) || message.resolved_company_id == null || message.resolved_company_id === companyId) &&
    (message.tenant_resolution_status == null || message.tenant_resolution_status === "tenant_resolved");
}

// Only the run that produced a synthetic response can use it, even if an
// explicit link or a second case has the same company and wire variant.
export function belongsToTgtStep(
  message: EdielMessageRow,
  run: EdielTestRunRow,
  step: EdielTgtExpectedStep,
): boolean {
  const payload = message.parsed_payload;
  const simulated = message.mailbox === "tgt-mock-portal" ||
    payload?.source === "batch_6e1_tgt_mock_portal_response" ||
    payload?.mockOnly === true || message.validation_report?.mockOnly === true;
  if (!simulated) return true;
  return step.actor === "portal" && payload?.mockOnly === true &&
    !!run.id && payload.testRunId === run.id &&
    payload.testCaseCode === run.test_case_code && payload.stepNo === step.stepNo;
}

export function matchesExpectedStep(
  message: EdielMessageRow,
  step: EdielTgtExpectedStep,
): boolean {
  if (message.direction !== step.direction) return false;
  if (normalizeCode(message.message_family) !== step.family) return false;
  if (normalizeCode(String(message.message_code)) !== normalizeCode(step.code))
    return false;
  if (!matchesTgtVariant(message, step)) return false;
  if (step.outcome && messageOutcome(message) !== step.outcome) return false;
  if (!isSentGridexOutboundStep(message, step)) return false;
  return true;
}

export function stepIssues(
  message: EdielMessageRow,
  step: EdielTgtExpectedStep,
): string[] {
  const issues: string[] = [];

  if (message.direction !== step.direction)
    issues.push(`Fel riktning: ${message.direction}`);
  if (normalizeCode(message.message_family) !== step.family)
    issues.push(`Fel familj: ${message.message_family}`);
  if (normalizeCode(String(message.message_code)) !== normalizeCode(step.code))
    issues.push(`Fel kod: ${message.message_code}`);
  if (!matchesTgtVariant(message, step))
    issues.push("Z14-varianten saknas, är tvetydig eller stämmer inte med provsteget.");
  if (step.outcome && messageOutcome(message) !== step.outcome) {
    issues.push(`Fel outcome: ${messageOutcome(message) ?? "saknas"}`);
  }
  if (!isSentGridexOutboundStep(message, step)) {
    issues.push(
      `Meddelandet är ${message.status ?? "okänt"}; steget räknas först som godkänt när SMTP-skicket har status sent.`,
    );
  }

  return issues;
}

export function matchesProdatReceipt(
  receipt: EdielMessageRow,
  original: EdielMessageRow | null | undefined,
): boolean {
  if (!original?.id || original.message_family !== "PRODAT" ||
      receipt.related_message_id !== original.id || receipt.direction === original.direction) return false;
  if (receipt.original_message_code && normalizeCode(receipt.original_message_code) !== normalizeCode(original.message_code)) return false;
  return !!receipt.sender_ediel_id?.trim() && !!receipt.receiver_ediel_id?.trim() &&
    receipt.sender_ediel_id === original.receiver_ediel_id && receipt.receiver_ediel_id === original.sender_ediel_id;
}

export function evaluateEdielTgtRun(
  testRun: EdielTestRunRow,
  messages: EdielMessageRow[],
  options: EdielTgtRunEvaluationOptions = {},
): EdielTgtRunEvaluation {
  const definition = getEdielTgtTestCaseByCode(
    testRun.test_suite,
    testRun.role_code,
    testRun.test_case_code,
  );

  if (!definition) {
    return {
      testRun,
      definition: null,
      matches: [],
      passedSteps: 0,
      requiredSteps: 0,
      missingRequiredSteps: 0,
      hasMismatch: false,
      computedStatus: "not_mapped",
    };
  }

  const explicitMessageIds = new Set(
    Array.from(options.explicitMessageIds ?? []).filter(Boolean),
  );
  const testScope = eligibleTgtRun(testRun, testRun.company_id);
  const candidates = messages
    .filter((message) => {
      if (!testScope || !eligibleTgtMessage(message, testRun.company_id)) return false;
      if (
        message.message_family !== "PRODAT" &&
        message.message_family !== "UTILTS" &&
        message.message_family !== "APERAK" &&
        message.message_family !== "CONTRL" &&
        message.message_family !== "UTILTS_ERR"
      ) {
        return false;
      }
      if (
        testRun.created_at &&
        message.created_at < testRun.created_at &&
        !explicitMessageIds.has(message.id)
      )
        return false;
      return true;
    })
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  const usedIds = new Set<string>();
  let prodatOriginal: EdielMessageRow | null = null;
  const matches = definition.expectedSteps.map((step) => {
    const isReceipt = definition.suite === "PRODAT" && (step.family === "CONTRL" || step.family === "APERAK");
    const available = (message: EdielMessageRow) =>
      !usedIds.has(message.id) && belongsToTgtStep(message, testRun, step) &&
      (!isReceipt || matchesProdatReceipt(message, prodatOriginal));
    // With run-specific evidence, never borrow another run's business message.
    const linkedOriginal = step.family === "PRODAT" ? candidates.filter((message) =>
      explicitMessageIds.has(message.id) && available(message) &&
      message.direction === step.direction && message.message_family === step.family &&
      normalizeCode(message.message_code) === normalizeCode(step.code)) : [];
    const scope = step.family === "PRODAT" && options.explicitMessageIds != null ? linkedOriginal : candidates;
    const exact = pickBestStepCandidate(scope, (message) => available(message) && matchesExpectedStep(message, step));
    if (step.family === "PRODAT") prodatOriginal = exact;
    if (exact) {
      usedIds.add(exact.id);
      return {
        step,
        message: exact,
        status: "passed" as const,
        issues: [],
      };
    }

    const close = pickBestStepCandidate(
      scope,
      (message) =>
        available(message) &&
        message.direction === step.direction &&
        (normalizeCode(message.message_family) === step.family ||
          normalizeCode(String(message.message_code)) ===
            normalizeCode(step.code)),
    );

    if (close) {
      usedIds.add(close.id);
      return {
        step,
        message: close,
        status: "mismatch" as const,
        issues: stepIssues(close, step),
      };
    }

    return {
      step,
      message: null,
      status: "missing" as const,
      issues: ["Steget saknas ännu."],
    };
  });

  const requiredSteps = definition.expectedSteps.filter(
    (step) => step.required,
  ).length;
  const passedSteps = matches.filter(
    (match) => match.status === "passed",
  ).length;
  const missingRequiredSteps = matches.filter(
    (match) => match.step.required && match.status !== "passed",
  ).length;
  const hasMismatch = matches.some((match) => match.status === "mismatch");

  let computedStatus: EdielTgtRunEvaluation["computedStatus"] = "not_started";
  if (hasMismatch) computedStatus = "failed";
  else if (missingRequiredSteps === 0) computedStatus = "passed";
  else if (passedSteps > 0) computedStatus = "in_progress";

  return {
    testRun,
    definition,
    matches,
    passedSteps,
    requiredSteps,
    missingRequiredSteps,
    hasMismatch,
    computedStatus,
  };
}

export function getFileEngineTestcaseTemplates() {
  return EDIEL_TGT_TEST_CASES.filter(
    (testCase) => testCase.scope === "core",
  ).map((testCase) => ({
    suite: testCase.suite,
    role: testCase.roleCode,
    code: testCase.testCaseCode,
    title: testCase.title,
    focus: testCase.purpose,
  }));
}

export type EdielTgtNextAction = {
  kind:
    | "create_file"
    | "import_portal_file"
    | "fix_mismatch"
    | "complete"
    | "not_mapped";
  tone: "green" | "yellow" | "red" | "blue" | "slate";
  title: string;
  description: string;
  stepNo: number | null;
  canGenerateDraft: boolean;
};

export type EdielTgtCoverageSummary = {
  totalRuns: number;
  passedRuns: number;
  failedRuns: number;
  inProgressRuns: number;
  notStartedRuns: number;
  mappedRuns: number;
  totalCoreCases: number;
  coreCasesWithRuns: number;
  coreCasesWithoutRuns: number;
  readyForFinalApproval: boolean;
};

export function getEdielTgtNextAction(
  evaluation: EdielTgtRunEvaluation,
): EdielTgtNextAction {
  if (!evaluation.definition) {
    return {
      kind: "not_mapped",
      tone: "red",
      title: "Testfallet saknas i registret",
      description:
        "Skapa test run via en mall i workbenchen så att systemet kan guida stegen automatiskt.",
      stepNo: null,
      canGenerateDraft: false,
    };
  }

  const mismatch = evaluation.matches.find(
    (match) => match.status === "mismatch",
  );
  if (mismatch) {
    return {
      kind: "fix_mismatch",
      tone: "red",
      title: `Åtgärda mismatch på steg ${mismatch.step.stepNo}`,
      description:
        mismatch.issues.length > 0
          ? mismatch.issues.join(" · ")
          : "Ett meddelande matchar delvis men uppfyller inte förväntad riktning, familj, kod eller outcome.",
      stepNo: mismatch.step.stepNo,
      canGenerateDraft: mismatch.step.actor === "gridex",
    };
  }

  const nextMissing = evaluation.matches.find(
    (match) => match.status === "missing",
  );
  if (!nextMissing) {
    return {
      kind: "complete",
      tone: "green",
      title: "Alla obligatoriska steg är klara",
      description:
        "Test run ser komplett ut i Gridex. Kontrollera Edielportalens logg innan du markerar slutgodkännande.",
      stepNo: null,
      canGenerateDraft: false,
    };
  }

  if (nextMissing.step.actor === "gridex") {
    return {
      kind: "create_file",
      tone: "blue",
      title: `Skapa fil för steg ${nextMissing.step.stepNo}`,
      description: `${nextMissing.step.title}. Skapa utkastet, ladda ner/öppna meddelandet och ladda upp filen i Edielportalen enligt testfallet.`,
      stepNo: nextMissing.step.stepNo,
      canGenerateDraft: true,
    };
  }

  return {
    kind: "import_portal_file",
    tone: "yellow",
    title: `Importera portalens fil för steg ${nextMissing.step.stepNo}`,
    description: `${nextMissing.step.title}. När Edielportalen skickar filen eller kvittensen, importera den i filmotorn och koppla den till detta steg.`,
    stepNo: nextMissing.step.stepNo,
    canGenerateDraft: false,
  };
}

export function getEdielTgtCoverageSummary(
  evaluations: readonly EdielTgtRunEvaluation[],
  definitions: readonly EdielTgtTestCaseDefinition[] = EDIEL_TGT_TEST_CASES,
): EdielTgtCoverageSummary {
  const coreDefinitions = definitions.filter(
    (definition) => definition.scope === "core",
  );
  const coreCaseKeys = new Set(
    coreDefinitions.map(
      (definition) =>
        `${definition.suite}:${definition.roleCode}:${definition.testCaseCode}`,
    ),
  );
  const runKeys = new Set(
    evaluations.map(
      (evaluation) =>
        `${evaluation.testRun.test_suite}:${evaluation.testRun.role_code}:${evaluation.testRun.test_case_code}`,
    ),
  );
  const coreCasesWithRuns = [...coreCaseKeys].filter((key) =>
    runKeys.has(key),
  ).length;

  return {
    totalRuns: evaluations.length,
    passedRuns: evaluations.filter(
      (evaluation) => evaluation.computedStatus === "passed",
    ).length,
    failedRuns: evaluations.filter(
      (evaluation) =>
        evaluation.computedStatus === "failed" ||
        evaluation.computedStatus === "not_mapped",
    ).length,
    inProgressRuns: evaluations.filter(
      (evaluation) => evaluation.computedStatus === "in_progress",
    ).length,
    notStartedRuns: evaluations.filter(
      (evaluation) => evaluation.computedStatus === "not_started",
    ).length,
    mappedRuns: evaluations.filter((evaluation) =>
      Boolean(evaluation.definition),
    ).length,
    totalCoreCases: coreDefinitions.length,
    coreCasesWithRuns,
    coreCasesWithoutRuns: Math.max(
      0,
      coreDefinitions.length - coreCasesWithRuns,
    ),
    readyForFinalApproval:
      coreDefinitions.length > 0 &&
      coreCasesWithRuns === coreDefinitions.length &&
      evaluations.length > 0 &&
      evaluations.every((evaluation) => evaluation.computedStatus === "passed"),
  };
}
