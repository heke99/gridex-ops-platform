import { segmentComposite, tokenizeEdifact } from "@/lib/ediel/core/edifactTokenizer";
import { normalizeRawPayload, parseEdielFile } from "@/lib/ediel/fileEngine";
import { getSupplierAgtUtiltsSetupPackage } from "@/lib/ediel/systemTestPackages";
import { requireEdielSystemTestRuntimeContext } from "@/lib/ediel/systemTestSettings";
import { selectSupplierAgtFileCase } from "@/lib/ediel/actorTestingEngine";
import type { EdielDirection, EdielMessageRow } from "@/lib/ediel/types";

export async function agtImportProfile(companyId: string, direction: EdielDirection,
  raw: string, selectedCode?: string | null, fileName?: string | null, source: "file" | "stored" = "file") {
  const original = normalizeRawPayload(raw);
  const parsed = parseEdielFile(raw, fileName);
  const testCase = selectSupplierAgtFileCase(direction, parsed, original, selectedCode);
  const runtime = await loadTestProfile(companyId, testCase);
  // File registration stores the normalized text. Mail already has an
  // immutable original, including any CRLF separators.
  return inspectSource(companyId, direction, original, parsed, testCase, runtime, source === "stored" ? raw : original);
}

type SupplierCase = ReturnType<typeof selectSupplierAgtFileCase>;

function loadTestProfile(companyId: string, testCase: SupplierCase) {
  const setupPackage = testCase.messageFamily === "PRODAT" ? "agt_ddq_prodat_l"
    : getSupplierAgtUtiltsSetupPackage(testCase.messageCode);
  if (!setupPackage) throw Error("AGT-testpaket saknas.");
  return requireEdielSystemTestRuntimeContext({
    companyId, testSuite: "AGT", actorRole: testCase.roleCode,
    messageFamily: testCase.messageFamily, setupPackage, environmentType: "agt_test",
  });
}

// Resolve exactly one current profile per mailbox batch. A malformed item
// cannot suppress a valid item elsewhere in the batch.
export async function mailboxProfile(companyId: string, testCase: SupplierCase) {
  const runtime = await loadTestProfile(companyId, testCase);
  return (message: EdielMessageRow) => {
    if (!message.raw_payload || message.company_id !== companyId || message.direction !== "inbound") return false;
    try {
      const original = normalizeRawPayload(message.raw_payload);
      const parsed = parseEdielFile(original);
      const selected = selectSupplierAgtFileCase("inbound", parsed, original, testCase.testCaseCode);
      return inspectSource(companyId, "inbound", original, parsed, selected, runtime, message.raw_payload).matches(message, message.id);
    } catch {
      return false;
    }
  };
}

function inspectSource(companyId: string, direction: EdielDirection, original: string,
  parsed: ReturnType<typeof parseEdielFile>, testCase: SupplierCase,
  runtime: Awaited<ReturnType<typeof loadTestProfile>>, storedOriginal: string) {
  const inbound = direction === "inbound";
  const sender = inbound ? runtime.testPortalEdielId : runtime.actorEdielId;
  const receiver = inbound ? runtime.actorEdielId : runtime.testPortalEdielId;
  const wire = tokenizeEdifact(original);
  const unb = wire.segments.filter(segment => segment.tag === "UNB");
  if (runtime.companyId !== companyId || runtime.testSuite !== "AGT" || !sender || !receiver ||
      unb.length !== 1 || segmentComposite(unb[0], 2, wire.una)[0] !== sender ||
      segmentComposite(unb[0], 3, wire.una)[0] !== receiver ||
      parsed.senderEdielId !== sender || parsed.receiverEdielId !== receiver) {
    throw Error("AGT-originalet matchar inte testprofilen.");
  }
  function matches(message: EdielMessageRow, expectedId: string) {
    return message.id === expectedId && message.company_id === companyId &&
      (!("resolved_company_id" in message) || message.resolved_company_id == null || message.resolved_company_id === companyId) &&
      (message.tenant_resolution_status == null || message.tenant_resolution_status === "tenant_resolved") &&
      message.environment === "test" && message.test_flag === 1 && message.direction === direction &&
      (!inbound || ["received", "parsed", "validated", "acknowledged"].includes(message.status)) &&
      message.sender_ediel_id === sender && message.receiver_ediel_id === receiver &&
      message.message_family === parsed.messageFamily && message.message_code === parsed.messageCode &&
      message.raw_payload === storedOriginal;
  }
  return { runtime, testCase, matches };
}
