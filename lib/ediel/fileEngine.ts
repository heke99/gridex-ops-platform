import { classifyCanonicalInboundAck } from "@/lib/ediel/ack/inboundAckOutcome";
import { edielVersionFamilyForAssociation } from "@/lib/ediel/rulebook/guideRegistry";
import { selectRulebookVersion } from "@/lib/ediel/rulebook/versionSelector";
import { parseEdifactPayload } from "@/lib/inbound-mail/edielEmailParser";
import { segmentComposite, tokenizeEdifact } from "@/lib/ediel/core/edifactTokenizer";
import {AI_LIST_FORMAT_VERSION, parseAiBiTechnicalFile} from '@/lib/ediel/aiListFormat'
// lib/ediel/fileEngine.ts

import type {
  CreateEdielMessageInput,
  EdielAckStatus,
  EdielDirection,
  EdielMessageFamily,
  EdielMessageStandard,
  EdielMessageStatus,
} from "@/lib/ediel/types";
import {
  createCanonicalOutboundMessage,
  registerInboundCanonicalMessage,
  resolveInboundAcceptedVersions,
  resolveOutboundMessageVersion,
} from "@/lib/ediel/core/kernel";
import { createEdielMessageEvent } from "@/lib/ediel/db";
import { addEdielAckDeadline } from "@/lib/ediel/ackDeadline";

export {
  GRIDEX_TGT_EDIEL_ID,
  GRIDEX_EDIEL_ID,
  EDIEL_TGT_TESTSYSTEM_EDIEL_ID,
  EDIEL_TGT_TESTSYSTEM_EMAIL,
  EDIEL_TGT_PRODAT_SENDER_SUB_ADDRESS,
  EDIEL_TGT_PRODAT_RECEIVER_SUB_ADDRESS,
  EDIEL_TGT_PRODAT_APPLICATION_REFERENCE,
  EDIEL_TGT_PRODAT_ESCO_APPLICATION_REFERENCE
} from './fileEngineConstants';
import { EDIEL_TGT_PRODAT_APPLICATION_REFERENCE, EDIEL_TGT_PRODAT_ESCO_APPLICATION_REFERENCE } from './fileEngineConstants';

export function resolveEdielTgtProdatApplicationReference(params?: {
  roleCode?: string | null;
  testCaseCode?: string | null;
  messageCode?: string | null;
}): string {
  const roleCode = params?.roleCode?.toLowerCase() ?? null;
  const messageCode = params?.messageCode?.toUpperCase() ?? null;
  const testCaseCode = params?.testCaseCode ?? "";

  if (roleCode === "esco") return EDIEL_TGT_PRODAT_ESCO_APPLICATION_REFERENCE;
  if (
    messageCode === "Z13" ||
    messageCode === "Z14" ||
    messageCode === "Z15" ||
    messageCode === "Z18"
  ) {
    if (/^(8|9)\./.test(testCaseCode))
      return EDIEL_TGT_PRODAT_ESCO_APPLICATION_REFERENCE;
  }

  return EDIEL_TGT_PRODAT_APPLICATION_REFERENCE;
}

export type EdielFileEngineMode =
  | "tgt"
  | "agt"
  | "internal_test"
  | "production_dry_run";
export type EdielFileEngineRegisterResult = {
  id: string;
  direction: EdielDirection;
  status: EdielMessageStatus;
  messageFamily: EdielMessageFamily;
  messageCode: string;
  messageVersion: string | null;
  senderEdielId: string | null;
  receiverEdielId: string | null;
  interchangeReference: string | null;
  transactionReference: string | null;
  externalReference: string | null;
  applicationReference: string | null;
  warnings: string[];
  errors: string[];
  duplicateOrExisting: boolean;
};

type EdifactSegment = {
  tag: string;
  elements: string[];
  raw: string;
};

type ParsedEdielFile = {
  messageStandard: EdielMessageStandard;
  messageFamily: EdielMessageFamily;
  messageCode: string;
  messageVersion: string | null;
  processType: string | null;
  senderEdielId: string | null;
  senderSubAddress: string | null;
  receiverEdielId: string | null;
  receiverSubAddress: string | null;
  interchangeReference: string | null;
  transactionReference: string | null;
  externalReference: string | null;
  correlationReference: string | null;
  applicationReference: string | null;
  originalMessageId: string | null;
  originalTransactionId: string | null;
  originalMessageCode: string | null;
  ackOutcome: "positive" | "negative" | null;
  syntaxCheckStatus: string | null;
  functionalCheckStatus: string | null;
  parsedPayload: Record<string, unknown>;
  validationReport: Record<string, unknown>;
};

type RegisterFileParams = {
  actorUserId: string;
  direction: EdielDirection;
  rawPayload: string;
  fileName?: string | null;
  mode?: EdielFileEngineMode;
  mailbox?: string | null;
  mailboxMessageId?: string | null;
  senderEmail?: string | null;
  receiverEmail?: string | null;
  subject?: string | null;
  ownActorEdielId?: string | null;
  ownActorName?: string | null;
  testPortalEdielId?: string | null;
  testPortalName?: string | null;
  testPortalEmail?: string | null;
  testPortalReceiverSubAddress?: string | null;
  testPortalSenderSubAddress?: string | null;
  companyId?: string | null;
};

function trimOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeEdielId(value: string | null): string | null {
  if (!value) return null;
  return value.split(":")[0]?.trim().toUpperCase() || null;
}

function normalizeSubAddress(value: string | null): string | null {
  if (!value) return null;
  const parts = value.split(":");
  return parts.length > 1 ? parts[1]?.trim().toUpperCase() || null : null;
}

export function normalizeRawPayload(rawPayload: string): string {
  return (
    rawPayload
      .replace(/^\uFEFF/, "")
      // Some admins copy raw_payload from SQL/JSON views where line breaks are literal \n.
      // Convert those back before segment parsing, otherwise tags become "\nUNB"/"\nUNH".
      .replace(/\\r\\n/g, "\n")
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\n")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .trim()
  );
}

function splitEdifactSegments(rawPayload: string): EdifactSegment[] {
  const normalized = normalizeRawPayload(rawPayload);
  const body = normalized.startsWith("UNA") ? normalized.slice(9) : normalized;

  return body
    .split("'")
    .map((segment) => segment.trim())
    .filter(Boolean)
    .map((raw) => {
      const parts = raw.split("+");
      return {
        tag: (parts[0] ?? "").toUpperCase(),
        elements: parts.slice(1),
        raw,
      };
    });
}

function firstSegment(
  segments: EdifactSegment[],
  tag: string,
): EdifactSegment | null {
  return segments.find((segment) => segment.tag === tag.toUpperCase()) ?? null;
}

function allSegments(
  segments: EdifactSegment[],
  tag: string,
): EdifactSegment[] {
  return segments.filter((segment) => segment.tag === tag.toUpperCase());
}

function firstElementComponent(
  element: string | undefined,
  index = 0,
): string | null {
  if (!element) return null;
  const value = element.split(":")[index];
  return trimOrNull(value);
}

function parseRffValue(
  segments: EdifactSegment[],
  qualifier: string,
): string | null {
  const normalizedQualifier = qualifier.toUpperCase();
  for (const segment of allSegments(segments, "RFF")) {
    const [q, value] = (segment.elements[0] ?? "").split(":");
    if (q?.toUpperCase() === normalizedQualifier) return trimOrNull(value);
  }
  return null;
}

function parseNadValue(
  segments: EdifactSegment[],
  qualifier: string,
): string | null {
  const normalizedQualifier = qualifier.toUpperCase();
  for (const segment of allSegments(segments, "NAD")) {
    const q = segment.elements[0]?.toUpperCase();
    if (q === normalizedQualifier) {
      return trimOrNull(segment.elements[1]?.split(":")[0]);
    }
  }
  return null;
}

function detectAiList(
  rawPayload: string,
  fileName?: string | null,
): ParsedEdielFile | null {
  const file = fileName?.toLowerCase() ?? "";
  const firstLine =
    rawPayload.split(/\r?\n/).find((line) => line.trim().length > 0) ?? "";

  if (
    !file.endsWith(".csv") &&
    !file.endsWith(".skv") &&
    !firstLine.includes(";")
  )
    return null;

  const firstToken=firstLine.split(';')[0]
  if(firstToken!=='AI'&&firstToken!=='BI')return null
  const technical=parseAiBiTechnicalFile(rawPayload)
  const listType=technical.header.listType
  const lineCount=technical.rows.length+1

  return {
    messageStandard: "ai_list",
    messageFamily: "AI_LIST",
    messageCode: listType,
    messageVersion:technical.header.version,
    processType: null,
    senderEdielId: null,
    senderSubAddress: null,
    receiverEdielId: null,
    receiverSubAddress: null,
    interchangeReference:null,
    transactionReference: null,
    externalReference:null,
    correlationReference: null,
    applicationReference: null,
    originalMessageId: null,
    originalTransactionId: null,
    originalMessageCode: null,
    ackOutcome: null,
    syntaxCheckStatus: "not_checked",
    functionalCheckStatus: "not_checked",
    parsedPayload: {
      parser:"shared_ai_bi_technical_codec",
      listType,
      technicalHeader:technical.header,
      technicalRows:technical.rows,
      lineCount,
      separator: ";",
      fileFormat:"csv",
      note: "AI/BI-listan körs filbaserat och ska granskas innan eventuell masterdata-uppdatering.",
    },
    validationReport: {
      ok: true,
      warnings: [],
      errors: [],
      mode: "file_engine",
    },
  };
}

function inferFamilyFromUnh(unh: EdifactSegment | null): EdielMessageFamily {
  const messageType = firstElementComponent(unh?.elements[1], 0)?.toUpperCase();
  if (messageType === "PRODAT") return "PRODAT";
  if (messageType === "UTILTS") return "UTILTS";
  if (messageType === "APERAK") return "APERAK";
  if (messageType === "CONTRL") return "CONTRL";
  return "OTHER";
}

function inferMessageVersion(unh: EdifactSegment | null): string | null {
  const descriptor = unh?.elements[1];
  if (!descriptor) return null;
  const parts = descriptor.split(":");
  return trimOrNull(parts[4]) ?? trimOrNull(parts[2]);
}

function inferMessageCode(
  family: EdielMessageFamily,
  bgm: EdifactSegment | null,
): string {
  if (family === "APERAK") return "APERAK";
  if (family === "CONTRL") return "CONTRL";
  if (family === "UTILTS_ERR") return "UTILTS_ERR";

  const code = firstElementComponent(bgm?.elements[0], 0);
  return code?.toUpperCase() ?? String(family);
}

function inferAckOutcome(params: {
  family: EdielMessageFamily;
  segments: EdifactSegment[];
}): "positive" | "negative" | null {
  const ercSegments = allSegments(params.segments, "ERC");
  const ercCodes = ercSegments
    .map((segment) => firstElementComponent(segment.elements[0], 0))
    .filter(Boolean)
    .map((value) => value!.toUpperCase());

  if (params.family === "APERAK") {
    if (ercCodes.includes("100")) return "positive";
    if (ercCodes.length > 0) return "negative";

    const ftx = allSegments(params.segments, "FTX")
      .map((segment) => segment.raw.toUpperCase())
      .join(" ");
    if (ftx.includes("OK")) return "positive";
  }

  if (params.family === "CONTRL") {
    const uci = firstSegment(params.segments, "UCI");
    const status = firstElementComponent(uci?.elements[2], 0)?.toUpperCase();
    if (status === "7" || status === "8") return "positive";
    if (status) return "negative";
  }

  return null;
}

function buildValidation(params: {
  direction: EdielDirection;
  mode: EdielFileEngineMode;
  parsed: Omit<ParsedEdielFile, "validationReport">;
  rawPayload: string;
  fileName?: string | null;
}): { warnings: string[]; errors: string[]; report: Record<string, unknown> } {
  const warnings: string[] = [];
  const errors: string[] = [];

  if (
    !params.rawPayload.includes("UNB+") &&
    params.parsed.messageStandard === "edifact"
  ) {
    errors.push(
      "UNB saknas. Filen ser inte ut som komplett EDIFACT-interchange.",
    );
  }

  if (
    !params.rawPayload.includes("UNH+") &&
    params.parsed.messageStandard === "edifact"
  ) {
    errors.push("UNH saknas. Meddelandetyp kan inte verifieras säkert.");
  }

  if (params.parsed.messageFamily === "OTHER") {
    warnings.push(
      "Meddelandefamilj kunde inte identifieras som PRODAT/UTILTS/APERAK/CONTRL.",
    );
  }

  if (params.parsed.messageFamily === "PRODAT") {
    if (
      params.direction === "outbound" &&
      (params.mode === "tgt" || params.mode === "agt") &&
      !params.parsed.receiverEdielId
    ) {
      warnings.push(
        `${params.mode.toUpperCase()} outbound PRODAT saknar mottagande Ediel-ID i payloaden. Runtime kommer kräva DB-konfigurerad systemtestportal innan registrering/skick.`,
      );
    }
    if (
      (params.mode === "tgt" || params.mode === "agt") &&
      !params.parsed.receiverSubAddress &&
      params.direction === "outbound"
    ) {
      warnings.push(
        `${params.mode.toUpperCase()} PRODAT saknar mottagarsubadress i payloaden. Subadress ska komma från DB-konfigurerade systemtestinställningar om portalen kräver det.`,
      );
    }
    if (
      params.mode === "tgt" &&
      params.direction === "outbound" &&
      ![
        EDIEL_TGT_PRODAT_APPLICATION_REFERENCE,
        EDIEL_TGT_PRODAT_ESCO_APPLICATION_REFERENCE,
      ].includes(params.parsed.applicationReference ?? "")
    ) {
      warnings.push(
        `TGT PRODAT för elmarknad ska normalt ha Application Reference ${EDIEL_TGT_PRODAT_APPLICATION_REFERENCE}; ESCO/tillståndstest använder ${EDIEL_TGT_PRODAT_ESCO_APPLICATION_REFERENCE}.`,
      );
    }
  }

  if (
    (params.parsed.messageFamily === "PRODAT" ||
      params.parsed.messageFamily === "UTILTS") &&
    !params.parsed.messageVersion
  ) {
    warnings.push(
      "Version saknas i UNH. Runtime kan falla tillbaka på regelmotor men filen bör innehålla version.",
    );
  }

  if (params.rawPayload.length > 10 * 1024 * 1024) {
    warnings.push(
      "Filen är större än 10 MB. Ediel-anvisningen anger 10 MB som rekommenderad maxstorlek för meddelandefiler.",
    );
  }

  return {
    warnings,
    errors,
    report: {
      ok: errors.length === 0,
      warnings,
      errors,
      mode: "file_engine",
      fileEngineMode: params.mode,
      fileName: params.fileName ?? null,
      systemTestIdentitySource:
        "ediel_actor_settings + ediel_system_test_settings",
      tgtProdatApplicationReference: EDIEL_TGT_PRODAT_APPLICATION_REFERENCE,
      tgtProdatEscoApplicationReference:
        EDIEL_TGT_PRODAT_ESCO_APPLICATION_REFERENCE,
    },
  };
}

export function parseEdielFile(
  rawPayload: string,
  fileName?: string | null,
): ParsedEdielFile {
  const normalized = normalizeRawPayload(rawPayload);
  const aiList = detectAiList(normalized, fileName);
  if (aiList) return aiList;

  const segments = splitEdifactSegments(normalized);
  const unb = firstSegment(segments, "UNB");
  const unh = firstSegment(segments, "UNH");
  const bgm = firstSegment(segments, "BGM");

  const family = inferFamilyFromUnh(unh);
  const messageCode = inferMessageCode(family, bgm);
  const messageVersion = inferMessageVersion(unh);
  const senderRaw = unb?.elements[1] ?? null;
  const receiverRaw = unb?.elements[2] ?? null;
  const interchangeReference =
    trimOrNull(unb?.elements[4]) ?? trimOrNull(unb?.elements[3]);
  const transactionReference =
    parseRffValue(segments, "TN") ?? parseRffValue(segments, "ACW");
  const externalReference =
    firstElementComponent(bgm?.elements[1], 0) ?? interchangeReference;
  const applicationReference =
    trimOrNull(unb?.elements[6]) ?? parseRffValue(segments, "APP");
  const processType = firstElementComponent(bgm?.elements[2], 0);
  const ackOutcome = inferAckOutcome({ family, segments });
  const originalMessageId =
    parseRffValue(segments, "ACE") ?? parseRffValue(segments, "ACD");
  const originalTransactionId =
    parseRffValue(segments, "AGO") ?? parseRffValue(segments, "TN");
  const originalMessageCode = parseRffValue(segments, "ACW");

  const parsedWithoutValidation = {
    messageStandard: "edifact" as const,
    messageFamily: family,
    messageCode,
    messageVersion,
    processType,
    senderEdielId: normalizeEdielId(senderRaw),
    senderSubAddress: normalizeSubAddress(senderRaw),
    receiverEdielId: normalizeEdielId(receiverRaw),
    receiverSubAddress: normalizeSubAddress(receiverRaw),
    interchangeReference,
    transactionReference,
    externalReference,
    correlationReference:
      originalMessageId ?? transactionReference ?? externalReference,
    applicationReference,
    originalMessageId,
    originalTransactionId,
    originalMessageCode,
    ackOutcome,
    syntaxCheckStatus:
      family === "CONTRL"
        ? ackOutcome === "negative"
          ? "failed"
          : ackOutcome === "positive"
            ? "ok"
            : "pending"
        : "pending",
    functionalCheckStatus:
      family === "APERAK" || family === "UTILTS_ERR"
        ? ackOutcome === "negative"
          ? "failed"
          : ackOutcome === "positive"
            ? "ok"
            : "pending"
        : "pending",
    parsedPayload: {
      parser: "file_engine_v1",
      segmentCount: segments.length,
      segmentTags: segments.map((segment) => segment.tag),
      unh: unh?.raw ?? null,
      bgm: bgm?.raw ?? null,
      senderRaw,
      receiverRaw,
      nadMr: parseNadValue(segments, "MR"),
      nadMs: parseNadValue(segments, "MS"),
      ackOutcome,
      originalMessageId,
      originalTransactionId,
      originalMessageCode,
    },
  };

  const validation = buildValidation({
    direction: "inbound",
    mode: "tgt",
    parsed: parsedWithoutValidation,
    rawPayload: normalized,
    fileName,
  });

  return {
    ...parsedWithoutValidation,
    validationReport: validation.report,
  };
}

function ackStatusesFor(params: {
  direction: EdielDirection;
  family: EdielMessageFamily;
  messageCode: string;
}): {
  requiresContrl: boolean;
  requiresAperak: boolean;
  contrlStatus: EdielAckStatus | null;
  aperakStatus: EdielAckStatus | null;
  utiltsErrStatus: EdielAckStatus | null;
} {
  if (params.family === "AI_LIST" || params.family === "OTHER") {
    return {
      requiresContrl: false,
      requiresAperak: false,
      contrlStatus: "not_required",
      aperakStatus: "not_required",
      utiltsErrStatus: "not_required",
    };
  }

  if (params.family === "CONTRL") {
    return {
      requiresContrl: false,
      requiresAperak: false,
      contrlStatus: "not_required",
      aperakStatus: "not_required",
      utiltsErrStatus: "not_required",
    };
  }

  if (params.family === "APERAK") {
    return {
      requiresContrl: true,
      requiresAperak: false,
      contrlStatus: params.direction === "outbound" ? "pending" : "pending",
      aperakStatus: "not_required",
      utiltsErrStatus: "not_required",
    };
  }

  if (params.family === "UTILTS_ERR") {
    return {
      requiresContrl: false,
      requiresAperak: false,
      contrlStatus: "not_required",
      aperakStatus: "not_required",
      utiltsErrStatus: "not_required",
    };
  }

  return {
    requiresContrl: true,
    requiresAperak: true,
    contrlStatus: params.direction === "outbound" ? "pending" : "pending",
    aperakStatus: params.direction === "outbound" ? "pending" : "pending",
    utiltsErrStatus: params.family === "UTILTS" ? "pending" : "not_required",
  };
}

// A standalone file has no database link. Verify the actual UNH profile
// against the registered association before applying the normal version rules.
function aperakFileVersion(rawPayload: string, version: string | null, direction: EdielDirection) {
  const wire = tokenizeEdifact(rawPayload);
  const headers = wire.segments.filter(segment => segment.tag === "UNH");
  if (headers.length !== 1) throw new Error("APERAK kräver ett entydigt meddelandehuvud.");
  const descriptor = segmentComposite(headers[0], 2, wire.una);
  const association = descriptor[4];
  const referenceDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date());
  const source = edielVersionFamilyForAssociation(association, referenceDate);
  if (!source || !association || association !== version) {
    throw new Error("Källfamiljen för APERAK kan inte fastställas.");
  }
  const profile = classifyCanonicalInboundAck(parseEdifactPayload(rawPayload)).profile;
  const selection = selectRulebookVersion({ family: "APERAK", sourceMessageFamily: source, referenceDate });
  const expected = selection.messageTypeToken.split(":");
  if (profile !== (source === "PRODAT" ? "PRODAT_16_B" : "UTILTS_25_A") ||
      descriptor.length !== expected.length || expected.slice(0, 4).some((value, i) => descriptor[i] !== value)) {
    throw new Error("Meddelandehuvudet stämmer inte med källfamiljen för APERAK.");
  }
  const allowed = direction === "inbound"
    ? selection.acceptedVersions.includes(association)
    : selection.selectedVersion === association;
  if (!allowed) throw new Error("Versionen av APERAK är inte tillåten för riktningen.");
  return selection;
}

async function withVersionValidation(params: {
  parsed: ParsedEdielFile;
  direction: EdielDirection;
  mode: EdielFileEngineMode;
  rawPayload: string;
  fileName?: string | null;
}) {
  const report = {
    ...(params.parsed.validationReport ?? {}),
  } as Record<string, unknown>;

  const warnings = Array.isArray(report.warnings) ? [...report.warnings] : [];
  const errors = Array.isArray(report.errors) ? [...report.errors] : [];

  let resolvedVersion: string | null = params.parsed.messageVersion;
  let acceptedVersions: string[] = [];

  if (params.parsed.messageFamily === "APERAK") {
    const selection = aperakFileVersion(params.rawPayload, params.parsed.messageVersion, params.direction);
    if (params.direction === "outbound") resolvedVersion = selection.selectedVersion;
    else acceptedVersions = selection.acceptedVersions;
  } else if (params.direction === "outbound") {
    resolvedVersion = await resolveOutboundMessageVersion({
      family: params.parsed.messageFamily,
      code: params.parsed.messageCode,
      standard: params.parsed.messageStandard,
      fallback: params.parsed.messageVersion,
      environment: params.mode === "production_dry_run" ? "production" : "test",
    });

    if (
      params.parsed.messageVersion &&
      resolvedVersion &&
      params.parsed.messageVersion !== resolvedVersion
    ) {
      warnings.push(
        `Filens version ${params.parsed.messageVersion} skiljer sig från runtime-version ${resolvedVersion}.`,
      );
    }
  } else {
    // The shared parser already validates technical AI/BI against its source
    // profile. Registry rows are not version authority for this inbound format.
    const acceptedVersionRows = params.parsed.messageStandard === "ai_list"
      ? [{ version_code: AI_LIST_FORMAT_VERSION }]
      : await resolveInboundAcceptedVersions({
          family: params.parsed.messageFamily,
          code: params.parsed.messageCode,
          standard: params.parsed.messageStandard,
        });

    acceptedVersions = acceptedVersionRows
      .map((row) => row.version_code)
      .filter(
        (versionCode): versionCode is string =>
          typeof versionCode === "string" && versionCode.length > 0,
      );

    if (
      params.parsed.messageVersion &&
      acceptedVersions.length > 0 &&
      !acceptedVersions.includes(params.parsed.messageVersion)
    ) {
      errors.push(
        `Inbound version ${params.parsed.messageVersion} är inte accepterad. Accepterade versioner: ${acceptedVersions.join(", ")}.`,
      );
    }
  }

  return {
    resolvedVersion,
    validationReport: {
      ...report,
      ok: errors.length === 0,
      warnings,
      errors,
      resolvedVersion,
      acceptedVersions,
    },
  };
}

export async function registerEdielFile(
  params: RegisterFileParams,
): Promise<EdielFileEngineRegisterResult> {
  const mode = params.mode ?? "tgt";
  const rawPayload = normalizeRawPayload(params.rawPayload);
  if (!rawPayload) throw new Error("Filen är tom.");

  const parsed = parseEdielFile(rawPayload, params.fileName);

  if (parsed.messageFamily === "OTHER") {
    const preview = rawPayload.slice(0, 240).replace(/\s+/g, " ");
    throw new Error(
      `Filen kunde inte identifieras som PRODAT, UTILTS, APERAK, CONTRL eller AI_LIST. Kontrollera att du klistrar in ren EDIFACT-fil från UNA/UNB/UNH utan JSON-citat eller escaped \\n. Förhandsvisning: ${preview}`,
    );
  }

  const version = await withVersionValidation({
    parsed,
    direction: params.direction,
    mode,
    rawPayload,
    fileName: params.fileName,
  });

  const ack = ackStatusesFor({
    direction: params.direction,
    family: parsed.messageFamily,
    messageCode: parsed.messageCode,
  });

  const requiresSystemTestContext = mode === "tgt" || mode === "agt";
  const ownActorEdielId = trimOrNull(params.ownActorEdielId);
  const ownActorName = trimOrNull(params.ownActorName);
  const testPortalEdielId = trimOrNull(params.testPortalEdielId);
  const testPortalName =
    trimOrNull(params.testPortalName) ??
    (mode === "agt"
      ? "Edielportalen AGT"
      : mode === "tgt"
        ? "Edielportalen TGT"
        : null);
  const testPortalEmail = trimOrNull(params.testPortalEmail);
  const testPortalReceiverSubAddress = trimOrNull(
    params.testPortalReceiverSubAddress,
  );
  const testPortalSenderSubAddress = trimOrNull(
    params.testPortalSenderSubAddress,
  );

  if (requiresSystemTestContext && !ownActorEdielId) {
    throw new Error(
      "Systemtest/TGT kräver att bolagets test-Ediel-ID hämtas från ediel_actor_settings. Ingen hårdkodad aktör får användas.",
    );
  }

  if (requiresSystemTestContext && !testPortalEdielId) {
    throw new Error(
      "Systemtest/TGT kräver DB-konfigurerad testportal i ediel_system_test_settings. Ingen hårdkodad testmottagare får användas.",
    );
  }

  if (mode === "agt" && params.direction === "inbound") {
    const wire = tokenizeEdifact(rawPayload);
    const unb = wire.segments.filter(segment => segment.tag === "UNB");
    if (unb.length !== 1 || segmentComposite(unb[0], 2, wire.una)[0] !== testPortalEdielId ||
        segmentComposite(unb[0], 3, wire.una)[0] !== ownActorEdielId ||
        parsed.senderEdielId !== testPortalEdielId || parsed.receiverEdielId !== ownActorEdielId) {
      throw new Error("AGT-originalets avsändare eller mottagare stämmer inte med testprofilen.");
    }
  }

  const technicalList = parsed.messageFamily === 'AI_LIST' ? parseAiBiTechnicalFile(rawPayload) : null;
  const senderEdielId = technicalList
    ? params.direction === 'inbound' ? technicalList.header.networkEdielId : technicalList.header.supplierEdielId
    :
    parsed.senderEdielId ??
    (params.direction === "outbound" ? ownActorEdielId : testPortalEdielId);

  const receiverEdielId = technicalList
    ? params.direction === 'inbound' ? technicalList.header.supplierEdielId : technicalList.header.networkEdielId
    :
    parsed.receiverEdielId ??
    (params.direction === "outbound" ? testPortalEdielId : ownActorEdielId);

  const input: CreateEdielMessageInput = {
    actorUserId: params.actorUserId,
    companyId: params.companyId ?? null,
    direction: params.direction,
    messageStandard: parsed.messageStandard,
    messageFamily: parsed.messageFamily,
    messageCode: parsed.messageCode,
    messageVersion: version.resolvedVersion ?? parsed.messageVersion,
    processType: parsed.processType,
    environment: mode === "production_dry_run" ? "production" : "test",
    testFlag: mode === "production_dry_run" ? 0 : 1,
    status: params.direction === "outbound" ? "prepared" : "received",
    transportType: "manual_upload",
    mailbox: params.mailbox ?? "file-engine",
    mailboxMessageId:
      params.mailboxMessageId ??
      `${params.direction}-${parsed.interchangeReference ?? parsed.externalReference ?? Date.now()}`,
    senderEdielId,
    senderName:
      senderEdielId === ownActorEdielId
        ? ownActorName
        : senderEdielId === testPortalEdielId
          ? testPortalName
          : null,
    senderSubAddress:
      parsed.senderSubAddress ??
      (params.direction === "outbound" && parsed.messageFamily === "PRODAT"
        ? testPortalSenderSubAddress
        : null),
    receiverEdielId,
    receiverName:
      receiverEdielId === testPortalEdielId
        ? testPortalName
        : receiverEdielId === ownActorEdielId
          ? ownActorName
          : null,
    receiverSubAddress:
      parsed.receiverSubAddress ??
      (params.direction === "outbound" && parsed.messageFamily === "PRODAT"
        ? testPortalReceiverSubAddress
        : null),
    senderEmail: params.senderEmail ?? null,
    receiverEmail:
      params.receiverEmail ??
      (params.direction === "outbound" && (mode === "tgt" || mode === "agt")
        ? testPortalEmail
        : null),
    subject: params.subject ?? null,
    fileName: params.fileName ?? inferFileName(parsed),
    mimeType:
      parsed.messageStandard === "ai_list"
        ? "text/csv; charset=utf-8"
        : "application/edifact",
    interchangeReference: parsed.interchangeReference,
    externalReference: parsed.externalReference,
    correlationReference: parsed.correlationReference,
    transactionReference: parsed.transactionReference,
    applicationReference:
      parsed.applicationReference ??
      (parsed.messageFamily === "PRODAT" && (mode === "tgt" || mode === "agt")
        ? EDIEL_TGT_PRODAT_APPLICATION_REFERENCE
        : null),
    originalMessageId: parsed.originalMessageId,
    originalTransactionId: parsed.originalTransactionId,
    originalMessageCode: parsed.originalMessageCode,
    rawPayload,
    parsedPayload: {
      ...parsed.parsedPayload,
      fileEngine: {
        mode,
        direction: params.direction,
        activeActorEdielId: ownActorEdielId,
        testPortalEdielId,
        systemTestSettingsSource: requiresSystemTestContext
          ? "ediel_system_test_settings"
          : null,
      },
    },
    validationReport: version.validationReport,
    requiresContrl: ack.requiresContrl,
    requiresAperak: ack.requiresAperak,
    contrlStatus: ack.contrlStatus,
    aperakStatus: ack.aperakStatus,
    utiltsErrStatus: ack.utiltsErrStatus,
    ackOutcome: parsed.ackOutcome,
    syntaxCheckStatus: parsed.syntaxCheckStatus,
    functionalCheckStatus: parsed.functionalCheckStatus,
    failureReason:
      (version.validationReport.errors as string[] | undefined)?.join(" | ") ||
      null,
    messageReceivedAt:
      params.direction === "inbound" ? new Date().toISOString() : null,
    messageSentAt: null,
    ackDueAt:
      ack.requiresContrl || ack.requiresAperak
        ? addEdielAckDeadline(new Date()).toISOString()
        : null,
  };

  const message =
    params.direction === "inbound"
      ? await registerInboundCanonicalMessage({
          actorUserId: params.actorUserId,
          input,
        })
      : await createCanonicalOutboundMessage({
          actorUserId: params.actorUserId,
          requestType:
            parsed.messageFamily === "UTILTS"
              ? "meter_values"
              : "supplier_switch",
          baseInput: input,
        });

  await createEdielMessageEvent({
    actorUserId: params.actorUserId,
    edielMessageId: message.id,
    eventType: params.direction === "inbound" ? "received" : "prepared",
    eventStatus:
      ((version.validationReport.errors as string[] | undefined)?.length ?? 0) >
      0
        ? "warning"
        : "success",
    message:
      params.direction === "inbound"
        ? "Fil registrerad via filbaserad Ediel-motor."
        : "Outbound fil registrerad som prepared via filbaserad Ediel-motor.",
    payload: {
      fileEngine: true,
      mode,
      fileName: params.fileName ?? null,
      activeActorEdielId: ownActorEdielId,
      testPortalEdielId,
      systemTestIdentitySource: requiresSystemTestContext
        ? "ediel_system_test_settings"
        : null,
      warnings: version.validationReport.warnings ?? [],
      errors: version.validationReport.errors ?? [],
    },
  });

  // The importing action owns AGT case selection. Running a second global
  // sync here would attach or send before the selected run was checked.
  return {
    id: message.id,
    direction: message.direction,
    status: message.status,
    messageFamily: message.message_family,
    messageCode: String(message.message_code),
    messageVersion: message.message_version,
    senderEdielId: message.sender_ediel_id,
    receiverEdielId: message.receiver_ediel_id,
    interchangeReference: message.interchange_reference,
    transactionReference: message.transaction_reference,
    externalReference: message.external_reference,
    applicationReference: message.application_reference,
    warnings: (version.validationReport.warnings as string[] | undefined) ?? [],
    errors: (version.validationReport.errors as string[] | undefined) ?? [],
    duplicateOrExisting:
      message.created_at !== message.updated_at &&
      params.direction === "inbound",
  };
}

function inferFileName(parsed: ParsedEdielFile): string {
  const extension = parsed.messageStandard === "ai_list" ? "csv" : "edi";
  return `${parsed.messageFamily}_${parsed.messageCode}_${parsed.externalReference ?? Date.now()}.${extension}`;
}

export function getFileEngineTestcaseTemplates() {
  return [
    {
      suite: "PRODAT",
      role: "supplier",
      code: "1.2",
      title: "Z03/Z04 leverantörsbyte med positiv APERAK",
      focus:
        "Skapa Z03, ta emot CONTRL + APERAK + Z04, skicka CONTRL + APERAK.",
    },
    {
      suite: "PRODAT",
      role: "supplier",
      code: "1.3",
      title: "Negativ APERAK efter Z03",
      focus:
        "Verifierar att systemet hanterar negativ APERAK utan att skapa dubbel APERAK.",
    },
    {
      suite: "PRODAT",
      role: "supplier",
      code: "1.5",
      title: "Syntaxfel och negativ CONTRL",
      focus: "Verifierar syntaxfel, negativ CONTRL och larm i kontrolltornet.",
    },
    {
      suite: "UTILTS",
      role: "supplier",
      code: "U2.1",
      title: "Mottagning av korrekt UTILTS E66",
      focus: "Läs in mätvärdesfil, skapa CONTRL och positiv APERAK.",
    },
    {
      suite: "UTILTS",
      role: "supplier",
      code: "U2.2",
      title: "Felaktig UTILTS E66",
      focus: "Verifierar negativ APERAK eller UTILTS-ERR beroende på feltyp.",
    },
  ];
}
