// lib/ediel/flows/inboundAckProcessing.ts

import { holdContrlAfterResend } from '@/lib/ediel/outbox/holdContrlAfterResend';
import { qualifyInboundAckSourceCandidates, readInboundAckSourceCorrelation } from '@/lib/ediel/ack/sourceCorrelation';
import {readCommittedInboundAck} from '@/lib/ediel/ack/committedInboundAck';
import { supabaseService } from "@/lib/supabase/service";
import type {
  EdielMessageFamily,
  EdielMessageRow,
} from "@/lib/ediel/types";
import {
  createEdielMessageEvent,
  linkEdielMessage,
  updateEdielMessageStatus,
} from "@/lib/ediel/db";
import {
  getGridOwnerDataRequestById,
  ensureActorUserId,
} from "@/lib/ediel/flows/shared";
import {
  getOutboundRequestById,
  applyGridOwnerProviderStatus,
  applyEdielOutboundProviderStatus,
} from "@/lib/cis/db";
import { formatErrorMessage } from "@/lib/errors";
import type {
  GridOwnerDataRequestRow,
  OutboundRequestRow,
} from "@/lib/cis/types";
import {
  createSupplierSwitchEvent,
  updateSupplierSwitchRequestStatus,
} from "@/lib/operations/db";
import { switchAwaitsConfirmation, switchRejectedByAck, type SupplierSwitchRequestRow } from "@/lib/operations/types";
import { finishDecidedContrlCancellation, syncCustomerCaseCancellationAck } from "@/lib/customer-cases/db";
import { syncActorTestingForMessage } from "@/lib/ediel/actorTestingEngine";

type InboundAckFamily = Extract<
  EdielMessageFamily,
  "CONTRL" | "APERAK" | "UTILTS_ERR"
>;
type InboundAckOutcome = "positive" | "negative";

type AckProcessResult = {
  ackMessage: EdielMessageRow;
  sourceMessage: EdielMessageRow | null;
  outcome: InboundAckOutcome;
  finalAckReached: boolean | null;
  wholeSourceRejected: boolean | null;
  sourceAccepted: boolean | null;
  summaryUnavailable?: true;
  outboundRequestId: string | null;
  switchRequestId: string | null;
  gridOwnerDataRequestId: string | null;
};

const ACK_FAMILIES: readonly InboundAckFamily[] = [
  "CONTRL",
  "APERAK",
  "UTILTS_ERR",
];
function isInboundAckFamily(
  value: string | null | undefined,
): value is InboundAckFamily {
  return Boolean(value && (ACK_FAMILIES as readonly string[]).includes(value));
}

function stringOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isUuidLike(value: string | null): value is string {
  return Boolean(
    value &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    ),
  );
}

function uniqueStrings(values: Array<string | null | undefined>): string[] {
  return [
    ...new Set(
      values.filter((value): value is string => Boolean(value && value.trim())),
    ),
  ];
}

function inferInboundAckOutcome(message: EdielMessageRow): InboundAckOutcome {
  return readInboundAckSourceCorrelation(message).classification.outcome as InboundAckOutcome;
}

function buildAckFailureReason(
  message: EdielMessageRow,
  outcome: InboundAckOutcome,
): string | null {
  if (outcome === "positive") return null;

  const payload = message.parsed_payload ?? {};

  return (
    stringOrNull(payload.errorText) ??
    stringOrNull(payload.errorMessage) ??
    stringOrNull(payload.messageText) ??
    stringOrNull(payload.reason) ??
    stringOrNull(message.failure_reason) ??
    `${message.message_family} mottagen med negativ kvittens.`
  );
}

function readReferenceCandidates(message: EdielMessageRow): string[] {
  try { return uniqueStrings(readInboundAckSourceCorrelation(message).lookupReferences.map(reference => reference.value)); }
  catch { return []; }
}

function isActorTestingAckCandidate(message: EdielMessageRow): boolean {
  const parsed = message.parsed_payload ?? {};
  const report = message.validation_report ?? {};
  const fileEngine = parsed.fileEngine as { mode?: unknown } | undefined;
  const systemTest = parsed.systemTest as { suite?: unknown } | undefined;

  return (
    message.direction === "inbound" &&
    message.environment === "test" &&
    (fileEngine?.mode === "agt" ||
      report.fileEngineMode === "agt" ||
      String(systemTest?.suite ?? "").toUpperCase() === "AGT")
  );
}

async function syncActorTestingAckSafely(params: {
  actorUserId: string;
  message: EdielMessageRow;
  phase: "unmatched_ack" | "matched_ack";
}) {
  if (!isActorTestingAckCandidate(params.message)) return null;

  try {
    const synced = await syncActorTestingForMessage({
      actorUserId: params.actorUserId,
      edielMessage: params.message,
      autoRespond: false,
      autoSend: false,
    });

    if (synced) {
      await createEdielMessageEvent({
        actorUserId: params.actorUserId,
        edielMessageId: params.message.id,
        eventType: "linked",
        eventStatus: "success",
        message:
          "Inbound kvittens synkades automatiskt till Aktörstest & Produktionssättning.",
        payload: {
          actorTestingGlobalHook: true,
          phase: params.phase,
          companyId: synced.companyId,
          testKey: synced.testKey,
          status: synced.status,
        },
      });
    }

    return synced;
  } catch (error) {
    await createEdielMessageEvent({
      actorUserId: params.actorUserId,
      edielMessageId: params.message.id,
      eventType: "manual_note",
      eventStatus: "warning",
      message:
        "Aktörstest-synk kunde inte köras automatiskt för inbound kvittens.",
      payload: {
        actorTestingGlobalHook: true,
        phase: params.phase,
        error: formatErrorMessage(error, "Aktörstest-synk för kvittens misslyckades."),
      },
    }).catch(() => null);

    return null;
  }
}

async function findSourceMessageForInboundAck(message:EdielMessageRow):Promise<EdielMessageRow|null> {
 const {data,error}=await supabaseService.rpc('gridex_read_inbound_ack_source_v1',{p_company_id:message.company_id,p_environment:message.environment,p_ack_message_id:message.id});
 if(error) throw error;
 if(data===null) return null;
 const source=data?.sourceMessage as EdielMessageRow|undefined;
 if(data?.version!==1 || !source || !isUuidLike(source.id)) throw new Error('ack_original_source_read_invalid');
 const qualified=qualifyInboundAckSourceCandidates({ackMessage:message,candidates:[source],expectedCompanyId:message.company_id});
 return qualified.status==='unique' ? qualified.sourceMessage : null;
}

async function patchSourceMessageFromAck(params: {actorUserId: string; sourceMessage: EdielMessageRow; ackMessage: EdielMessageRow; outcome: InboundAckOutcome}) {
  const {data, error} = await supabaseService.rpc('gridex_apply_inbound_ack_source_v1', {
    p_company_id: params.sourceMessage.company_id, p_environment: params.sourceMessage.environment,
    p_ack_message_id: params.ackMessage.id, p_source_message_id: params.sourceMessage.id, p_actor_user_id: params.actorUserId,
  });
  if (error) throw error;
  const result = data as {version?: unknown; sourceMessage?: EdielMessageRow; outcome?: unknown; finalAckReached?: unknown; wholeSourceRejected?: unknown; sourceAccepted?: unknown; failureReason?: unknown} | null;
  if (!result || result.version !== 1 || !result.sourceMessage || result.sourceMessage.id !== params.sourceMessage.id
    || result.sourceMessage.company_id !== params.sourceMessage.company_id || result.outcome !== params.outcome
    || typeof result.finalAckReached !== 'boolean' || typeof result.wholeSourceRejected !== 'boolean' || typeof result.sourceAccepted !== 'boolean') throw new Error('ack_atomic_source_receipt_invalid');
  return {updated: result.sourceMessage, finalAckReached: result.finalAckReached, wholeSourceRejected: result.wholeSourceRejected, sourceAccepted: result.sourceAccepted,
    failureReason: typeof result.failureReason === 'string' ? result.failureReason : null};
}

async function getSwitchRequestById(
  id: string,
  companyId?: string | null,
): Promise<SupplierSwitchRequestRow | null> {
  if (!companyId) return null;

  const { data, error } = await supabaseService
    .from("supplier_switch_requests")
    .select("*")
    .eq("id", id)
    .eq("company_id", companyId)
    .maybeSingle();

  if (error) throw error;
  return (data as SupplierSwitchRequestRow | null) ?? null;
}

function resolveSwitchRequestId(params: {
  sourceMessage: EdielMessageRow;
  outboundRequest: OutboundRequestRow | null;
}): string | null {
  if (params.sourceMessage.switch_request_id)
    return params.sourceMessage.switch_request_id;
  if (
    params.outboundRequest?.source_type === "supplier_switch_request" &&
    params.outboundRequest.source_id
  ) {
    return params.outboundRequest.source_id;
  }
  return null;
}

function resolveGridOwnerDataRequestId(params: {
  sourceMessage: EdielMessageRow;
  outboundRequest: OutboundRequestRow | null;
}): string | null {
  if (params.sourceMessage.grid_owner_data_request_id)
    return params.sourceMessage.grid_owner_data_request_id;
  if (
    params.outboundRequest?.source_type === "grid_owner_data_request" &&
    params.outboundRequest.source_id
  ) {
    return params.outboundRequest.source_id;
  }
  return null;
}

async function syncOutboundRequestFromInboundAck(params: {
  actorUserId: string;
  sourceMessage: EdielMessageRow;
  ackMessage: EdielMessageRow;
  outcome: InboundAckOutcome;
  finalAckReached: boolean;
  failureReason: string | null;
}): Promise<OutboundRequestRow | null> {
  if (!params.sourceMessage.outbound_request_id) return null;

  const outbound = await getOutboundRequestById(params.sourceMessage.outbound_request_id);
  if (!outbound) return null;
  if (!outbound.company_id || (params.sourceMessage.company_id && params.sourceMessage.company_id !== outbound.company_id)) {
    throw new Error('Utskickets bolag stämmer inte med Ediel-källan.');
  }

  const negative = params.outcome === "negative";
  if (!negative && !params.finalAckReached) return outbound;

  return applyEdielOutboundProviderStatus({
    actorUserId: params.actorUserId,
    companyId: outbound.company_id,
    outboundRequestId: outbound.id,
    status: negative ? "failed" : "acknowledged",
    externalReference: params.ackMessage.external_reference ?? null,
    failureReason: negative
      ? params.failureReason ?? `${params.ackMessage.message_family} negativ kvittens.`
      : null,
    responsePatch: {
      inboundAckMessageId: params.ackMessage.id,
      inboundAckFamily: params.ackMessage.message_family,
      inboundAckOutcome: params.outcome,
      ...(!negative ? { acknowledgedVia: "inbound_ediel_ack" } : {}),
    },
    sentAtBackfill: !negative ? {
      sourceMessageId: params.sourceMessage.id,
      ackMessageId: params.ackMessage.id,
    } : undefined,
  });
}

async function syncSwitchFromInboundAck(params: {
  actorUserId: string;
  sourceMessage: EdielMessageRow;
  ackMessage: EdielMessageRow;
  outboundRequest: OutboundRequestRow | null;
  outcome: InboundAckOutcome;
  finalAckReached: boolean;
  failureReason: string | null;
}) {
  const switchRequestId = resolveSwitchRequestId({
    sourceMessage: params.sourceMessage,
    outboundRequest: params.outboundRequest,
  });

  if (!switchRequestId) return null;

  const current = await getSwitchRequestById(
    switchRequestId,
    params.sourceMessage.company_id ?? null,
  );
  if (!current) return null;

  const supabase = supabaseService;

  if (params.outcome === "negative") {
    // Mottagningen har redan satt bytet till avvisat för samma slags kvittens. Det slutar här som misslyckat.
    if (!switchAwaitsConfirmation(current) && !switchRejectedByAck(current)) {
      // Bytet är redan bekräftat, återtaget eller avslutat. Kvittensen sparas i historiken och ändrar inte läget.
      await createSupplierSwitchEvent(supabase, {
        switchRequestId: current.id,
        companyId: current.company_id,
        eventType: "ediel_ack_received",
        eventStatus: current.status,
        message: `${params.ackMessage.message_family} negativ kvittens mottagen. Bytets läge ändras inte.`,
        payload: {
          sourceEdielMessageId: params.sourceMessage.id,
          ackEdielMessageId: params.ackMessage.id,
          outboundRequestId: params.outboundRequest?.id ?? null,
          outcome: params.outcome,
          failureReason: params.failureReason,
        },
      });
      return current;
    }
    const updated = await updateSupplierSwitchRequestStatus(supabase, {
      requestId: current.id,
      status: "failed",
      failureReason:
        params.failureReason ??
        `${params.ackMessage.message_family} negativ kvittens.`,
      externalReference:
        params.ackMessage.external_reference ??
        current.external_reference ??
        null,
    });

    await createSupplierSwitchEvent(supabase, {
      switchRequestId: current.id,
      companyId: current.company_id,
      eventType: "ediel_ack_received",
      eventStatus: "failed",
      message: `${params.ackMessage.message_family} negativ kvittens mottagen. Switch markerad som failed.`,
      payload: {
        sourceEdielMessageId: params.sourceMessage.id,
        ackEdielMessageId: params.ackMessage.id,
        outboundRequestId: params.outboundRequest?.id ?? null,
        outcome: params.outcome,
      },
    });

    return updated;
  }

  if (
    params.finalAckReached &&
    (current.status === "draft" || current.status === "queued")
  ) {
    const updated = await updateSupplierSwitchRequestStatus(supabase, {
      requestId: current.id,
      status: "submitted",
      externalReference:
        params.ackMessage.external_reference ??
        current.external_reference ??
        null,
    });

    await createSupplierSwitchEvent(supabase, {
      switchRequestId: current.id,
      eventType: "ediel_ack_received",
      eventStatus: "submitted",
      message:
        "Ediel-kvittens mottagen. Switch är skickad och tekniskt/applikationsmässigt kvitterad.",
      payload: {
        sourceEdielMessageId: params.sourceMessage.id,
        ackEdielMessageId: params.ackMessage.id,
        outboundRequestId: params.outboundRequest?.id ?? null,
        outcome: params.outcome,
      },
    });

    return updated;
  }

  await createSupplierSwitchEvent(supabase, {
    switchRequestId: current.id,
    eventType: "ediel_ack_received",
    eventStatus: "success",
    message: params.finalAckReached
      ? "Ediel-kvittens mottagen. Switchstatus behölls eftersom den redan är längre fram i flödet."
      : "Ediel-kvittens mottagen. Väntar på resterande kvittens innan switchstatus ändras.",
    payload: {
      sourceEdielMessageId: params.sourceMessage.id,
      ackEdielMessageId: params.ackMessage.id,
      outboundRequestId: params.outboundRequest?.id ?? null,
      outcome: params.outcome,
      finalAckReached: params.finalAckReached,
      currentSwitchStatus: current.status,
    },
  });

  return current;
}

async function syncGridOwnerDataRequestFromInboundAck(params: {
  actorUserId: string;
  sourceMessage: EdielMessageRow;
  ackMessage: EdielMessageRow;
  outboundRequest: OutboundRequestRow | null;
  outcome: InboundAckOutcome;
  finalAckReached: boolean;
  failureReason: string | null;
}): Promise<GridOwnerDataRequestRow | null> {
  const requestId = resolveGridOwnerDataRequestId({
    sourceMessage: params.sourceMessage,
    outboundRequest: params.outboundRequest,
  });

  if (!requestId) return null;

  const current = await getGridOwnerDataRequestById(requestId);
  if (!current) return null;

  const negative = params.outcome === "negative";
  if (!negative && !params.finalAckReached) return current;
  if (!current.company_id || (params.sourceMessage.company_id && params.sourceMessage.company_id !== current.company_id)) {
    throw new Error('Nätägarbegärans bolag stämmer inte med Ediel-källan.');
  }

  return applyGridOwnerProviderStatus({
    actorUserId: params.actorUserId,
    companyId: current.company_id,
    requestId: current.id,
    sourceId: params.ackMessage.id,
    kind: negative ? "ediel_ack_negative" : "ediel_ack_positive",
    failureReason: negative
      ? params.failureReason ?? `${params.ackMessage.message_family} negativ kvittens.`
      : null,
    responsePatch: {
      inboundAckMessageId: params.ackMessage.id,
      inboundAckFamily: params.ackMessage.message_family,
      inboundAckOutcome: params.outcome,
      ...(!negative ? { acknowledgedVia: "inbound_ediel_ack" } : {}),
    },
  });
}

export async function processInboundAckMessage(params: {
  actorUserId: string;
  message: EdielMessageRow;
  decidedContrlMessageId?: string;
}): Promise<AckProcessResult> {
  const actorUserId = ensureActorUserId(params.actorUserId);
  const ackMessage = params.message;

  if (!isInboundAckFamily(ackMessage.message_family)) {
    throw new Error(`Meddelande ${ackMessage.id} är inte inbound ack-family.`);
  }

  if (params.decidedContrlMessageId) {
    return applyDecidedContrl(actorUserId, ackMessage, params.decidedContrlMessageId);
  }
  const committed=await readCommittedInboundAck({actorUserId,message:ackMessage});
  if(committed) {
    if(committed.kind==='legacy_diagnostic') return {ackMessage,sourceMessage:null,outcome:committed.outcome,finalAckReached:null,wholeSourceRejected:null,sourceAccepted:null,summaryUnavailable:true,outboundRequestId:null,switchRequestId:null,gridOwnerDataRequestId:null};
    const receipt=committed.result,source=receipt.sourceMessage;
    return {ackMessage,sourceMessage:source,outcome:receipt.outcome,finalAckReached:receipt.finalAckReached,wholeSourceRejected:receipt.wholeSourceRejected,sourceAccepted:receipt.sourceAccepted,
      outboundRequestId:source.outbound_request_id,switchRequestId:source.switch_request_id,gridOwnerDataRequestId:source.grid_owner_data_request_id};
  }

  const outcome = inferInboundAckOutcome(ackMessage);
  const sourceMessage = await findSourceMessageForInboundAck(ackMessage);

  await updateEdielMessageStatus({
    actorUserId,
    edielMessageId: ackMessage.id,
    status: "parsed",
    parsedPayload: {
      ...(ackMessage.parsed_payload ?? {}),
      ackOutcome: outcome,
    },
  });

  if (!sourceMessage) {
    await updateEdielMessageStatus({
      actorUserId,
      edielMessageId: ackMessage.id,
      status: outcome === "negative" ? "failed" : "validated",
      failureReason:
        outcome === "negative"
          ? (buildAckFailureReason(ackMessage, outcome) ??
            "Inbound ack saknar matchad outbound-källa.")
          : null,
      validationReport: {
        ...(ackMessage.validation_report ?? {}),
        unmatchedInboundAck: true,
        ackOutcome: outcome,
      },
    });

    await createEdielMessageEvent({
      actorUserId,
      edielMessageId: ackMessage.id,
      eventType: "manual_note",
      eventStatus: "warning",
      message:
        "Inbound kvittens kunde inte kopplas till något outbound Ediel-meddelande. Kräver manuell kontroll.",
      payload: {
        ackFamily: ackMessage.message_family,
        ackOutcome: outcome,
        referenceCandidates: readReferenceCandidates(ackMessage),
      },
    });

    await syncActorTestingAckSafely({
      actorUserId,
      message: ackMessage,
      phase: "unmatched_ack",
    });

    return {
      ackMessage,
      sourceMessage: null,
      outcome,
      finalAckReached: false,
      wholeSourceRejected: false,
      sourceAccepted: false,
      outboundRequestId: null,
      switchRequestId: null,
      gridOwnerDataRequestId: null,
    };
  }

  // Samma fil kan ha sänts två gånger. Då väntar en nekande CONTRL på en persons beslut, och inget avvisas.
  if (outcome === 'negative' && ackMessage.message_family === 'CONTRL' && ackMessage.company_id && await holdContrlAfterResend({
    companyId: ackMessage.company_id, ackMessageId: ackMessage.id, messageId: sourceMessage.id, outboundRequestId: null, context: {} })) {
    return { ackMessage, sourceMessage, outcome, finalAckReached: false, wholeSourceRejected: false, sourceAccepted: false,
      outboundRequestId: sourceMessage.outbound_request_id, switchRequestId: sourceMessage.switch_request_id, gridOwnerDataRequestId: sourceMessage.grid_owner_data_request_id };
  }

  const sourcePatch = await patchSourceMessageFromAck({
    actorUserId,
    sourceMessage,
    ackMessage,
    outcome,
  });

  await linkSourceMessage(actorUserId, sourceMessage, ackMessage);

  const allowBusinessTransition = sourcePatch.wholeSourceRejected || sourcePatch.sourceAccepted;
  const outboundRequest = allowBusinessTransition ? await syncOutboundRequestFromInboundAck({
    actorUserId,
    sourceMessage,
    ackMessage,
    outcome,
    finalAckReached: sourcePatch.finalAckReached,
    failureReason: sourcePatch.failureReason,
  }) : null;

  const switchResult = allowBusinessTransition ? await syncSwitchFromInboundAck({
    actorUserId,
    sourceMessage,
    ackMessage,
    outboundRequest,
    outcome,
    finalAckReached: sourcePatch.finalAckReached,
    failureReason: sourcePatch.failureReason,
  }) : null;

  const gridOwnerDataRequest = allowBusinessTransition ? await syncGridOwnerDataRequestFromInboundAck({
    actorUserId,
    sourceMessage,
    ackMessage,
    outboundRequest,
    outcome,
    finalAckReached: sourcePatch.finalAckReached,
    failureReason: sourcePatch.failureReason,
  }) : null;

  const customerCase = allowBusinessTransition ? await syncCustomerCaseCancellationAck({
    actorUserId,
    sourceMessage: sourcePatch.updated,
    ackMessage,
    outcome,
    finalAckReached: sourcePatch.finalAckReached,
  }) : null;

  return finishMatchedAck({ actorUserId, sourceMessage, ackMessage, outcome, sourcePatch,
    outboundRequest, switchResult, gridOwnerDataRequest, customerCase });
}

async function linkSourceMessage(actorUserId: string, sourceMessage: EdielMessageRow, ackMessage: EdielMessageRow) {
  await linkEdielMessage({
    actorUserId,
    edielMessageId: ackMessage.id,
    relatedMessageId: sourceMessage.id,
    outboundRequestId: sourceMessage.outbound_request_id,
    switchRequestId: sourceMessage.switch_request_id,
    gridOwnerDataRequestId: sourceMessage.grid_owner_data_request_id,
    partnerExportId: sourceMessage.partner_export_id,
    customerId: sourceMessage.customer_id,
    siteId: sourceMessage.site_id,
    meteringPointId: sourceMessage.metering_point_id,
    gridOwnerId: sourceMessage.grid_owner_id,
    communicationRouteId: sourceMessage.communication_route_id,
  });
}

async function finishMatchedAck(input: {
  actorUserId: string;
  sourceMessage: EdielMessageRow;
  ackMessage: EdielMessageRow;
  outcome: InboundAckOutcome;
  sourcePatch: Awaited<ReturnType<typeof patchSourceMessageFromAck>>;
  outboundRequest: OutboundRequestRow | null;
  switchResult: { id: string } | null;
  gridOwnerDataRequest: { id: string } | null;
  customerCase: { id: string } | null;
}): Promise<AckProcessResult> {
  const { actorUserId, sourceMessage, ackMessage, outcome, sourcePatch, outboundRequest,
    switchResult, gridOwnerDataRequest, customerCase } = input;
  await updateEdielMessageStatus({
    actorUserId,
    edielMessageId: ackMessage.id,
    status: outcome === "negative" ? "failed" : "validated",
    failureReason: sourcePatch.failureReason,
    validatedAt: new Date().toISOString(),
    validationReport: {
      ...(ackMessage.validation_report ?? {}),
      ackOutcome: outcome,
      matchedOutboundEdielMessageId: sourceMessage.id,
      finalAckReached: sourcePatch.finalAckReached,
      wholeSourceRejected: sourcePatch.wholeSourceRejected,
      sourceAccepted: sourcePatch.sourceAccepted,
    },
  });

  await createEdielMessageEvent({
    actorUserId,
    edielMessageId: ackMessage.id,
    eventType:
      ackMessage.message_family === "CONTRL"
        ? "contrl_received"
        : ackMessage.message_family === "APERAK"
          ? "aperak_received"
          : "utilts_err_received",
    eventStatus: outcome === "negative" ? "error" : "success",
    message:
      outcome === "negative"
        ? `${ackMessage.message_family} kopplad till outbound men innehåller negativ kvittens.`
        : `${ackMessage.message_family} kopplad till outbound och processad.`,
    payload: {
      sourceEdielMessageId: sourceMessage.id,
      outboundRequestId:
        outboundRequest?.id ?? sourceMessage.outbound_request_id,
      switchRequestId: switchResult?.id ?? sourceMessage.switch_request_id,
      gridOwnerDataRequestId:
        gridOwnerDataRequest?.id ?? sourceMessage.grid_owner_data_request_id,
      customerCaseId: customerCase?.id ?? null,
      ackOutcome: outcome,
      finalAckReached: sourcePatch.finalAckReached,
      wholeSourceRejected: sourcePatch.wholeSourceRejected,
      sourceAccepted: sourcePatch.sourceAccepted,
    },
  });

  await syncActorTestingAckSafely({
    actorUserId,
    message: ackMessage,
    phase: "matched_ack",
  });

  return {
    ackMessage,
    sourceMessage: sourcePatch.updated,
    outcome,
    finalAckReached: sourcePatch.finalAckReached,
    wholeSourceRejected: sourcePatch.wholeSourceRejected,
    sourceAccepted: sourcePatch.sourceAccepted,
    outboundRequestId: outboundRequest?.id ?? sourceMessage.outbound_request_id,
    switchRequestId: switchResult?.id ?? sourceMessage.switch_request_id,
    gridOwnerDataRequestId:
      gridOwnerDataRequest?.id ?? sourceMessage.grid_owner_data_request_id,
  };
}

// An ordinary reread must never replay a business transition. Only an explicit
// manual rejection may finish an interrupted request, using the original receipt.
async function applyDecidedContrl(actorUserId: string, ackMessage: EdielMessageRow, decidedContrlMessageId: string): Promise<AckProcessResult> {
  const companyId = ackMessage.company_id;
  if (!companyId || ackMessage.message_family !== 'CONTRL' || ackMessage.direction !== 'inbound') {
    throw new Error('ediel_contrl_decision_failed');
  }
  const prior = await readCommittedInboundAck({ actorUserId, message: ackMessage });
  if (prior && (prior.kind !== 'exact_receipt' || prior.result.outcome !== 'negative' || !prior.result.wholeSourceRejected)) {
    throw new Error('ediel_contrl_decision_failed');
  }
  const sourceMessage = prior ? prior.result.sourceMessage : await findSourceMessageForInboundAck(ackMessage);
  const hold = { companyId, ackMessageId: ackMessage.id, messageId: sourceMessage?.id ?? null,
    outboundRequestId: null, context: {}, decidedContrlMessageId };
  if (!sourceMessage || sourceMessage.id !== decidedContrlMessageId || sourceMessage.company_id !== companyId
      || (!prior && inferInboundAckOutcome(ackMessage) !== 'negative') || await holdContrlAfterResend(hold)) {
    throw new Error('ediel_contrl_decision_failed');
  }
  const { data, error } = await supabaseService.rpc('gridex_apply_decided_contrl_v1', {
    p_company_id: companyId, p_environment: ackMessage.environment, p_actor_user_id: actorUserId,
    p_ack_message_id: ackMessage.id, p_source_message_id: sourceMessage.id,
  });
  if (error) throw error;
  const receipt = data as { version: number; sourceMessage: EdielMessageRow; outboundRequest: OutboundRequestRow | null;
    outcome: string; wholeSourceRejected: boolean; sourceAccepted: boolean; finalAckReached: boolean;
    idempotent: boolean; failureReason: string | null; cancellationCaseId: string | null } | null;
  const updated = receipt?.sourceMessage, outboundRequest = receipt?.outboundRequest ?? null;
  if (!receipt || receipt.version !== 1 || receipt.outcome !== 'negative' || receipt.wholeSourceRejected !== true
      || receipt.sourceAccepted !== false || typeof receipt.finalAckReached !== 'boolean' || typeof receipt.idempotent !== 'boolean'
      || !updated || updated.id !== sourceMessage.id || updated.company_id !== companyId || updated.environment !== ackMessage.environment
      || updated.direction !== 'outbound' || updated.outbound_request_id !== sourceMessage.outbound_request_id
      || (outboundRequest?.id ?? null) !== updated.outbound_request_id
      || (outboundRequest && (outboundRequest.company_id !== companyId || outboundRequest.status !== 'failed'))) {
    throw new Error('ediel_contrl_decision_failed');
  }
  const outcome = 'negative' as const;
  const sourcePatch = { updated, finalAckReached: receipt.finalAckReached, wholeSourceRejected: true,
    sourceAccepted: false, failureReason: receipt.failureReason };
  // The request and its linked switch or grid-owner request were handled
  // together in SQL. Only a pending cancellation notice may need finishing.
  const switchRequestId = resolveSwitchRequestId({ sourceMessage: updated, outboundRequest });
  const gridOwnerDataRequestId = resolveGridOwnerDataRequestId({ sourceMessage: updated, outboundRequest });
  const customerCase = receipt.cancellationCaseId
    ? await finishDecidedContrlCancellation(receipt.cancellationCaseId, updated, ackMessage) : null;
  if (receipt.idempotent) {
    return { ackMessage, sourceMessage: updated, outcome, finalAckReached: receipt.finalAckReached, wholeSourceRejected: true,
      sourceAccepted: false, outboundRequestId: updated.outbound_request_id, switchRequestId, gridOwnerDataRequestId };
  }
  await linkSourceMessage(actorUserId, sourceMessage, ackMessage);
  return finishMatchedAck({ actorUserId, sourceMessage, ackMessage, outcome, sourcePatch, outboundRequest, customerCase,
    switchResult: switchRequestId ? { id: switchRequestId } : null,
    gridOwnerDataRequest: gridOwnerDataRequestId ? { id: gridOwnerDataRequestId } : null });
}
