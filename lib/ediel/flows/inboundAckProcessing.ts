// lib/ediel/flows/inboundAckProcessing.ts

import { qualifyInboundAckSourceCandidates, readInboundAckSourceCorrelation, readPhysicalAckSourceCorrelation } from '@/lib/ediel/ack/sourceCorrelation';
import {readCommittedInboundAck,type CommittedInboundAck} from '@/lib/ediel/ack/committedInboundAck';
import { readSwitchHeldAfterZ04, recordNegativeAckAfterZ04 } from '@/lib/ediel/ack/negativeAckAfterZ04';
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
import type { SupplierSwitchRequestRow } from "@/lib/operations/types";
import { syncCustomerCaseCancellationAck } from "@/lib/customer-cases/db";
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
    const companyId = params.sourceMessage.company_id ?? null;
    const recordIfHeld = async () => {
      const heldSwitch = companyId ? await readSwitchHeldAfterZ04(companyId, current.id) : null;
      if (!companyId || !heldSwitch) return false;
      await recordNegativeAckAfterZ04({
        companyId,
        switchRequest: heldSwitch,
        ackMessageId: params.ackMessage.id,
        ackFamily: params.ackMessage.message_family as InboundAckFamily,
        wholeOriginalRefused: true,
        outboundRequestId: params.outboundRequest?.id ?? null,
        inboundEmailMessageId: params.ackMessage.inbound_email_message_id ?? null,
        actorUserId: params.actorUserId,
      });
      return true;
    };
    if (await recordIfHeld()) return current;

    // A Z04 may be carried out after the read. The write itself then stops.
    const updated = await updateSupplierSwitchRequestStatus(supabase, {
      requestId: current.id,
      status: "failed",
      refusal: {},
      failureReason:
        params.failureReason ??
        `${params.ackMessage.message_family} negativ kvittens.`,
      externalReference:
        params.ackMessage.external_reference ??
        current.external_reference ??
        null,
    });
    if (!updated) {
      await recordIfHeld();
      return current;
    }

    await createSupplierSwitchEvent(supabase, {
      switchRequestId: current.id,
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

/** The refused object is the switch's own: the same LI, or the only object when the receipt names no LI. */
function refusesOwnZ03Object(ackMessage: EdielMessageRow, sourceMessage: EdielMessageRow, lineReference: string | null): boolean {
  if (ackMessage.message_family !== "APERAK" || sourceMessage.message_family !== "PRODAT" || sourceMessage.message_code !== "Z03") return false;
  const outcomes = readPhysicalAckSourceCorrelation(ackMessage, sourceMessage).prodatObjectOutcomes ?? [];
  return outcomes.some((own) => own.outcome === "negative"
    && (own.lineItemReference !== null ? own.lineItemReference === lineReference : outcomes.length === 1));
}

const SWITCH_STATUSES_OPEN_FOR_REFUSAL: readonly string[] = ["draft", "prepared", "queued", "submitted"];

/**
 * Ends the switch when the grid company refused its own object, and completes a refusal that was
 * interrupted after the receipt was saved. Only the switch's current Z03 counts, so an old receipt
 * never moves a switch that has been sent again.
 */
async function applyRefusalToCurrentSwitch(params: {
  actorUserId: string;
  ackMessage: EdielMessageRow;
  sourceMessage: EdielMessageRow;
  wholeSourceRejected: boolean;
  failureReason: string | null;
}): Promise<SupplierSwitchRequestRow | null> {
  const { ackMessage, sourceMessage } = params;
  const companyId = sourceMessage.company_id;
  if (!companyId || sourceMessage.message_family !== "PRODAT" || sourceMessage.message_code !== "Z03") return null;
  const outboundRequest = !sourceMessage.switch_request_id && sourceMessage.outbound_request_id
    ? await getOutboundRequestById(sourceMessage.outbound_request_id) : null;
  const switchRequestId = resolveSwitchRequestId({ sourceMessage, outboundRequest });
  const current = switchRequestId ? await getSwitchRequestById(switchRequestId, companyId) : null;
  if (!current || current.outbound_z03_message_id !== sourceMessage.id) return null;
  if (!params.wholeSourceRejected && !refusesOwnZ03Object(ackMessage, sourceMessage, current.rff_li_reference ?? null)) return null;

  const recordIfHeld = async () => {
    const held = await readSwitchHeldAfterZ04(companyId, current.id);
    if (!held) return false;
    await recordNegativeAckAfterZ04({
      companyId, switchRequest: held, ackMessageId: ackMessage.id, ackFamily: ackMessage.message_family as InboundAckFamily,
      wholeOriginalRefused: params.wholeSourceRejected, outboundRequestId: sourceMessage.outbound_request_id ?? null,
      inboundEmailMessageId: ackMessage.inbound_email_message_id ?? null, actorUserId: params.actorUserId,
    });
    return true;
  };
  if (await recordIfHeld()) return current;
  if (!SWITCH_STATUSES_OPEN_FOR_REFUSAL.includes(current.status)) return current;

  // The conditions above are checked again in the write itself, so an accepted switch never becomes failed.
  const updated = await updateSupplierSwitchRequestStatus(supabaseService, {
    requestId: current.id, status: "failed",
    refusal: { openStatuses: SWITCH_STATUSES_OPEN_FOR_REFUSAL, outboundZ03MessageId: sourceMessage.id },
    failureReason: params.failureReason ?? `${ackMessage.message_family} negativ kvittens.`,
    externalReference: ackMessage.external_reference ?? current.external_reference ?? null,
  });
  if (!updated) { await recordIfHeld(); return current; }
  await createSupplierSwitchEvent(supabaseService, {
    switchRequestId: current.id, eventType: "ediel_ack_received", eventStatus: "failed",
    message: `${ackMessage.message_family} negativ kvittens mottagen. Switch markerad som failed.`,
    payload: { sourceEdielMessageId: sourceMessage.id, ackEdielMessageId: ackMessage.id, outcome: "negative", wholeSourceRejected: params.wholeSourceRejected },
  });
  return updated;
}

/** A saved receipt is never evaluated again, but what it means for the switch must be completed. */
export async function completeCommittedRefusal(params: {
  actorUserId: string;
  ackMessage: EdielMessageRow;
  committed: CommittedInboundAck;
}): Promise<void> {
  if (params.committed.kind !== "exact_receipt" || params.committed.result.outcome !== "negative") return;
  const { sourceMessage, wholeSourceRejected, failureReason } = params.committed.result;
  await applyRefusalToCurrentSwitch({ actorUserId: params.actorUserId, ackMessage: params.ackMessage, sourceMessage, wholeSourceRejected, failureReason });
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
}): Promise<AckProcessResult> {
  const actorUserId = ensureActorUserId(params.actorUserId);
  const ackMessage = params.message;

  if (!isInboundAckFamily(ackMessage.message_family)) {
    throw new Error(`Meddelande ${ackMessage.id} är inte inbound ack-family.`);
  }

  const committed=await readCommittedInboundAck({actorUserId,message:ackMessage});
  if(committed) {
    if(committed.kind==='legacy_diagnostic') return {ackMessage,sourceMessage:null,outcome:committed.outcome,finalAckReached:null,wholeSourceRejected:null,sourceAccepted:null,summaryUnavailable:true,outboundRequestId:null,switchRequestId:null,gridOwnerDataRequestId:null};
    await completeCommittedRefusal({actorUserId,ackMessage,committed});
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

  const sourcePatch = await patchSourceMessageFromAck({
    actorUserId,
    sourceMessage,
    ackMessage,
    outcome,
  });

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
  }) : outcome === "negative" ? await applyRefusalToCurrentSwitch({
    actorUserId,
    ackMessage,
    sourceMessage,
    wholeSourceRejected: false,
    failureReason: buildAckFailureReason(ackMessage, outcome),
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
