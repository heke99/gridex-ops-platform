import { resolveApplicationReference } from '@/lib/ediel/core/applicationReferenceResolver'
import type { Z01TestBinding } from '@/lib/grid-owners/platformGridOwnerResolver'
import { readRegistryRouteSource, type SourceQualifiedRegistryRoute } from '@/lib/actor-registry/registryMarketSource';
import {readZ01OriginalForRequest} from '@/lib/ediel/prodat/z01OriginalReplay'
import {allocateZ01WireReferences,type Z01WireReferences} from '@/lib/ediel/prodat/z01WireReferences'
// lib/ediel/flows/prodatCustomerMasterdata.ts

import { getGridOwnerById } from "@/lib/masterdata/db";
import type { GridOwnerRow } from "@/lib/masterdata/types";
import { supabaseService } from "@/lib/supabase/service";
import { buildCustomerMasterdataZ01Draft } from "@/lib/ediel/intent/renderers/customerMasterdataZ01";
import type {
  GridOwnerDataRequestRow,
  OutboundRequestRow,
} from "@/lib/cis/types";
import { updateGridOwnerDataRequestStatus } from "@/lib/cis/db-data";
import { prodatRouteEdition } from "@/lib/ediel/rulebook/prodatRulePackEdition";
import { resolveCanonicalOutboundContext } from "@/lib/ediel/core/kernel";
import {
  resolveDecisionBackedOutboundContext,
  RouteDecisionBlockedError,
} from "@/lib/ediel/flows/routeDecisionContext";
import { routeDecisionPayload } from "@/lib/routes/routeDecisionEngine";
import type { RouteDecisionOutput } from "@/lib/routes/routeDecisionTypes";
import type {
  CreateEdielMessageInput,
  EdielEnvironment,
  EdielMessageRow,
} from "@/lib/ediel/types";
import { buildDefaultApplicationReference } from "@/lib/ediel/config";
import {
  makeCustomerOperationBlocker,
  routeIssueCodeToCustomerBlocker,
  type CustomerOperationBlocker,
} from "@/lib/customer-operations/blockers";
import {
  evaluateZ01Prerequisites,
  makeZ01FacilityIdentifierBlocker,
  Z01_FACILITY_IDENTIFIER_BLOCKER_CODE,
  Z01_FACILITY_IDENTIFIER_NEXT_ACTION,
  Z01_FACILITY_IDENTIFIER_ROUTE_STATUS,
} from "@/lib/customer-operations/z01Prerequisites";
import { materializeCompanyGridOwnerRoute } from "@/lib/ediel/routeMaterializer";
import { resolveCustomerInfoOperationEnvironment } from "@/lib/ediel/customerInfoEnvironmentResolver";
import { resolveCanonicalOutboundVersion } from "@/lib/ediel/core/versionRegistry";
import {
  createEdielMessageIntent,
  updateIntentLifecycle,
} from "@/lib/ediel/intent/intentEngine";
import { renderAndQueueCustomerMasterdataZ01 } from "@/lib/ediel/intent/renderGateway";
import {
  ensureActorUserId,
  findOrCreateDataRequestOutbound,
  getGridOwnerDataRequestById,
  makeServerClient,
  resolveOutboundRuntimeEnvironment,
} from "@/lib/ediel/flows/shared";

type RouteContext = Awaited<ReturnType<typeof resolveCanonicalOutboundContext>>;

type PrepareResult = {
  dataRequest: GridOwnerDataRequestRow;
  outbound: OutboundRequestRow;
  message: EdielMessageRow | null;
  prepared: boolean;
  blockerReason: string | null;
  blockerCode: string | null;
  blockerDetails:
    | (CustomerOperationBlocker & {
        route_resolution_status?: string | null;
        platform_actor_route_id?: string | null;
        communication_route_id?: string | null;
        ediel_route_profile_id?: string | null;
        company_market_party_route_id?: string | null;
        sender_settings_id?: string | null;
        production_send_lock_status?: string | null;
        facility_lookup?: Record<string, unknown> | null;
      })
    | null;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function errorSummary(error: unknown): Record<string, unknown> {
  if (error instanceof Error)
    return { name: error.name, message: error.message };
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    return {
      code: record.code ?? null,
      message: record.message ?? null,
      details: record.details ?? null,
      hint: record.hint ?? null,
    };
  }
  return { message: String(error ?? "unknown") };
}

function routeProfileIdFromContext(
  routeContext: Awaited<ReturnType<typeof resolveDecisionBackedOutboundContext>>,
  outbound: OutboundRequestRow,
): string | null {
  return (
    text(routeContext.routeDecision.edielRouteProfileId) ??
    text(outbound.ediel_route_profile_id) ??
    text((routeContext.route as { route_profile_id?: unknown } | null)?.route_profile_id) ??
    null
  );
}

function customerInfoRequestIdFromDataRequest(
  dataRequest: GridOwnerDataRequestRow,
): string | null {
  const payload = asRecord(dataRequest.request_payload);
  return (
    text(payload.customer_info_request_id) ??
    text(payload.customerInfoRequestId) ??
    null
  );
}

function facilityIdFromDataRequest(
  dataRequest: GridOwnerDataRequestRow,
): string | null {
  const payload = asRecord(dataRequest.request_payload);
  return (
    text(payload.facility_id) ??
    text(payload.facilityId) ??
    text(payload.site_facility_id) ??
    text(payload.meter_point_id) ??
    null
  );
}

function gridAreaCodeFromDataRequest(
  dataRequest: GridOwnerDataRequestRow,
): string | null {
  const payload = asRecord(dataRequest.request_payload);
  return text(payload.grid_area_code) ?? text(payload.gridAreaCode) ?? null;
}

async function markIntentBlocked(params: {
  actorUserId: string;
  intentId: string;
  outboundId?: string | null;
  message: string;
  code: string;
}): Promise<void> {
  await updateIntentLifecycle(params.intentId, {
    validationStatus: "blocked",
    renderStatus: "failed",
    outboxStatus: "failed",
    outboundRequestId: params.outboundId ?? null,
    actorUserId: params.actorUserId,
    blockingReasons: [
      {
        code: params.code,
        message: params.message,
        severity: "block",
      },
    ],
  });
}

async function tryUpdateGridOwnerDataRequestStatus(
  input: Parameters<typeof updateGridOwnerDataRequestStatus>[0],
  context: Record<string, unknown>,
): Promise<GridOwnerDataRequestRow | null> {
  try {
    return await updateGridOwnerDataRequestStatus(input);
  } catch (error) {
    console.warn(
      "[prodat z01] Kunde inte uppdatera grid_owner_data_requests; fortsätter med kontrollerad Z01-status",
      {
        requestId: input.requestId,
        status: input.status,
        ...context,
        error: errorSummary(error),
      },
    );
    return null;
  }
}

function routeResolutionStatusForZ01Blocker(
  blockerCode: string | null | undefined,
  fallback: string | null | undefined,
): string {
  switch (
    String(blockerCode ?? "")
      .trim()
      .toLowerCase()
  ) {
    case "production_route_profile_not_ready":
      return "route_profile_found_but_not_production_ready";
    case "route_profile_disabled":
      return "route_profile_disabled";
    case "production_send_locked":
      return "production_send_locked";
    case "route_profile_missing":
      return "route_profile_missing";
    case "route_profile_ambiguous":
      return "route_profile_ambiguous";
    case "actor_settings_ambiguous":
    case "ambiguous_sender_settings":
      return "actor_settings_ambiguous";
    case "sender_ediel_id_missing":
      return "sender_ediel_id_missing";
    case "environment_missing":
      return "environment_missing";
    case "environment_not_resolved":
      return "environment_not_resolved";
    case "facility_or_metering_point_missing":
      return "awaiting_facility_identifier";
    default:
      return String(fallback ?? blockerCode ?? "z01_prepare_failed");
  }
}

/**
 * Persist the resolved route decision onto the outbound row so that — even when
 * the message could not be prepared — the outbound carries the correct
 * communication_route_id, ediel_route_profile_id, sender identity and a
 * route_decision_payload whose top-level environment reflects the real lane.
 * Never crosses the test/production boundary and never sends SMTP.
 */
async function persistOutboundRouteDecision(params: {
  companyId: string;
  actorUserId: string;
  outboundId: string;
  decision: RouteDecisionOutput;
  environment: EdielEnvironment;
  status?: "failed" | "prepared" | "queued" | null;
  failureReason?: string | null;
  blockingReasons?: Array<Record<string, unknown>> | null;
  requiredAdminActions?: string[] | null;
  extraPayload?: Record<string, unknown> | null;
}): Promise<void> {
  const decision = params.decision;
  const update: Record<string, unknown> = {
    communication_route_id: decision.communicationRouteId ?? null,
    ediel_route_profile_id: decision.edielRouteProfileId ?? null,
    sender_ediel_id: decision.senderEdielId ?? null,
    sender_sub_address: decision.senderSubAddress ?? null,
    receiver_ediel_id: decision.receiverEdielId ?? null,
    receiver_sub_address: decision.receiverSubAddress ?? null,
    application_reference: decision.applicationReference ?? null,
    message_family: decision.messageFamily ?? "PRODAT",
    message_code: decision.messageCode ?? "Z01",
    blocking_reasons: params.blockingReasons ?? decision.blockingReasons,
    required_admin_actions:
      params.requiredAdminActions ?? decision.requiredAdminActions,
    route_decision_payload: {
      ...routeDecisionPayload(decision),
      environment: params.environment,
      ...(params.extraPayload ?? {}),
    },
    updated_by: params.actorUserId,
  };
  if (params.status === "failed") {
    update.status = "failed";
    update.failure_reason = params.failureReason ?? null;
  } else if (params.status === "prepared" || params.status === "queued") {
    update.status = params.status;
    update.failure_reason = null;
    update.blocking_reasons = [];
    update.required_admin_actions = [];
  }
  const { error } = await supabaseService
    .from("outbound_requests")
    .update(update)
    .eq("company_id", params.companyId)
    .eq("id", params.outboundId);
  if (
    error &&
    !["42703", "PGRST204", "PGRST205"].includes(
      String((error as { code?: string }).code ?? ""),
    )
  ) {
    throw error;
  }
}

// Direct row-level guard for early exits where no RouteDecisionOutput exists
// yet: a customer_masterdata outbound must never remain 'queued'/'prepared'
// with empty blocking_reasons when preparation stops.
async function blockOutboundRowDirect(params: {
  companyId: string | null;
  actorUserId: string;
  outboundId: string;
  blocker: CustomerOperationBlocker;
  source: string;
}): Promise<void> {
  const update = supabaseService
    .from("outbound_requests")
    .update({
      status: "failed",
      failure_reason: params.blocker.blocker_reason,
      blocking_reasons: [
        {
          code: params.blocker.blocker_code,
          message: params.blocker.blocker_reason,
          severity: "blocking",
          source: params.source,
        },
      ],
      required_admin_actions: [params.blocker.next_required_action],
      updated_by: params.actorUserId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", params.outboundId)
    .in("status", ["queued", "prepared"]);
  const { error } = await (params.companyId ? update.eq("company_id", params.companyId) : update.is("company_id", null));
  if (
    error &&
    !["42703", "PGRST204", "PGRST205"].includes(
      String((error as { code?: string }).code ?? ""),
    )
  ) {
    throw error;
  }
}

async function findVerifiedPlatformActorRoute(input: {
  actorId?: string | null;
  messageFamily: string;
  environment: EdielEnvironment;
}): Promise<string | null> {
  if (!input.actorId) return null;
  const { data, error } = await supabaseService
    .from("platform_actor_routes")
    .select("id")
    .eq("actor_id", input.actorId)
    .eq("message_family", input.messageFamily)
    .eq("environment", input.environment)
    .eq("status", "active")
    .eq("is_verified", true)
    .limit(100);
  if (error) {
    const code = (error as { code?: string }).code ?? "";
    if (["42P01", "42703", "PGRST204", "PGRST205"].includes(code)) return null;
    throw error;
  }
  const sources = await Promise.all(((data ?? []) as Array<{ id: string }>).map(row => readRegistryRouteSource(row.id)));
  const qualified = sources.filter((source): source is SourceQualifiedRegistryRoute => source.status === "source_qualified").filter(source => source.market === "EL");
  if (qualified.length > 1) throw new Error("ediel_registry_current_el_route_ambiguous");
  return qualified[0]?.routeId ?? null;
}

async function findCompanyMarketPartyRoute(input: {
  companyId?: string | null;
  actorId?: string | null;
  messageFamily: string;
}): Promise<string | null> {
  if (!input.companyId || !input.actorId) return null;
  const { data, error } = await supabaseService
    .from("company_market_party_routes")
    .select("id")
    .eq("company_id", input.companyId)
    .eq("market_party_id", input.actorId)
    .eq("message_family", input.messageFamily)
    .eq("active", true)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    const code = (error as { code?: string }).code ?? "";
    if (["42P01", "42703", "PGRST204", "PGRST205"].includes(code)) return null;
    throw error;
  }
  return text((data as { id?: string } | null)?.id);
}

// Exported for the RenderGateway customer_masterdata renderer: the gateway is
// the only sanctioned place that turns a validated intent into a rendered and
// queued message.
export function buildProdatZ01Draft(params: {
  actorUserId: string;
  routeContext: RouteContext;
  dataRequest: GridOwnerDataRequestRow;
  gridOwner: GridOwnerRow | null;
  externalReference: string;
  transactionReference: string;
  messageVersion: string;
  wireReferences: Z01WireReferences;
}): Promise<CreateEdielMessageInput> {
  return buildCustomerMasterdataZ01Draft({
    ...params,
    operationId: params.dataRequest.operation_id ?? null,
  });
}

export async function prepareAndQueueProdatZ01FromDataRequest(params: {
  z01TestBinding?: Z01TestBinding;
  actorUserId: string;
  gridOwnerDataRequestId: string;
  communicationRouteId?: string | null;
  environment?: EdielEnvironment | null;
  operationId?: string | null;
}): Promise<PrepareResult> {
  const actorUserId = ensureActorUserId(params.actorUserId);
  const supabase = await makeServerClient();
  const dataRequest = await getGridOwnerDataRequestById(
    params.gridOwnerDataRequestId,
  );

  if (!dataRequest) throw new Error("Nätägarbegäran hittades inte.");
  if (dataRequest.request_scope !== "customer_masterdata") {
    throw new Error(
      "PRODAT Z01 kan bara byggas från en customer_masterdata-begäran.",
    );
  }

  const operationId = params.operationId ?? dataRequest.operation_id ?? null;
  const companyId = dataRequest.company_id;
  if(companyId){
    const response=asRecord(dataRequest.response_payload)
    const prior=await readZ01OriginalForRequest({actorUserId,companyId,requestId:dataRequest.id,requestKind:'customer_masterdata',customerId:dataRequest.customer_id,siteId:dataRequest.site_id,operationId,
      environment:params.environment,routeId:params.communicationRouteId,messageIds:[text(response.edielMessageId),text(response.ediel_message_id)],outboundIds:[text(response.outboundRequestId)]})
    if (prior && params.z01TestBinding && (prior.message.environment !== "test"
      || prior.message.route_profile_id !== params.z01TestBinding.routeProfileId
      || prior.message.communication_route_id !== params.z01TestBinding.communicationRouteId)) {
      throw new Error("environment_not_resolved: Tidigare Z01 tillhör en annan testväg.");
    }
    if(prior)return {dataRequest,outbound:prior.outbound,message:prior.message,prepared:true,blockerReason:null,blockerCode:null,blockerDetails:null}
  }

  const gridOwner = dataRequest.grid_owner_id && companyId
    ? await getGridOwnerById(supabase, dataRequest.grid_owner_id, companyId)
    : null;
  const actorId = gridOwner?.platform_market_actor_id ?? null;

  let requestedEnvironment = params.environment ?? null;
  if (!companyId) {
    const outbound = await findOrCreateDataRequestOutbound({
      actorUserId,
      requestType: "customer_masterdata",
      communicationRouteId: null,
      dataRequest,
      operationId,
      payload: {
        edielCode: "Z01",
        queuedFrom: "prepare_prodat_z01_customer_masterdata",
        requestScope: dataRequest.request_scope,
        operation_id: operationId,
        blockerCode: "operational_route_missing",
      },
    });
    const blocker = makeCustomerOperationBlocker(
      "operational_route_missing",
      {
        blocker_reason: "Bolagskoppling saknas på nätägarbegäran.",
        next_required_action:
          "Koppla begäran till rätt bolag innan EDIFACT förbereds.",
      },
    );
    await blockOutboundRowDirect({
      companyId: companyId ?? null,
      actorUserId,
      outboundId: outbound.id,
      blocker,
      source: "prepare_prodat_z01_company_missing",
    });
    return {
      dataRequest,
      outbound,
      message: null,
      prepared: false,
      blockerReason: blocker.blocker_reason,
      blockerCode: blocker.blocker_code,
      blockerDetails: {
        ...blocker,
        route_resolution_status: "company_missing",
      },
    };
  }

  if (!requestedEnvironment && !params.communicationRouteId) {
    const environmentResolution = await resolveCustomerInfoOperationEnvironment(
      {
        companyId,
        messageFamily: "PRODAT",
        messageCode: "Z01",
      },
    );
    if (environmentResolution.status === "blocked") {
      const outbound = await findOrCreateDataRequestOutbound({
        actorUserId,
        requestType: "customer_masterdata",
        communicationRouteId: null,
        dataRequest,
        operationId,
        payload: {
          edielCode: "Z01",
          queuedFrom: "prepare_prodat_z01_customer_masterdata",
          requestScope: dataRequest.request_scope,
          expectedResponse: "PRODAT Z02 eller negativ APERAK",
          operation_id: operationId,
          blockerCode: environmentResolution.blocker.blocker_code,
          environmentResolution: environmentResolution.evidence,
        },
      });
      const blockerDetails = {
        ...environmentResolution.blocker,
        environment_evidence: environmentResolution.evidence,
        sender_settings_id: environmentResolution.actorSettingId,
        ediel_route_profile_id: environmentResolution.routeProfileId,
        production_send_lock_status:
          environmentResolution.productionSendLockStatus,
        route_resolution_status: environmentResolution.blocker.blocker_code,
      };
      await blockOutboundRowDirect({
        companyId: companyId ?? null,
        actorUserId,
        outboundId: outbound.id,
        blocker: environmentResolution.blocker,
        source: "prepare_prodat_z01_environment_blocked",
      });
      return {
        dataRequest,
        outbound,
        message: null,
        prepared: false,
        blockerReason: environmentResolution.blocker.blocker_reason,
        blockerCode: String(environmentResolution.blocker.blocker_code),
        blockerDetails,
      };
    }
    requestedEnvironment = environmentResolution.environment;
  }
  // Resolve the effective environment BEFORE the outbound (and its route
  // decision) is created. Production must never silently default to test:
  // when only a communication route was supplied we derive the environment
  // from that route instead of guessing.
  const effectiveEnvironment: EdielEnvironment | null =
    requestedEnvironment ??
    (params.communicationRouteId
      ? await resolveOutboundRuntimeEnvironment({
          companyId,
          preferredRouteId: params.communicationRouteId,
          explicitEnvironment: params.environment ?? null,
        })
      : null);

  // A test distributor must stay on the same existing bilateral route, even
  // for direct calls. Do not materialize an alternative from the registry.
  const testScope = {
    companyId, customerId: dataRequest.customer_id, siteId: dataRequest.site_id,
    ownerId: dataRequest.grid_owner_id, environment: effectiveEnvironment,
  };
  let testBinding: Z01TestBinding | undefined;
  if (params.z01TestBinding || gridOwner?.environment === "test") {
    const { requireZ01TestBinding } = await import("@/lib/grid-owners/platformGridOwnerResolver");
    testBinding = await requireZ01TestBinding({
      ...testScope, routeId: params.communicationRouteId, expected: params.z01TestBinding,
    });
  }
  const materializationEnvironment = effectiveEnvironment ?? null;
  const platformActorRouteId = await findVerifiedPlatformActorRoute({
    actorId,
    messageFamily: "PRODAT",
    environment: materializationEnvironment ?? "test",
  });
  const materializedRoute =
    !testBinding && !params.communicationRouteId &&
    platformActorRouteId &&
    dataRequest.grid_owner_id
      ? await materializeCompanyGridOwnerRoute({
          companyId,
          gridOwnerId: dataRequest.grid_owner_id,
          platformActorRouteId,
          messageFamily: "PRODAT",
          messageCode: "Z01",
          environment: materializationEnvironment ?? "test",
          actorUserId,
        })
      : null;

  const outbound = await findOrCreateDataRequestOutbound({
    actorUserId,
    requestType: "customer_masterdata",
    communicationRouteId:
      testBinding?.communicationRouteId ??
      params.communicationRouteId ??
      materializedRoute?.communicationRouteId ??
      null,
    dataRequest,
    operationId,
    payload: {
      edielCode: "Z01",
      queuedFrom: "prepare_prodat_z01_customer_masterdata",
      requestScope: dataRequest.request_scope,
      expectedResponse: "PRODAT Z02 eller negativ APERAK",
      operation_id: operationId,
      platformActorRouteId,
      materializedRouteProfileId:
        materializedRoute?.edielRouteProfileId ?? null,
      materializedCompanyMarketPartyRouteId:
        materializedRoute?.companyMarketPartyRouteId ?? null,
      materializationStatus: materializedRoute?.status ?? null,
      materializationReasonCode: materializedRoute?.reasonCode ?? null,
    },
    environment: effectiveEnvironment,
    failOnMissingEnvironment: true,
  });

  if (!outbound.communication_route_id) {
    const blocker = makeCustomerOperationBlocker(
      platformActorRouteId
        ? "platform_route_exists_but_not_materialized"
        : "operational_route_missing",
      {
        blocker_reason: platformActorRouteId
          ? (materializedRoute?.nextRequiredAction ??
            "Nätägaren är verifierad i aktörsregistret, men operativ route saknas.")
          : "Saknar aktiv customer_masterdata-route för nätägaren. Lägg till route innan PRODAT Z01 kan skickas.",
        next_required_action: platformActorRouteId
          ? (materializedRoute?.nextRequiredAction ??
            "Materialisera operativ production-route för nätägaren.")
          : "Skapa eller aktivera communication_route och Ediel route profile för nätägaren.",
      },
    );
    const blockerDetails = {
      ...blocker,
      route_resolution_status: platformActorRouteId
        ? "route_materialization_required"
        : "missing_operational_route",
      platform_actor_route_id: platformActorRouteId,
      communication_route_id: materializedRoute?.communicationRouteId ?? null,
      ediel_route_profile_id: materializedRoute?.edielRouteProfileId ?? null,
      company_market_party_route_id:
        materializedRoute?.companyMarketPartyRouteId ??
        (await findCompanyMarketPartyRoute({
          companyId,
          actorId,
          messageFamily: "PRODAT",
        })),
      sender_settings_id: null,
      production_send_lock_status: null,
    };
    // The outbound row itself must never stay 'queued' with empty
    // blocking_reasons on this early exit — that is exactly the split-brain
    // state a resume worker could later mistake for a sendable request.
    await blockOutboundRowDirect({
      companyId: companyId ?? null,
      actorUserId,
      outboundId: outbound.id,
      blocker,
      source: "prepare_prodat_z01_missing_route",
    });
    await tryUpdateGridOwnerDataRequestStatus(
      {
        actorUserId,
        requestId: dataRequest.id,
        status: "pending",
        externalReference:
          outbound.external_reference ?? dataRequest.external_reference,
        responsePayload: {
          ...(dataRequest.response_payload ?? {}),
          outboundRequestId: outbound.id,
          prodatCode: "Z01",
          blockedReason: blocker.blocker_reason,
          blockerCode: blocker.blocker_code,
          operation_id: operationId,
          blockerDetails,
        },
        notes: blocker.blocker_reason,
      },
      {
        phase: "missing_or_unmaterialized_route_blocker",
        blockerCode: blocker.blocker_code,
        outboundRequestId: outbound.id,
      },
    );

    return {
      dataRequest,
      outbound: {
        ...outbound,
        status: "failed",
        blocking_reasons: [
          {
            code: blocker.blocker_code,
            message: blocker.blocker_reason,
            severity: "blocking",
            source: "prepare_prodat_z01_missing_route",
          },
        ],
        required_admin_actions: [blocker.next_required_action],
      } as OutboundRequestRow,
      message: null,
      prepared: false,
      blockerReason: blocker.blocker_reason,
      blockerCode: blocker.blocker_code,
      blockerDetails,
    };
  }

  const environment = await resolveOutboundRuntimeEnvironment({
    companyId,
    preferredRouteId: outbound.communication_route_id,
    explicitEnvironment: effectiveEnvironment ?? params.environment ?? null,
  });
  let routeContext: Awaited<
    ReturnType<typeof resolveDecisionBackedOutboundContext>
  >;
  try {
    routeContext = await resolveDecisionBackedOutboundContext({
      requestType: "customer_masterdata",
      gridOwner,
      preferredRouteId: outbound.communication_route_id,
      companyId,
      customerId: dataRequest.customer_id,
      siteId: dataRequest.site_id,
      meteringPointId: dataRequest.metering_point_id,
      dataRequestId: dataRequest.id,
      outboundRequestId: outbound.id,
      environment,
      messageFamily: "PRODAT",
      messageCode: "Z01",
      messageStandard: "edifact",
      actorUserId,
      payload: {
        requestScope: dataRequest.request_scope,
        operation_id: operationId,
      },
    });
  } catch (error) {
    if (!(error instanceof RouteDecisionBlockedError)) throw error;
    const firstIssue = error.decision.blockingReasons[0];
    const evidence = asRecord(
      asRecord(error.decision.payload).route_decision_evidence,
    );
    const productionLockStatus = text(evidence.production_send_lock_status);
    const blockerCode =
      productionLockStatus && productionLockStatus !== "approved"
        ? "production_send_locked"
        : routeIssueCodeToCustomerBlocker(firstIssue?.code);
    const blocker = makeCustomerOperationBlocker(blockerCode, {
      blocker_reason:
        blockerCode === "production_send_locked"
          ? "Första produktionssändningen kräver godkännande innan PRODAT Z01 får skickas."
          : (firstIssue?.message ?? "Ediel-route blockerades av route engine."),
      next_required_action:
        error.decision.requiredAdminActions[0] ??
        makeCustomerOperationBlocker(blockerCode).next_required_action,
    });
    const blockerDetails = {
      ...blocker,
      route_resolution_status: routeResolutionStatusForZ01Blocker(
        blockerCode,
        blockerCode === "production_send_locked"
          ? "production_send_locked"
          : error.decision.decisionStatus,
      ),
      platform_actor_route_id: await findVerifiedPlatformActorRoute({
        actorId,
        messageFamily: "PRODAT",
        environment,
      }),
      communication_route_id:
        error.decision.communicationRouteId ?? outbound.communication_route_id,
      ediel_route_profile_id: error.decision.edielRouteProfileId,
      company_market_party_route_id: await findCompanyMarketPartyRoute({
        companyId,
        actorId,
        messageFamily: "PRODAT",
      }),
      sender_settings_id: text(evidence.sender_settings_id),
      production_send_lock_status: text(evidence.production_send_lock_status),
    };
    // Even though the message was blocked, persist the route decision result on
    // the outbound: it must carry the (now correct) profile id, sender identity
    // and a route_decision_payload whose environment reflects the real lane.
    await persistOutboundRouteDecision({
      companyId,
      actorUserId,
      outboundId: outbound.id,
      decision: error.decision,
      environment,
      status: "failed",
      failureReason: blocker.blocker_reason,
    });
    await tryUpdateGridOwnerDataRequestStatus(
      {
        actorUserId,
        requestId: dataRequest.id,
        status: "pending",
        externalReference:
          outbound.external_reference ?? dataRequest.external_reference,
        responsePayload: {
          ...(dataRequest.response_payload ?? {}),
          outboundRequestId: outbound.id,
          prodatCode: "Z01",
          blockedReason: blocker.blocker_reason,
          blockerCode: blocker.blocker_code,
          operation_id: operationId,
          blockerDetails,
          routeDecision: error.decision,
        },
        notes: blocker.blocker_reason,
      },
      {
        phase: "route_decision_controlled_blocker",
        blockerCode: blocker.blocker_code,
        outboundRequestId: outbound.id,
        communicationRouteId: error.decision.communicationRouteId ?? null,
        edielRouteProfileId: error.decision.edielRouteProfileId ?? null,
      },
    );

    const blockedOutbound = {
      ...outbound,
      communication_route_id:
        error.decision.communicationRouteId ?? outbound.communication_route_id,
      ediel_route_profile_id:
        error.decision.edielRouteProfileId ??
        outbound.ediel_route_profile_id ??
        null,
      route_decision_payload: {
        ...(error.decision.payload ?? outbound.route_decision_payload ?? {}),
        environment,
      },
      blocking_reasons:
        error.decision.blockingReasons ?? outbound.blocking_reasons ?? null,
      required_admin_actions:
        error.decision.requiredAdminActions ??
        outbound.required_admin_actions ??
        null,
    };

    return {
      dataRequest,
      outbound: blockedOutbound,
      message: null,
      prepared: false,
      blockerReason: blocker.blocker_reason,
      blockerCode: blocker.blocker_code,
      blockerDetails,
    };
  }

  const z01Prerequisites = await evaluateZ01Prerequisites({
    companyId,
    customerId: dataRequest.customer_id,
    siteId: dataRequest.site_id,
    meteringPointId: dataRequest.metering_point_id,
    gridOwnerDataRequestId: dataRequest.id,
    actorUserId,
    ensureFacilityLookup: true,
  });

  if (!z01Prerequisites.canBuildZ01) {
    const blocker = makeZ01FacilityIdentifierBlocker();
    const blockingReason = {
      code: Z01_FACILITY_IDENTIFIER_BLOCKER_CODE,
      source: "z01_prerequisites",
      message: blocker.blocker_reason,
      severity: "blocking",
      metadata: z01Prerequisites.evidence,
    };
    const blockerDetails = {
      ...blocker,
      route_resolution_status: Z01_FACILITY_IDENTIFIER_ROUTE_STATUS,
      platform_actor_route_id: await findVerifiedPlatformActorRoute({
        actorId,
        messageFamily: "PRODAT",
        environment,
      }),
      communication_route_id: routeContext.route.id,
      ediel_route_profile_id:
        routeContext.routeDecision.edielRouteProfileId ??
        outbound.ediel_route_profile_id ??
        null,
      company_market_party_route_id: await findCompanyMarketPartyRoute({
        companyId,
        actorId,
        messageFamily: "PRODAT",
      }),
      sender_settings_id: text(
        asRecord(
          asRecord(routeContext.routeDecision.payload).route_decision_evidence,
        ).sender_settings_id,
      ),
      production_send_lock_status: text(
        asRecord(
          asRecord(routeContext.routeDecision.payload).route_decision_evidence,
        ).production_send_lock_status,
      ),
      facility_lookup: asRecord(z01Prerequisites.evidence.facility_lookup),
      prerequisite_evidence: z01Prerequisites.evidence,
    };

    await persistOutboundRouteDecision({
      companyId,
      actorUserId,
      outboundId: outbound.id,
      decision: routeContext.routeDecision,
      environment,
      status: "failed",
      failureReason: blocker.blocker_reason,
      blockingReasons: [blockingReason],
      requiredAdminActions: [Z01_FACILITY_IDENTIFIER_NEXT_ACTION],
      extraPayload: {
        decision_status: "blocked",
        payload_preflight_status: "blocked",
        payload_blocker_code: Z01_FACILITY_IDENTIFIER_BLOCKER_CODE,
        payload_blocking_reasons: [blockingReason],
        z01_prerequisites: z01Prerequisites.evidence,
      },
    });

    await tryUpdateGridOwnerDataRequestStatus(
      {
        actorUserId,
        requestId: dataRequest.id,
        status: "pending",
        externalReference:
          outbound.external_reference ?? dataRequest.external_reference,
        responsePayload: {
          ...(dataRequest.response_payload ?? {}),
          outboundRequestId: outbound.id,
          prodatCode: "Z01",
          blockedReason: blocker.blocker_reason,
          blockerCode: blocker.blocker_code,
          operation_id: operationId,
          blockerDetails,
          routeDecision: routeContext.routeDecision,
        },
        notes: blocker.blocker_reason,
      },
      {
        phase: "z01_prerequisite_controlled_blocker",
        blockerCode: blocker.blocker_code,
        outboundRequestId: outbound.id,
        communicationRouteId: routeContext.route.id,
        edielRouteProfileId:
          routeContext.routeDecision.edielRouteProfileId ?? null,
      },
    );

    return {
      dataRequest,
      outbound: {
        ...outbound,
        status: "failed",
        communication_route_id: routeContext.route.id,
        ediel_route_profile_id:
          routeContext.routeDecision.edielRouteProfileId ??
          outbound.ediel_route_profile_id ??
          null,
        route_decision_payload: {
          ...routeContext.routeDecision.payload,
          payload_preflight_status: "blocked",
          payload_blocker_code: Z01_FACILITY_IDENTIFIER_BLOCKER_CODE,
          z01_prerequisites: z01Prerequisites.evidence,
        },
        blocking_reasons: [blockingReason],
        required_admin_actions: [Z01_FACILITY_IDENTIFIER_NEXT_ACTION],
      } as OutboundRequestRow,
      message: null,
      prepared: false,
      blockerReason: blocker.blocker_reason,
      blockerCode: blocker.blocker_code,
      blockerDetails,
    };
  }

  // Route decision and Z01 payload prerequisites succeeded. Only now may the
  // outbound become prepared; this avoids a prepared outbound without an
  // EDIFACT draft when facility/metering identifiers are missing.
  await persistOutboundRouteDecision({
    companyId,
    actorUserId,
    outboundId: outbound.id,
    decision: routeContext.routeDecision,
    environment,
    status: "prepared",
    extraPayload: {
      payload_preflight_status: "ready",
      z01_prerequisites: z01Prerequisites.evidence,
    },
  });

  const wireReferences = allocateZ01WireReferences({
    documentReference: outbound.external_reference ?? dataRequest.external_reference ?? null,
    transactionReference: dataRequest.external_reference ?? outbound.external_reference ?? null,
  });
  const externalReference = wireReferences.documentReference;
  const transactionReference = wireReferences.transactionReference;
  const messageVersion =
    (await resolveCanonicalOutboundVersion({
      family: "PRODAT",
      code: "Z01",
      fallback: prodatRouteEdition(),
      standard: "edifact",
      routeDefaultMessageVersion: routeContext.defaultMessageVersion ?? null,
      environment: routeContext.environment,
    })) ?? prodatRouteEdition();

  const applicationReference = routeContext.applicationReference ??
    buildDefaultApplicationReference({
      actorSubAddress: routeContext.senderSubAddress,
      process: "PRODAT",
    });
  const routeProfileId = routeProfileIdFromContext(routeContext, outbound);

  if (!routeProfileId) {
    const blocker = makeCustomerOperationBlocker("route_profile_missing", {
      blocker_reason:
        "Route decision saknar Ediel route profile. Z01-intent kan inte skapas utan route_profile_id.",
      next_required_action:
        "Koppla eller materialisera Ediel route profile för nätägaren och kör om kundautomation.",
    });
    await persistOutboundRouteDecision({
      companyId,
      actorUserId,
      outboundId: outbound.id,
      decision: routeContext.routeDecision,
      environment,
      status: "failed",
      failureReason: blocker.blocker_reason,
      blockingReasons: [
        {
          code: blocker.blocker_code,
          message: blocker.blocker_reason,
          severity: "blocking",
        },
      ],
    });
    await tryUpdateGridOwnerDataRequestStatus(
      {
        actorUserId,
        requestId: dataRequest.id,
        status: "pending",
        externalReference,
        responsePayload: {
          ...(dataRequest.response_payload ?? {}),
          outboundRequestId: outbound.id,
          prodatCode: "Z01",
          blockedReason: blocker.blocker_reason,
          blockerCode: blocker.blocker_code,
          operation_id: operationId,
        },
        notes: blocker.blocker_reason,
      },
      {
        phase: "z01_intent_route_profile_missing",
        blockerCode: blocker.blocker_code,
        outboundRequestId: outbound.id,
      },
    );
    return {
      dataRequest,
      outbound: { ...outbound, status: "failed" } as OutboundRequestRow,
      message: null,
      prepared: false,
      blockerReason: blocker.blocker_reason,
      blockerCode: blocker.blocker_code,
      blockerDetails: { ...blocker, route_resolution_status: "route_profile_missing" },
    };
  }

  if (testBinding) {
    if (routeContext.environment !== "test" || routeProfileId !== testBinding.routeProfileId
      || routeContext.senderEdielId !== testBinding.senderEdielId || routeContext.receiverEdielId !== testBinding.edielId
      || routeContext.route.id !== testBinding.communicationRouteId
      || applicationReference !== resolveApplicationReference({ messageFamily: "PRODAT", messageType: "Z01" })) {
      throw new Error("environment_not_resolved: Testvägen för Z01 har ändrats.");
    }
    const { requireZ01TestBinding } = await import("@/lib/grid-owners/platformGridOwnerResolver");
    await requireZ01TestBinding({ ...testScope, routeId: routeContext.route.id, expected: testBinding });
  }
  const intent = await createEdielMessageIntent({
    actorUserId,
    companyId,
    environment: routeContext.environment,
    market: "electricity",
    messageFamily: "PRODAT",
    messageCode: "Z01",
    businessProcess: "customer_masterdata",
    direction: "outbound",
    senderEdielId: routeContext.senderEdielId,
    senderSubaddress: routeContext.senderSubAddress ?? null,
    receiverEdielId: routeContext.receiverEdielId,
    receiverSubaddress: routeContext.receiverSubAddress ?? null,
    applicationReference,
    routeProfileId,
    communicationRouteId: routeContext.route.id,
    customerId: dataRequest.customer_id,
    customerSiteId: dataRequest.site_id,
    customerInfoRequestId: customerInfoRequestIdFromDataRequest(dataRequest),
    operationId,
    // Live prerequisite evidence wins: the prerequisites read the current
    // customer_sites/metering_points rows, while the request payload can be a
    // stale snapshot from when the request was created.
    facilityId: z01Prerequisites.facilityId ?? facilityIdFromDataRequest(dataRequest),
    meteringPointId: z01Prerequisites.meteringPointId ?? dataRequest.metering_point_id,
    gridAreaCode: gridAreaCodeFromDataRequest(dataRequest),
    interchangeReference: wireReferences.interchangeReference,
    messageReference: wireReferences.messageReference,
    transactionReference,
    idempotencyKey: [
      "customer_masterdata",
      "z01",
      dataRequest.id,
      routeContext.environment,
      routeProfileId,
    ].join(":"),
    routeProfile: {
      applicationReference: routeContext.applicationReference ?? null,
    },
    payload: {
      ...(dataRequest.request_payload ?? {}),
      documentReference: wireReferences.documentReference,
      outbound_request_id: outbound.id,
      grid_owner_data_request_id: dataRequest.id,
      authorization_document_id: dataRequest.authorization_document_id ?? null,
      operation_id: operationId,
      expectedResponse: "PRODAT Z02 eller negativ APERAK",
    },
  });

  if (intent.validationStatus === "blocked") {
    const firstBlocker = intent.blockingReasons?.[0];
    const blockerReason =
      firstBlocker?.message ?? "Z01-intent blockerades av pre-render validation.";
    const blockerCode = firstBlocker?.code ?? "intent_validation_blocked";
    await persistOutboundRouteDecision({
      companyId,
      actorUserId,
      outboundId: outbound.id,
      decision: routeContext.routeDecision,
      environment,
      status: "failed",
      failureReason: blockerReason,
      blockingReasons: intent.blockingReasons as Array<Record<string, unknown>>,
      extraPayload: { intent_id: intent.id, intent_validation_status: "blocked" },
    });
    await markIntentBlocked({
      actorUserId,
      intentId: intent.id,
      outboundId: outbound.id,
      message: blockerReason,
      code: blockerCode,
    });
    await tryUpdateGridOwnerDataRequestStatus(
      {
        actorUserId,
        requestId: dataRequest.id,
        status: "pending",
        externalReference,
        responsePayload: {
          ...(dataRequest.response_payload ?? {}),
          outboundRequestId: outbound.id,
          intentId: intent.id,
          prodatCode: "Z01",
          blockedReason: blockerReason,
          blockerCode,
          operation_id: operationId,
        },
        notes: blockerReason,
      },
      {
        phase: "z01_intent_validation_blocked",
        blockerCode,
        outboundRequestId: outbound.id,
        intentId: intent.id,
      },
    );
    return {
      dataRequest,
      outbound: { ...outbound, status: "failed" } as OutboundRequestRow,
      message: null,
      prepared: false,
      blockerReason,
      blockerCode,
      blockerDetails: {
        blocker_code: blockerCode,
        blocker_reason: blockerReason,
        next_required_action:
          "Åtgärda intent-blockeraren och kör om kundautomation.",
      } as CustomerOperationBlocker,
    };
  }

  // All rendering/finalize/queue now goes through the sanctioned RenderGateway
  // (same controlled-failure semantics as facility lookup): a throw during
  // render is recorded on the intent instead of leaving a half-linked message.
  const renderResult = await renderAndQueueCustomerMasterdataZ01({
    intentId: intent.id,
    actorUserId,
    dataRequest,
    gridOwner,
    routeContext,
    outboundRequestId: outbound.id,
    operationId,
    externalReference,
    transactionReference,
    messageVersion,
    routeProfileId,
  });

  if (renderResult.status === "blocked") {
    const firstBlocker = renderResult.blockingReasons[0];
    const blockerReason =
      firstBlocker?.message ?? "Z01 kunde inte renderas/köas via RenderGateway.";
    const blockerCode = firstBlocker?.code ?? "render_failed";
    await persistOutboundRouteDecision({
      companyId,
      actorUserId,
      outboundId: outbound.id,
      decision: routeContext.routeDecision,
      environment,
      status: "failed",
      failureReason: blockerReason,
      blockingReasons: renderResult.blockingReasons as unknown as Array<Record<string, unknown>>,
      extraPayload: { intent_id: intent.id, render_gateway_status: "blocked" },
    });
    await tryUpdateGridOwnerDataRequestStatus(
      {
        actorUserId,
        requestId: dataRequest.id,
        status: "pending",
        externalReference,
        responsePayload: {
          ...(dataRequest.response_payload ?? {}),
          outboundRequestId: outbound.id,
          intentId: intent.id,
          prodatCode: "Z01",
          blockedReason: blockerReason,
          blockerCode,
          operation_id: operationId,
        },
        notes: blockerReason,
      },
      {
        phase: "z01_render_gateway_blocked",
        blockerCode,
        outboundRequestId: outbound.id,
        intentId: intent.id,
      },
    );
    return {
      dataRequest,
      outbound: { ...outbound, status: "failed" } as OutboundRequestRow,
      message: null,
      prepared: false,
      blockerReason,
      blockerCode,
      blockerDetails: {
        blocker_code: blockerCode,
        blocker_reason: blockerReason,
        next_required_action:
          "Åtgärda render-blockeraren och kör om kundautomation.",
      } as CustomerOperationBlocker,
    };
  }

  const message = renderResult.message;
  if(renderResult.status === 'existing')return {dataRequest,outbound,message,prepared:true,blockerReason:null,blockerCode:null,blockerDetails:null};

  await updateGridOwnerDataRequestStatus({
    actorUserId,
    requestId: dataRequest.id,
    status: "pending",
    externalReference,
    responsePayload: {
      ...(dataRequest.response_payload ?? {}),
      outboundRequestId: outbound.id,
      intentId: intent.id,
      edielMessageId: message.id,
      routeProfileId,
      prodatCode: "Z01",
      expectedResponse:
        "CONTRL/APERAK och därefter PRODAT Z02 eller negativ APERAK",
      routeId: routeContext.route.id,
      operation_id: operationId,
    },
    notes: dataRequest.notes,
  });

  return {
    dataRequest,
    outbound,
    message,
    prepared: true,
    blockerReason: null,
    blockerCode: null,
    blockerDetails: null,
  };
}
