/**
 * Customer Card Workflow View Model
 *
 * Computes the operational state of a customer from disparate table rows and
 * returns a structured model the UI renders directly, instead of scattering
 * EDIEL logic across React components.
 *
 * Normal company admins get plain Swedish text with no internal codes.
 * Platform admins additionally get technical details.
 */

import type { CustomerInfoRequestRow } from "@/lib/onboarding/infoRequests";
import type { CustomerSiteRow, MeteringPointRow } from "@/lib/masterdata/types";
import type { CustomerCardSnapshot } from "@/lib/customers/customerCardSnapshot";
import type { CustomerContractRow } from "@/lib/customer-contracts/types";
import type {
  PowerOfAttorneyRow,
  SupplierSwitchRequestRow,
} from "@/lib/operations/types";
import { gridexBlockerLabel } from "@/lib/ediel/businessLabels";
import type { EdielDispatchStateResult } from "@/lib/ediel/intent/dispatchState";
import type { ManualRequestSummary } from "@/lib/customer-operations/manualRequestSummary";
import type { EdielProcessNextAction } from "@/lib/ediel/operations/processNextAction";

export type WorkflowStepStatus =
  | "done"
  | "current"
  | "waiting"
  | "blocked"
  | "not_started";

export type CustomerWorkflowStep = {
  id: string;
  label: string;
  explanation: string;
  status: WorkflowStepStatus;
  timestamp?: string | null;
  blockerReason?: string | null;
  messageId?: string | null;
};

export type WorkflowPrimaryAction =
  | "request_data"
  | "continue_data_request"
  | "review_blocker"
  | "approve_and_send"
  | "dispatch_in_progress"
  | "wait_for_grid_owner"
  | "follow_supplier_switch"
  | "create_supplier_switch"
  | "no_action_required";

export type WorkflowSecondaryAction = {
  id: string;
  label: string;
  href?: string;
};

/** OPS-02: what the customer card shows the process is waiting for, taken from
 * the native process decision (reason, time basis, responsibility, blockers). */
export type CustomerCardProcessDecision = {
  cause: EdielProcessNextAction["cause"];
  responsibility: EdielProcessNextAction["responsibility"];
  waitingFor: readonly string[];
  blockers: readonly string[];
  allowedActions: EdielProcessNextAction["allowedActions"];
  summary: string;
  businessDueAt: string | null;
  technicalDueAt: string | null;
};

export type CustomerCardWorkflow = {
  primaryStatus: string;
  adminMessage: string;
  nextRequiredAction: string | null;
  primaryAction: WorkflowPrimaryAction;
  workflowSteps: CustomerWorkflowStep[];
  secondaryActions: WorkflowSecondaryAction[];
  blockerCode: string | null;
  blockerReason: string | null;
  blockerAdminMessage: string | null;
  routeStatus: string | null;
  z01Status: string | null;
  outboundStatus: string | null;
  edielMessageStatus: string | null;
  latestMessageId: string | null;
  // Null when no process decision exists for the open request's source message.
  processDecision: CustomerCardProcessDecision | null;
  // True when decisions were read but none exists for a sent request: the card
  // holds instead of deriving "waiting" from the static request status.
  processDecisionMissing: boolean;
  canShowTechnicalActions: boolean;
  canRunRepair: boolean;
  canContinueFinalization: boolean;
  technicalDetails: {
    outboundRequestId: string | null;
    edielMessageId: string | null;
    gridOwnerDataRequestId: string | null;
    communicationRouteId: string | null;
    edielRouteProfileId: string | null;
    operationId: string | null;
    customerInfoRequestId: string | null;
    blockerCode: string | null;
    routeResolutionStatus: string | null;
  };
};

function asString(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

function maybeRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function blockerToAdminMessage(
  blockerCode: string | null | undefined,
): string | null {
  if (!blockerCode) return null;
  const messages: Record<string, string> = {
    operational_route_missing:
      "Kontaktväg till nätägaren är inte klar. Plattformsadministratören behöver konfigurera Ediel-route.",
    platform_route_exists_but_not_materialized:
      "Nätägaren finns i aktörsregistret men den operativa kontaktvägen är inte aktiverad.",
    production_send_locked:
      "Produktionsutskick kräver godkännande från plattformsadministratören.",
    production_route_profile_not_ready:
      "Route profile finns men är inte produktionsklar. Granska produktionsklarhet och fortsätt finalisering när profilen är live.",
    route_profile_disabled:
      "Route profile finns men är avstängd. Aktivera profilen innan finalisering.",
    route_profile_missing:
      "Vald route saknar Ediel route profile. Skapa eller materialisera profilen.",
    certificate_missing:
      "Mottagarcertifikat saknas för krypterad Ediel-kommunikation.",
    missing_power_of_attorney: "Signerad fullmakt saknas för uppgiftsbegäran.",
    grid_area_not_verified:
      "Nätområde eller nätägare är inte verifierad för automatiskt utskick.",
    invalid_customer_site_snapshot:
      "Anläggningsuppgifterna är ofullständiga och behöver uppdateras.",
    facility_or_metering_point_missing:
      "Anläggnings-ID eller mätpunkt saknas. Systemet hämtar uppgifterna från nätägaren innan leverantörsbyte startas.",
    environment_not_resolved:
      "Systemet kunde inte avgöra om begäran gäller test- eller produktionsmiljön.",
    sender_settings_missing: "Avsändarinställning saknas i systemet.",
    stale_response_requires_review:
      "Nätägarsvar är för gammalt och kräver manuell granskning.",
  };
  return messages[blockerCode] ?? gridexBlockerLabel(blockerCode, "tenant");
}

function infoRequestToStepStatus(
  status: string | null | undefined,
): WorkflowStepStatus {
  if (!status) return "not_started";
  if (
    [
      "z01_prepared",
      "sent_to_grid_owner",
      "waiting_for_z02",
      "waiting_for_aperak",
      "waiting_for_contrl",
    ].includes(status)
  )
    return "waiting";
  if (["z02_received", "ready_for_switch", "completed"].includes(status))
    return "done";
  if (
    [
      "blocked",
      "route_missing",
      "missing_authorization",
      "manual_review_required",
    ].includes(status)
  )
    return "blocked";
  if (["draft"].includes(status)) return "not_started";
  return "current";
}

function manualRequestStepStatus(status: string | null | undefined): WorkflowStepStatus {
  const value = asString(status);
  if (!value) return "not_started";
  if (["completed", "manual_response_parsed", "received"].includes(value)) return "done";
  if (["manual_response_received", "waiting_manual_response", "waiting_response", "manual_email_sent", "sent"].includes(value)) return "waiting";
  if (["manual_email_queued", "ready_to_send_manual_email", "ready_to_send", "draft"].includes(value)) return "current";
  if (value.startsWith("blocked") || value === "needs_review" || value === "failed") return "blocked";
  return "current";
}

function requestOrNotStarted(condition: boolean, current: WorkflowStepStatus = "current"): WorkflowStepStatus {
  return condition ? current : "not_started";
}

function doneWhen(condition: boolean, fallback: WorkflowStepStatus): WorkflowStepStatus {
  return condition ? "done" : fallback;
}

export type CustomerCardWorkflowInput = {
  customerId: string;
  snapshot: CustomerCardSnapshot;
  sites: CustomerSiteRow[];
  meteringPoints: MeteringPointRow[];
  infoRequests: CustomerInfoRequestRow[];
  contracts: CustomerContractRow[];
  switchRequests: SupplierSwitchRequestRow[];
  powersOfAttorney: PowerOfAttorneyRow[];
  manualRequests?: ManualRequestSummary[];
  isPlatformAdmin: boolean;
  // Single source of truth for outbound dispatch (intent → outbox → message).
  // When provided, "waiting for grid owner" is derived from a real queued/sent
  // state, never from a legacy `ready_to_send` or a queued outbound_requests row.
  dispatchState?: EdielDispatchStateResult | null;
  // OPS-02: native process decisions keyed by Ediel source message id
  // (readEdielProcessNextActions). When provided they decide waiting, response
  // and blockers; a static `waiting_for_*` status never does.
  processDecisions?: ReadonlyMap<string, EdielProcessNextAction> | null;
};

const STATIC_WAITING_STATUSES = [
  "sent_to_grid_owner",
  "waiting_for_z02",
  "waiting_for_aperak",
  "waiting_for_contrl",
];

function processDecisionStepStatus(decision: EdielProcessNextAction): WorkflowStepStatus {
  if (decision.cause === "business_response_received") return "done";
  if (
    decision.blockers.length > 0 ||
    ["business_response_rejected", "technical_rejection", "source_context_held"].includes(decision.cause)
  )
    return "blocked";
  return "waiting";
}

export function buildCustomerCardWorkflow(
  input: CustomerCardWorkflowInput,
): CustomerCardWorkflow {
  const { snapshot, infoRequests, switchRequests, isPlatformAdmin } = input;

  const openInfoRequest =
    infoRequests.find(
      (row) => !["completed", "cancelled", "rejected"].includes(row.status),
    ) ??
    infoRequests[0] ??
    null;

  const activeSwitchRequest = switchRequests.find(request => [
    "queued",
    "validated",
    "ready_to_send",
    "submitted",
    "waiting_response",
    "accepted",
    "cancellation_requested",
    "cancellation_sent",
    "manual_followup_required",
  ].includes(request.status) && request.company_id && request.customer_id === input.customerId &&
    input.sites.some(site => site.id === request.site_id && site.company_id === request.company_id && site.customer_id === request.customer_id),
  ) ?? null;

  const latestManualRequest = input.manualRequests?.[0] ?? null;
  const manualStatus = latestManualRequest?.status ?? null;
  const manualStep = manualRequestStepStatus(manualStatus);
  const hasManualRequest = Boolean(latestManualRequest);
  const manualEmailQueued = [
    "manual_email_queued",
    "manual_email_sent",
    "waiting_manual_response",
    "waiting_response",
    "manual_response_received",
    "manual_response_parsed",
    "completed",
  ].includes(manualStatus ?? "");
  const manualEmailSent = [
    "manual_email_sent",
    "waiting_manual_response",
    "waiting_response",
    "manual_response_received",
    "manual_response_parsed",
    "completed",
  ].includes(manualStatus ?? "");
  const manualResponseReceived = [
    "manual_response_received",
    "manual_response_parsed",
    "received",
    "completed",
  ].includes(manualStatus ?? "");

  const infoStatus = openInfoRequest?.status ?? null;
  const processDecisionsProvided = Boolean(input.processDecisions);
  const processDecision =
    processDecisionsProvided && openInfoRequest?.ediel_message_id
      ? input.processDecisions?.get(openInfoRequest.ediel_message_id) ?? null
      : null;
  const processStepStatus = processDecision ? processDecisionStepStatus(processDecision) : null;
  const staticWaiting = STATIC_WAITING_STATUSES.includes(infoStatus ?? "");
  const processDecisionMissing = processDecisionsProvided && !processDecision && staticWaiting;
  const processHeldExplanation =
    "Processbeslut saknas för det skickade meddelandet. Systemet visar inte väntan utifrån en statisk status.";
  const blockerCode = asString(openInfoRequest?.blocker_code);
  const blockerReason = asString(openInfoRequest?.blocker_reason);

  const verifiedPayload = asRecord(openInfoRequest?.verified_payload);
  const blockerDetails = asRecord(openInfoRequest?.blocker_details);
  const facilityLookup =
    maybeRecord(blockerDetails.facility_lookup) ??
    maybeRecord(verifiedPayload.facility_lookup) ??
    null;
  const facilityLookupStatus = asString(facilityLookup?.status);
  const facilityLookupReady = ["ready_to_send", "sent", "waiting_response"].includes(
    facilityLookupStatus ?? "",
  );
  const outboundRequestId = asString(
    openInfoRequest?.outbound_request_id ?? verifiedPayload.outboundRequestId,
  );
  const edielMessageId = asString(
    openInfoRequest?.ediel_message_id ?? verifiedPayload.edielMessageId,
  );

  // Dispatch truth (PART 3): the facility lookup may only be shown as "waiting for
  // grid owner" when a real outbox/message state exists. The dispatchState (intent
  // → outbox → message) is authoritative. Without it we fall back to a CORRECTED
  // legacy heuristic that requires a real ediel_message_id plus a true post-send
  // status — `ready_to_send` alone never counts as waiting.
  const dispatchState = input.dispatchState ?? null;
  const legacyActuallyDispatched =
    Boolean(edielMessageId) &&
    ["sent", "waiting_response"].includes(facilityLookupStatus ?? "");
  const facilityDispatchSent = dispatchState
    ? dispatchState.state === "sent"
    : legacyActuallyDispatched;
  const facilityDispatchQueued = dispatchState
    ? dispatchState.state === "queued"
    : false;
  const facilityDispatchControlledBlock = dispatchState
    ? dispatchState.state === "blocked" || dispatchState.state === "failed"
    : false;
  // Lookup is "in flight" once an intent exists (created/validated/rendered/queued
  // /sent/blocked) or, in the legacy fallback, once the request is ready/created.
  const facilityLookupInFlight = dispatchState
    ? dispatchState.state !== "none"
    : facilityLookupReady || Boolean(edielMessageId);
  const dispatchBlockerMessage =
    dispatchState?.blockingReasons?.[0]?.message ?? null;
  const gridOwnerDataRequestId = asString(
    openInfoRequest?.grid_owner_data_request_id,
  );
  const communicationRouteId = asString(verifiedPayload.communication_route_id);
  const edielRouteProfileId = asString(verifiedPayload.ediel_route_profile_id);
  const operationId = asString(openInfoRequest?.operation_id);
  const routeResolutionStatus = asString(
    openInfoRequest?.route_resolution_status,
  );

  // Build visual workflow steps
  const steps: CustomerWorkflowStep[] = [];

  // Step 1: Kund mottagen
  steps.push({
    id: "customer_received",
    label: "Kund mottagen",
    explanation: "Kunden är registrerad i systemet.",
    status: "done",
    timestamp: null,
  });

  // Step 2: Avtal och fullmakt
  const hasLegalAuth = snapshot.hasAuthorization;
  const hasAuth = snapshot.poaReadiness?.facility.usableNow === true;
  const hasContract = snapshot.hasContract;
  const legalStatus =
    hasLegalAuth && hasContract
      ? "done"
      : hasContract || hasLegalAuth
        ? "current"
        : snapshot.poaReadiness?.facility.kind === "unknown" ? "current" : "blocked";
  steps.push({
    id: "legal_ready",
    label: "Avtal och fullmakt",
    explanation:
      hasLegalAuth && hasContract
        ? "Vi har kundens avtal och fullmakt."
        : !hasLegalAuth
          ? snapshot.poaReadiness?.facility.explanation ?? "Fullmakt för vald anläggning behöver kontrolleras."
          : "Avtal behöver registreras.",
    status: legalStatus,
    blockerReason: !hasLegalAuth
      ? "Fullmakt för vald anläggning behöver kontrolleras"
      : !hasContract
        ? "Avtal saknas"
        : null,
  });

  // Step 3: Anläggning och nätägare
  const hasFacility =
    snapshot.hasFacilityId && snapshot.hasGridOwner && snapshot.hasGridArea;
  const facilityStatus: WorkflowStepStatus = hasFacility
    ? "done"
    : !legalStatus.startsWith("d")
      ? "not_started"
      : "current";
  const gridOwnerName = snapshot.primarySite?.grid_owner_id ? null : null;
  steps.push({
    id: "facility_verified",
    label: "Anläggning och nätägare",
    explanation: hasFacility
      ? `Anläggning och nätägare är kontrollerade.${gridOwnerName ? ` Nätägare: ${gridOwnerName}.` : ""}`
      : !snapshot.hasFacilityId
        ? "Anläggnings-ID saknas."
        : !snapshot.hasGridOwner
          ? "Nätägare saknas eller är inte verifierad."
          : "Nätområde saknas.",
    status: facilityStatus,
    blockerReason: !hasFacility
      ? "Anläggning eller nätägare ofullständig"
      : null,
  });

  // Step 4: Uppgifter begärs från nätägare
  let dataRequestStatus: WorkflowStepStatus = "not_started";
  let dataRequestExplanation =
    "Systemet har inte begärt uppgifter från nätägaren ännu.";
  let dataRequestBlocker: string | null = null;

  if (openInfoRequest && processDecision && processStepStatus) {
    dataRequestStatus = processStepStatus;
    dataRequestExplanation = processDecision.summary;
    dataRequestBlocker = processDecision.blockers.length ? processDecision.blockers.join(", ") : null;
  } else if (openInfoRequest && processDecisionMissing) {
    dataRequestStatus = "current";
    dataRequestExplanation = processHeldExplanation;
  } else if (openInfoRequest) {
    if (
      ["completed", "z02_received", "ready_for_switch"].includes(
        infoStatus ?? "",
      )
    ) {
      dataRequestStatus = "done";
      dataRequestExplanation = "Uppgifter mottagna från nätägaren.";
    } else if (["z01_prepared"].includes(infoStatus ?? "")) {
      dataRequestStatus = "current";
      dataRequestExplanation =
        "Systemet förbereder begäran om anläggningsuppgifter till nätägaren.";
    } else if (
      [
        "sent_to_grid_owner",
        "waiting_for_z02",
        "waiting_for_aperak",
        "waiting_for_contrl",
      ].includes(infoStatus ?? "")
    ) {
      dataRequestStatus = "waiting";
      dataRequestExplanation =
        "Begäran har skickats. Väntar på svar från nätägaren.";
    } else if (["blocked", "route_missing"].includes(infoStatus ?? "")) {
      if (
        blockerCode === "facility_or_metering_point_missing" &&
        facilityLookupInFlight &&
        !facilityDispatchControlledBlock
      ) {
        dataRequestStatus = facilityDispatchSent
          ? "waiting"
          : "current";
        dataRequestExplanation = facilityDispatchSent
          ? "Begäran om anläggningsuppgifter är skickad. Vi väntar på svar från nätägaren."
          : facilityDispatchQueued
            ? "Nätägarbegäran är köad för Ediel-sändning."
            : "Anläggnings-ID och mätpunkt saknas. Nätägarbegäran förbereds för sändning.";
        dataRequestBlocker = null;
      } else {
        dataRequestStatus = "blocked";
        dataRequestExplanation =
          blockerToAdminMessage(blockerCode) ??
          "Uppgiftsbegäran är blockerad. Se detaljer nedan.";
        dataRequestBlocker = blockerToAdminMessage(blockerCode) ?? blockerReason;
      }
    } else if (["missing_authorization"].includes(infoStatus ?? "")) {
      dataRequestStatus = "blocked";
      dataRequestExplanation = "Signerad fullmakt saknas för uppgiftsbegäran.";
      dataRequestBlocker = "Fullmakt saknas";
    } else if (["manual_review_required"].includes(infoStatus ?? "")) {
      dataRequestStatus = "current";
      dataRequestExplanation = "Manuell granskning av leverantörsavtal krävs.";
    } else {
      dataRequestStatus = infoRequestToStepStatus(infoStatus);
      dataRequestExplanation = "Uppgiftsbegäran pågår.";
    }
  }

  steps.push({
    id: "data_request",
    label: "Uppgifter begärs från nätägare",
    explanation: dataRequestExplanation,
    status: dataRequestStatus,
    blockerReason: dataRequestBlocker,
    messageId: isPlatformAdmin ? gridOwnerDataRequestId : null,
  });

  // Step 5: Begäran förbereds / skickat
  const outboundExists = Boolean(outboundRequestId);
  const edielExists = Boolean(edielMessageId);
  let messageStep: WorkflowStepStatus = "not_started";
  let messageExplanation = "Begäran är inte förberedd ännu.";

  if (edielExists) {
    if (
      [
        "sent_to_grid_owner",
        "waiting_for_z02",
        "waiting_for_aperak",
        "waiting_for_contrl",
      ].includes(infoStatus ?? "")
    ) {
      messageStep = "done";
      messageExplanation = "Begäran har skickats till nätägaren.";
    } else {
      messageStep = "current";
      messageExplanation =
        "Begäran är förberedd och väntar på att skickas.";
    }
  } else if (outboundExists) {
    messageStep = "current";
    messageExplanation = "Systemet förbereder Begäran.";
  } else if (dataRequestStatus === "blocked") {
    messageStep = "not_started";
    messageExplanation =
      "Begäran kan inte förberedas förrän blockeraren är löst.";
  }

  steps.push({
    id: "message_prepared",
    label: "Begäran förbereds",
    explanation: messageExplanation,
    status: messageStep,
    messageId: isPlatformAdmin ? edielMessageId : null,
  });

  // Step 6: Väntar på svar
  const isWaiting = processStepStatus
    ? processStepStatus === "waiting"
    : !processDecisionMissing && staticWaiting;
  const responseReceived = processStepStatus
    ? processStepStatus === "done"
    : ["z02_received", "ready_for_switch", "completed"].includes(infoStatus ?? "");
  steps.push({
    id: "waiting_response",
    label: "Väntar på svar från nätägare",
    explanation: processDecision
      ? processDecision.summary
      : processDecisionMissing
        ? processHeldExplanation
        : responseReceived
          ? "Svar mottaget från nätägaren."
          : isWaiting
            ? "Vi väntar på svar från nätägaren."
            : "Inte skickat ännu.",
    status: processStepStatus ?? (processDecisionMissing ? "current" : responseReceived ? "done" : isWaiting ? "waiting" : "not_started"),
    timestamp: processDecision?.timeBasis.businessDueAt ?? null,
    blockerReason: processDecision?.blockers.length ? processDecision.blockers.join(", ") : null,
  });

  // Step 7: Nästa steg
  const hasResponseForSwitch = processStepStatus
    ? processStepStatus === "done"
    : ["z02_received", "ready_for_switch"].includes(infoStatus ?? "");
  const hasPendingSwitch = Boolean(activeSwitchRequest);
  steps.push({
    id: "next_step",
    label: "Nästa steg",
    explanation: hasPendingSwitch
      ? "Leveransärende pågår."
      : hasResponseForSwitch
        ? "Uppgifter mottagna. Redo för leverantörsbyte eller komplettering."
        : "Nästa steg bestäms när uppgifter från nätägaren är mottagna.",
    status: hasPendingSwitch
      ? "current"
      : hasResponseForSwitch
        ? "current"
        : "not_started",
  });

  // Batch 11: Detailed operational chain. Tenant users see plain, safe labels;
  // platform admins get IDs through `messageId`/technical details. These extra
  // steps make the full flow visible without exposing raw EDIEL/provider payloads.
  steps.push({
    id: "application_received",
    label: "Ansökan mottagen",
    explanation: "Ansökan eller kundintag finns i systemet.",
    status: "done",
  });
  steps.push({
    id: "site_created",
    label: "Anläggning skapad",
    explanation: snapshot.primarySite ? "Anläggningen är skapad på kunden." : "Anläggning saknas på kunden.",
    status: snapshot.primarySite ? "done" : "blocked",
  });
  steps.push({
    id: "contract_created",
    label: "Avtal skapat",
    explanation: snapshot.hasContract ? "Avtal finns på kunden." : "Avtal saknas eller är inte kopplat.",
    status: snapshot.hasContract ? "done" : "blocked",
  });
  steps.push({
    id: "poa_signed",
    label: "Fullmakt signerad",
    explanation: snapshot.hasAuthorization ? "Juridiskt godkänd fullmakt finns för vald anläggning." : "Fullmakt för vald anläggning behöver kontrolleras.",
    status: snapshot.hasAuthorization ? "done" : snapshot.poaReadiness?.facility.kind === "unknown" ? "current" : "blocked",
  });
  steps.push({
    id: "authorization_document",
    label: "Authorization document",
    explanation: snapshot.poaReadiness?.facility.explanation ?? "Fullmakt för vald anläggning behöver kontrolleras.",
    status: hasAuth ? "done" : snapshot.hasAuthorization ? "current" : "blocked",
  });
  steps.push({
    id: "grid_area_resolved",
    label: "Nätområde löst",
    explanation: snapshot.hasGridArea ? "Nätområde/elområde är sparat." : "Nätområde saknas eller behöver verifieras.",
    status: snapshot.hasGridArea ? "done" : "current",
  });
  steps.push({
    id: "grid_owner_resolved",
    label: "Nätägare löst",
    explanation: snapshot.hasGridOwner ? "Nätägare är kopplad till anläggningen." : "Nätägare saknas eller behöver verifieras.",
    status: snapshot.hasGridOwner ? "done" : "blocked",
  });
  steps.push({
    id: "manual_information_request",
    label: "Manuell nätägarbegäran",
    explanation: latestManualRequest
      ? latestManualRequest.statusLabel
      : "Ingen manuell nätägarbegäran finns ännu.",
    status: hasManualRequest ? manualStep : requestOrNotStarted(!snapshot.hasFacilityId && snapshot.hasAuthorization && snapshot.hasGridOwner),
    messageId: isPlatformAdmin ? latestManualRequest?.id ?? null : null,
  });
  steps.push({
    id: "manual_email",
    label: "E-post till nätägare",
    explanation: manualEmailSent
      ? "E-post är skickad till nätägaren."
      : manualEmailQueued
        ? "E-post är köad för utskick till nätägaren."
        : "E-post är inte köad ännu.",
    status: manualEmailSent ? "done" : manualEmailQueued ? "current" : requestOrNotStarted(hasManualRequest),
  });
  steps.push({
    id: "grid_owner_response",
    label: "Nätägarsvar mottaget",
    explanation: manualResponseReceived || responseReceived
      ? "Svar från nätägaren är mottaget."
      : isWaiting || manualEmailSent
        ? "Vi väntar på svar från nätägaren."
        : "Svar är inte väntat ännu.",
    status: manualResponseReceived || responseReceived ? "done" : isWaiting || manualEmailSent ? "waiting" : "not_started",
  });
  steps.push({
    id: "facility_updated",
    label: "Anläggnings-ID uppdaterat",
    explanation: snapshot.hasFacilityId && snapshot.hasMeteringPoint
      ? "Anläggnings-ID och mätpunkt finns på kunden."
      : snapshot.hasFacilityId
        ? "Anläggnings-ID finns, men mätpunkt behöver kontrolleras."
        : "Anläggnings-ID saknas fortfarande.",
    status: snapshot.hasFacilityId && snapshot.hasMeteringPoint ? "done" : snapshot.hasFacilityId ? "current" : "not_started",
  });
  steps.push({
    id: "customer_info_request",
    label: "Customer info request",
    explanation: openInfoRequest ? "Customer info request finns." : "Customer info request är inte skapad ännu.",
    status: openInfoRequest ? processStepStatus ?? (processDecisionMissing ? "current" : infoRequestToStepStatus(infoStatus)) : "not_started",
    messageId: isPlatformAdmin ? openInfoRequest?.id ?? null : null,
  });
  steps.push({
    id: "grid_owner_data_request",
    label: "Grid owner data request",
    explanation: gridOwnerDataRequestId ? "Grid owner data request finns." : "Grid owner data request är inte skapad ännu.",
    status: doneWhen(Boolean(gridOwnerDataRequestId), openInfoRequest ? "current" : "not_started"),
    messageId: isPlatformAdmin ? gridOwnerDataRequestId : null,
  });
  steps.push({
    id: "route_selected",
    label: "Route vald",
    explanation: communicationRouteId || edielRouteProfileId
      ? "Kommunikationsroute och route profile är valda."
      : "Route är inte vald ännu.",
    status: communicationRouteId || edielRouteProfileId ? "done" : outboundExists ? "blocked" : "not_started",
    messageId: isPlatformAdmin ? edielRouteProfileId ?? communicationRouteId : null,
  });
  steps.push({
    id: "ediel_intent",
    label: "EDIEL intent",
    explanation: dispatchState && dispatchState.state !== "none"
      ? `Intent/outbox-status: ${dispatchState.state}.`
      : "EDIEL intent är inte skapad ännu.",
    status: dispatchState && dispatchState.state !== "none"
      ? dispatchState.state === "blocked" || dispatchState.state === "failed" ? "blocked" : "current"
      : "not_started",
  });
  steps.push({
    id: "ediel_rendered",
    label: "EDIEL message rendered",
    explanation: edielMessageId ? "EDIEL-meddelande är renderat." : "EDIEL-meddelande är inte renderat ännu.",
    status: edielMessageId ? "done" : outboundExists || Boolean(dispatchState && dispatchState.state !== "none") ? "current" : "not_started",
    messageId: isPlatformAdmin ? edielMessageId : null,
  });
  steps.push({
    id: "outbox_queued",
    label: "Outbox queued",
    explanation: facilityDispatchQueued || facilityDispatchSent
      ? "Meddelandet är köat/skickat via outbox."
      : outboundExists
        ? "Outbound finns men är inte köad som skickad ännu."
        : "Outbox är inte skapad ännu.",
    status: facilityDispatchSent ? "done" : facilityDispatchQueued ? "current" : outboundExists ? "current" : "not_started",
  });
  steps.push({
    id: "smtp_sent",
    // This step covers ONLY the EDIEL SMTP transport (Strato), never
    // customer/tenant Resend mail or the manual grid-owner e-mail (which have
    // their own steps above). "done" requires actual dispatch proof from the
    // outbox dispatch state — a waiting business status is not a send receipt.
    label: "EDIEL-utskick (SMTP)",
    explanation: facilityDispatchSent
      ? "EDIEL-meddelandet är skickat via outbox."
      : facilityDispatchQueued
        ? "EDIEL-meddelandet är köat i outbox men inte skickat ännu."
        : isWaiting
          ? "Väntar på kvittens. Utskicket bekräftas av outbox-status, inte av väntestatus."
          : "EDIEL-utskicket är inte skickat ännu.",
    status: facilityDispatchSent ? "done" : facilityDispatchQueued ? "current" : isWaiting ? "waiting" : "not_started",
  });
  const acknowledgementStep = (id: string, label: string, value: string | null | undefined): CustomerWorkflowStep => ({
    id, label,
    explanation: value === 'received' || value === 'accepted' ? 'Kvittens är mottagen.'
      : value === 'failed' || value === 'rejected' ? 'Negativ kvittens är mottagen och behöver åtgärdas.'
        : value === 'not_required' ? 'Kvittens krävs inte för detta meddelande.'
          : facilityDispatchSent ? 'Kvittens inväntas separat från affärssvaret.' : 'Begäran är inte skickad ännu.',
    status: value === 'received' || value === 'accepted' || value === 'not_required' ? 'done'
      : value === 'failed' || value === 'rejected' ? 'blocked' : facilityDispatchSent ? 'waiting' : 'not_started',
  });
  steps.push(acknowledgementStep('ack_status', 'Teknisk kvittens', dispatchState?.acknowledgements?.technical));
  steps.push(acknowledgementStep('application_ack_status', 'Applikationskvittens', dispatchState?.acknowledgements?.application));
  steps.push({
    id: 'business_response_status', label: 'Affärssvar',
    explanation: responseReceived ? 'Nätägarens uppgiftssvar är mottaget.'
      : facilityDispatchSent ? 'Nätägarens uppgiftssvar inväntas.' : 'Begäran är inte skickad ännu.',
    status: responseReceived ? 'done' : facilityDispatchSent ? 'waiting' : 'not_started',
  });
  steps.push({
    id: "supplier_switch",
    label: "Leverantörsbyte",
    explanation: hasPendingSwitch
      ? "Leveransärendet är registrerat och pågår."
      : hasResponseForSwitch || snapshot.hasFacilityId
        ? "Redo att bedöma leverantörsbyte."
        : "Leverantörsbyte startar först när anläggningsdata är klar.",
    status: hasPendingSwitch ? "current" : hasResponseForSwitch ? "current" : snapshot.hasFacilityId ? "not_started" : "not_started",
    messageId: isPlatformAdmin ? activeSwitchRequest?.id ?? null : null,
  });

  // Primary action
  let primaryAction: WorkflowPrimaryAction = "request_data";
  let adminMessage =
    "Begär uppgifter från nätägaren för att komma vidare.";
  let nextRequiredAction: string | null = null;

  if (hasPendingSwitch) {
    primaryAction = "follow_supplier_switch";
    adminMessage = "Leveransärende pågår.";
    nextRequiredAction = "Utskick, nätägarens svar och leveransstart visas i leveransärendet.";
  } else if (
    blockerCode === "facility_or_metering_point_missing" &&
    facilityLookupInFlight
  ) {
    if (facilityDispatchControlledBlock) {
      // Render/queue produced a controlled blocker. Never claim "waiting".
      primaryAction = "review_blocker";
      adminMessage =
        dispatchBlockerMessage ??
        "Nätägarbegäran behöver granskas innan den kan skickas.";
      nextRequiredAction = "Granska blockeraren och försök igen.";
    } else if (facilityDispatchSent) {
      primaryAction = "wait_for_grid_owner";
      adminMessage = "Vi väntar på svar från nätägaren. Ingen åtgärd krävs just nu.";
      nextRequiredAction = "Invänta svar från nätägaren.";
    } else {
      // Created/validated/rendered/queued but NOT yet sent: the system is
      // preparing/queueing the send. This is not "waiting for grid owner".
      primaryAction = "dispatch_in_progress";
      adminMessage = facilityDispatchQueued
        ? "Nätägarbegäran är redo och köad för Ediel-sändning. Ingen åtgärd krävs."
        : "Nätägarbegäran är redo och förbereds för sändning. Ingen åtgärd krävs.";
      nextRequiredAction = "Systemet köar och skickar begäran automatiskt.";
    }
  } else if (processStepStatus === "blocked" && processDecision) {
    primaryAction = "review_blocker";
    adminMessage = processDecision.summary;
    nextRequiredAction = processDecision.blockers.length ? processDecision.blockers.join(", ") : null;
  } else if (processDecisionMissing) {
    primaryAction = "review_blocker";
    adminMessage = processHeldExplanation;
  } else if (hasResponseForSwitch) {
    primaryAction = "create_supplier_switch";
    adminMessage = "Uppgifter mottagna. Starta leverantörsbyte när du är redo.";
  } else if (isWaiting) {
    primaryAction = "wait_for_grid_owner";
    adminMessage =
      "Vi väntar på svar från nätägaren. Ingen åtgärd krävs just nu.";
  } else if (dataRequestStatus === "blocked") {
    primaryAction = "review_blocker";
    adminMessage =
      blockerCode === "facility_or_metering_point_missing"
        ? "Anläggnings-ID eller mätpunkt saknas. Systemet hämtar uppgifterna från nätägaren innan leverantörsbyte startas."
        : (blockerToAdminMessage(blockerCode) ??
          "Uppgiftsbegäran är blockerad. Granska detaljer.");
    nextRequiredAction = asString(openInfoRequest?.next_required_action);
  } else if (infoStatus === "z01_prepared" || messageStep === "current") {
    primaryAction = "approve_and_send";
    adminMessage = "Begäran är förberedd och väntar på godkänt utskick.";
  } else if (
    openInfoRequest &&
    ["route_missing", "blocked"].includes(infoStatus ?? "")
  ) {
    primaryAction = "continue_data_request";
    adminMessage =
      "Uppgiftsbegäran är blockerad. Starta om för att försöka med uppdaterad route.";
  } else if (!openInfoRequest && hasAuth && snapshot.hasGridOwner && !snapshot.hasFacilityId) {
    primaryAction = "request_data";
    adminMessage = "Hämta anläggnings-ID och mätpunkt från nätägaren.";
  } else if (!openInfoRequest && hasFacility && hasAuth) {
    primaryAction = "request_data";
    adminMessage = "Begär uppgifter från nätägaren.";
  } else if (!hasAuth) {
    primaryAction = "review_blocker";
    adminMessage = snapshot.poaReadiness?.facility.explanation ??
      "Fullmakt för vald anläggning behöver kontrolleras innan uppgifter kan begäras.";
    nextRequiredAction = adminMessage;
  } else if (!hasFacility) {
    primaryAction = snapshot.hasGridOwner && hasAuth ? "request_data" : "review_blocker";
    adminMessage = snapshot.hasGridOwner && hasAuth
      ? "Hämta anläggnings-ID och mätpunkt från nätägaren."
      : "Anläggningsuppgifter saknas. Komplettera kundkortet eller verifiera nätägaren.";
  } else if (infoStatus === "completed") {
    primaryAction = "no_action_required";
    adminMessage = "Inga åtgärder krävs. Uppgiftsbegäran är slutförd.";
  }

  // Secondary actions
  const secondaryActions: WorkflowSecondaryAction[] = [
    { id: "view_history", label: "Visa historik", href: `#history` },
    {
      id: "view_info_requests",
      label: "Uppgiftsbegäran",
      href: "/admin/customer-info-requests",
    },
    { id: "view_messages", label: "Meddelanden", href: "/admin/messages" },
  ];

  // Technical details (only populated for platform admin rendering)
  const technicalDetails = {
    outboundRequestId: outboundRequestId ?? null,
    edielMessageId: edielMessageId ?? null,
    gridOwnerDataRequestId: gridOwnerDataRequestId ?? null,
    communicationRouteId: communicationRouteId ?? null,
    edielRouteProfileId: edielRouteProfileId ?? null,
    operationId: operationId ?? null,
    customerInfoRequestId: openInfoRequest?.id ?? null,
    blockerCode: blockerCode ?? null,
    routeResolutionStatus: routeResolutionStatus ?? null,
  };

  const missingRouteRepairBlockers = [
    "operational_route_missing",
    "platform_route_exists_but_not_materialized",
  ];
  const z01ContinuationBlockers = [
    ...missingRouteRepairBlockers,
    "production_route_profile_not_ready",
    "route_profile_disabled",
    "route_profile_missing",
    "production_send_locked",
  ];

  const canRunRepair =
    isPlatformAdmin &&
    Boolean(gridOwnerDataRequestId || openInfoRequest?.id) &&
    ["blocked", "route_missing"].includes(infoStatus ?? "") &&
    missingRouteRepairBlockers.includes(blockerCode ?? "");

  const canContinueFinalization =
    isPlatformAdmin &&
    Boolean(gridOwnerDataRequestId || openInfoRequest?.id) &&
    Boolean(outboundRequestId) &&
    !edielMessageId &&
    ["blocked", "route_missing"].includes(infoStatus ?? "") &&
    z01ContinuationBlockers.includes(blockerCode ?? "");

  return {
    primaryStatus: infoStatus ?? "no_request",
    adminMessage,
    nextRequiredAction,
    primaryAction,
    workflowSteps: steps,
    secondaryActions,
    blockerCode,
    blockerReason,
    blockerAdminMessage: blockerToAdminMessage(blockerCode),
    routeStatus: routeResolutionStatus,
    z01Status: infoStatus,
    outboundStatus: outboundRequestId ? "exists" : null,
    edielMessageStatus: edielMessageId ? "exists" : null,
    latestMessageId: edielMessageId ?? null,
    processDecision: processDecision
      ? {
          cause: processDecision.cause,
          responsibility: processDecision.responsibility,
          waitingFor: processDecision.waitingFor,
          blockers: processDecision.blockers,
          allowedActions: processDecision.allowedActions,
          summary: processDecision.summary,
          businessDueAt: processDecision.timeBasis.businessDueAt,
          technicalDueAt: processDecision.timeBasis.technicalDueAt,
        }
      : null,
    processDecisionMissing,
    canShowTechnicalActions: isPlatformAdmin,
    canRunRepair,
    canContinueFinalization,
    technicalDetails,
  };
}
