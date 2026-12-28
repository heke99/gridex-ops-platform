"use server";

import { resolveSwitchRuntimeEnvironment } from "@/lib/ediel/flows/switchEnvironment";
import { planSwitchStart, recordSwitchDateTask, signedSwitchStart, switchStartSnapshot } from "@/lib/operations/switchStartIntent";
import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { requireAdminActionAccess } from "@/lib/admin/guards";
import { assertCompanyAccessForGuard } from "@/lib/tenant/entityGuards";
import { supabaseService } from "@/lib/supabase/service";
import {
  findElectricitySupplierMatch,
  saveElectricitySupplier,
} from "@/lib/masterdata/db";
import {
  resolveOwnElectricitySupplier,
  setOwnElectricitySupplier,
} from "@/lib/masterdata/selfSupplier";
import { evaluateSignedSwitchReadiness } from "@/lib/operations/switchRequestReadiness";
import { evaluateSiteSwitchReadiness } from "@/lib/operations/readiness";
import {
  createSupplierSwitchEvent,
  findCustomerSiteById,
  findOpenSupplierSwitchRequestForSite,
  listMeteringPointsForSite,
  listPowersOfAttorneyByCustomerId,
  syncOperationTasksFromReadiness,
} from "@/lib/operations/db";
import { assertNoActiveSwitchLifecycleBlock } from "@/lib/operations/switchLifecycleBlocks";
import { normalSupplierSwitch } from "@/lib/grid-owners/verifiedSupplierSwitch";
import { assertGridOwnerVerifiedForSwitch } from "@/lib/grid-owners/verification";

type SwitchRequestType = "switch" | "move_in" | "move_out_takeover";
type SwitchDirection = "to_us" | "from_us" | "manual";

type RouteRow = {
  id: string;
  route_type: string | null;
  route_name: string | null;
  target_system: string | null;
  target_email: string | null;
  is_active: boolean;
};

function formValue(formData: FormData, key: string): string | null {
  const value = formData.get(key);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function checkboxValue(formData: FormData, key: string): boolean {
  const value = formData.get(key);
  return value === "on" || value === "true" || value === "1";
}

function normalizeDate(value: string | null): string | null {
  if (!value) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function normalizeSwitchRequestType(value: string | null): SwitchRequestType {
  if (value === "move_in" || value === "move_out_takeover") return value;
  return "switch";
}

function normalizeSwitchDirection(value: string | null): SwitchDirection {
  if (value === "from_us" || value === "manual") return value;
  return "to_us";
}

function mapRouteTypeToChannelType(routeType: string | null): string {
  switch (routeType) {
    case "partner_api":
      return "partner_api";
    case "ediel_partner":
      return "ediel_partner";
    case "file_export":
      return "file_export";
    case "email_manual":
      return "email_manual";
    default:
      return "unresolved";
  }
}

async function getActor() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Du måste vara inloggad.");
  }

  return {
    supabase,
    user,
  };
}

async function insertAuditLog(params: {
  actorUserId: string;
  entityType: string;
  entityId: string;
  action: string;
  companyId?: string | null;
  metadata?: unknown;
  newValues?: unknown;
}) {
  const { error } = await supabaseService.from("audit_logs").insert({
    actor_user_id: params.actorUserId,
    entity_type: params.entityType,
    company_id: params.companyId ?? null,
    entity_id: params.entityId,
    action: params.action,
    metadata: params.metadata ?? null,
    new_values: params.newValues ?? null,
  });

  if (error) throw error;
}

async function findBestSupplierSwitchRoute(params: {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  gridOwnerId: string | null;
  companyId: string;
  environment?: "test" | "production";
}): Promise<RouteRow | null> {
  const { supabase, gridOwnerId, companyId } = params;

  if (!gridOwnerId) return null;

  function routes() {
    const query = supabase
      .from("communication_routes")
      .select("id, route_type, route_name, target_system, target_email, is_active")
      .eq("is_active", true)
      .eq("route_scope", "supplier_switch");
    if (!params.environment) return query;
    return params.environment === "production"
      ? query.eq("environment_type", "production")
      : query.in("environment_type", ["tgt_test", "agt_test", "bilateral_test"]);
  }

  const preferred = await routes()
    .eq("grid_owner_id", gridOwnerId)
    .or(`company_id.eq.${companyId},company_id.is.null`)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (preferred.error) throw preferred.error;
  if (preferred.data) return preferred.data as RouteRow;

  const fallback = await routes()
    .is("grid_owner_id", null)
    .or(`company_id.eq.${companyId},company_id.is.null`)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (fallback.error) throw fallback.error;
  return (fallback.data as RouteRow | null) ?? null;
}

async function ensureOutboundForSwitch(params: {
  environment?: "test" | "production";
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  userId: string;
  requestRow: Record<string, unknown> & {
    id: string;
    customer_id: string;
    site_id: string;
    metering_point_id: string;
    grid_owner_id: string | null;
    request_type: string;
    requested_start_date: string | null;
    current_supplier_name: string | null;
    current_supplier_org_number: string | null;
    incoming_supplier_name: string | null;
    incoming_supplier_org_number: string | null;
    price_area_code: string | null;
    company_id?: string | null;
  };
}): Promise<{
  outboundId: string | null;
  routeResolved: boolean;
  channelType: string;
}> {
  const { supabase, userId, requestRow } = params;

  const existingOutbound = await supabase
    .from("outbound_requests")
    .select("id, status, channel_type")
    .eq("source_type", "supplier_switch_request")
    .eq("source_id", requestRow.id)
    .eq("company_id", requestRow.company_id ?? "")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingOutbound.error) throw existingOutbound.error;

  if (existingOutbound.data) {
    return {
      outboundId: existingOutbound.data.id,
      routeResolved: existingOutbound.data.channel_type !== "unresolved",
      channelType: existingOutbound.data.channel_type,
    };
  }

  const route = await findBestSupplierSwitchRoute({
    supabase, environment: params.environment,
    gridOwnerId: requestRow.grid_owner_id,
    companyId: requestRow.company_id ?? "",
  });

  const channelType = route
    ? mapRouteTypeToChannelType(route.route_type)
    : "unresolved";

  // Z03 may only reuse a queue entry owned by this exact request in its
  // original environment. A later change of environment must stop the reuse.
  const outboundPayload = {
    ...(params.environment ? { environment: params.environment, operation_id: requestRow.id } : {}),
    switch_request_id: requestRow.id,
    request_type: requestRow.request_type,
    current_supplier_name: requestRow.current_supplier_name,
    current_supplier_org_number: requestRow.current_supplier_org_number,
    incoming_supplier_name: requestRow.incoming_supplier_name,
    incoming_supplier_org_number: requestRow.incoming_supplier_org_number,
    requested_start_date: requestRow.requested_start_date,
    grid_owner_id: requestRow.grid_owner_id,
    price_area_code: requestRow.price_area_code,
  };

  const { data: outboundRow, error: outboundError } = await supabase
    .from("outbound_requests")
    .insert({
      company_id: requestRow.company_id ?? null,
      customer_id: requestRow.customer_id,
      site_id: requestRow.site_id,
      metering_point_id: requestRow.metering_point_id,
      grid_owner_id: requestRow.grid_owner_id,
      communication_route_id: route?.id ?? null,
      request_type: "supplier_switch",
      source_type: "supplier_switch_request",
      source_id: requestRow.id,
      ...(params.environment ? { operation_id: requestRow.id } : {}),
      status: "queued",
      channel_type: channelType,
      payload: outboundPayload,
      period_start: requestRow.requested_start_date,
      queued_at: new Date().toISOString(),
      attempts_count: 0,
      created_by: userId,
      updated_by: userId,
    })
    .select("id, status, channel_type")
    .single();

  if (outboundError) throw outboundError;

  const { error: eventError } = await supabase
    .from("outbound_dispatch_events")
    .insert({
      outbound_request_id: outboundRow.id,
      event_type: "queued",
      event_status: route ? "queued" : "missing_route",
      message: route
        ? `Outbound köad automatiskt via route ${route.route_name ?? route.id}.`
        : "Outbound skapad utan route. Kräver manuell route-resolution.",
      payload: {
        routeResolved: Boolean(route),
        communicationRouteId: route?.id ?? null,
        channelType,
      },
      created_by: userId,
    });

  if (eventError) throw eventError;

  await createSupplierSwitchEvent(supabase, {
    switchRequestId: requestRow.id,
    eventType: route ? "outbound_queued" : "outbound_unresolved",
    eventStatus: route ? "queued" : "missing_route",
    message: route
      ? "Outbound skapades automatiskt efter switchskapande."
      : "Switch skapades men saknar communication route mot nätägare.",
    payload: {
      outboundRequestId: outboundRow.id,
      communicationRouteId: route?.id ?? null,
      channelType,
    },
    companyId: requestRow.company_id ?? null,
  });

  return {
    outboundId: outboundRow.id,
    routeResolved: Boolean(route),
    channelType,
  };
}

async function getSupplierById(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  companyId: string,
  supplierId: string,
): Promise<{
  id: string;
  name: string | null;
  org_number: string | null;
} | null> {
  // shared counterparty registry plus this tenant's own records
  const { data, error } = await supabase
    .from("electricity_suppliers")
    .select("id, name, org_number")
    .eq("id", supplierId)
    .or(`company_id.is.null,company_id.eq.${companyId}`)
    .maybeSingle();

  if (error) throw error;
  return data ?? null;
}

async function ensureSupplierRecord(params: {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  companyId: string;
  supplierId: string | null;
  supplierName: string | null;
  supplierOrgNumber: string | null;
  supplierEmail: string | null;
  supplierPhone: string | null;
  saveIfMissing: boolean;
  forceCreateIfMarkedAsOwn: boolean;
}): Promise<{
  resolvedSupplierId: string | null;
  resolvedSupplierName: string | null;
  resolvedSupplierOrgNumber: string | null;
}> {
  const {
    supabase,
    companyId,
    supplierId,
    supplierName,
    supplierOrgNumber,
    supplierEmail,
    supplierPhone,
    saveIfMissing,
    forceCreateIfMarkedAsOwn,
  } = params;

  const resolvedSupplierId = supplierId;
  let resolvedSupplierName = supplierName;
  let resolvedSupplierOrgNumber = supplierOrgNumber;

  if (resolvedSupplierId) {
    const supplier = await getSupplierById(
      supabase,
      companyId,
      resolvedSupplierId,
    );
    if (supplier) {
      resolvedSupplierName = resolvedSupplierName ?? supplier.name ?? null;
      resolvedSupplierOrgNumber =
        resolvedSupplierOrgNumber ?? supplier.org_number ?? null;
      return {
        resolvedSupplierId,
        resolvedSupplierName,
        resolvedSupplierOrgNumber,
      };
    }
  }

  if (!resolvedSupplierName) {
    return {
      resolvedSupplierId: null,
      resolvedSupplierName: null,
      resolvedSupplierOrgNumber: resolvedSupplierOrgNumber ?? null,
    };
  }

  const existing = await findElectricitySupplierMatch(supabase, {
    name: resolvedSupplierName,
    orgNumber: resolvedSupplierOrgNumber,
    companyId,
  });

  if (existing) {
    return {
      resolvedSupplierId: existing.id,
      resolvedSupplierName: existing.name,
      resolvedSupplierOrgNumber: existing.org_number,
    };
  }

  if (!saveIfMissing && !forceCreateIfMarkedAsOwn) {
    return {
      resolvedSupplierId: null,
      resolvedSupplierName,
      resolvedSupplierOrgNumber,
    };
  }

  const saved = await saveElectricitySupplier(supabase, {
    name: resolvedSupplierName,
    org_number: resolvedSupplierOrgNumber ?? null,
    market_actor_code: null,
    ediel_id: null,
    contact_name: null,
    email: supplierEmail,
    customer_service_email: supplierEmail,
    switching_email: supplierEmail,
    contract_email: null,
    website: null,
    phone: supplierPhone,
    notes: "Skapad direkt från kundkortets switchflöde.",
    is_active: true,
  });

  return {
    resolvedSupplierId: saved.id,
    resolvedSupplierName: saved.name,
    resolvedSupplierOrgNumber: saved.org_number,
  };
}

export async function createDynamicSupplierSwitchRequestAction(
  formData: FormData,
): Promise<void | { code: string; message: string }> {
  const guard = await requireAdminActionAccess({ allOf: ["switching.write"] });

  const { supabase, user } = await getActor();

  const customerId = formValue(formData, "customer_id");
  const siteId = formValue(formData, "site_id");
  const requestType = normalizeSwitchRequestType(
    formValue(formData, "request_type"),
  );
  const switchDirection = normalizeSwitchDirection(
    formValue(formData, "switch_direction"),
  );
  const requestedStartDate = normalizeDate(
    formValue(formData, "requested_start_date"),
  );

  if (!customerId || !siteId) {
    throw new Error("Customer ID eller site ID saknas");
  }

  const site = await findCustomerSiteById(supabase, siteId);

  if (!site) {
    throw new Error("Anläggningen kunde inte hittas");
  }
  if (site.customer_id !== customerId) {
    throw new Error("Anläggningen tillhör inte vald kund.");
  }
  const companyId = await assertCompanyAccessForGuard(site.company_id, guard);

  const currentSupplierId = formValue(formData, "current_supplier_id");
  const incomingSupplierId = formValue(formData, "incoming_supplier_id");

  const currentSupplierEmail = formValue(formData, "current_supplier_email");
  const currentSupplierPhone = formValue(formData, "current_supplier_phone");
  const incomingSupplierEmail = formValue(formData, "incoming_supplier_email");
  const incomingSupplierPhone = formValue(formData, "incoming_supplier_phone");

  const saveNewCurrentSupplier = checkboxValue(
    formData,
    "save_new_current_supplier",
  );
  const saveNewIncomingSupplier = checkboxValue(
    formData,
    "save_new_incoming_supplier",
  );

  if (saveNewCurrentSupplier || saveNewIncomingSupplier) {
    await requireAdminActionAccess({ allOf: ["masterdata.write"] });
  }

  const markCurrentSupplierAsOwn = checkboxValue(
    formData,
    "mark_current_supplier_as_own",
  );
  const markIncomingSupplierAsOwn = checkboxValue(
    formData,
    "mark_incoming_supplier_as_own",
  );

  if (markCurrentSupplierAsOwn || markIncomingSupplierAsOwn) {
    await requireAdminActionAccess({ allOf: ["masterdata.write"] });
  }

  let currentSupplierName = formValue(formData, "current_supplier_name");
  let currentSupplierOrgNumber = formValue(
    formData,
    "current_supplier_org_number",
  );

  let incomingSupplierName = formValue(formData, "incoming_supplier_name");
  let incomingSupplierOrgNumber = formValue(
    formData,
    "incoming_supplier_org_number",
  );

  const ownSupplierLookup = await resolveOwnElectricitySupplier(
    supabase,
    companyId,
  );
  const ownSupplier = ownSupplierLookup.supplier;

  if (switchDirection === "to_us" && ownSupplier) {
    incomingSupplierName = incomingSupplierName ?? ownSupplier.name;
    incomingSupplierOrgNumber =
      incomingSupplierOrgNumber ?? ownSupplier.org_number ?? null;
  }

  if (switchDirection === "from_us" && ownSupplier) {
    currentSupplierName = currentSupplierName ?? ownSupplier.name;
    currentSupplierOrgNumber =
      currentSupplierOrgNumber ?? ownSupplier.org_number ?? null;
  }

  const currentSupplierResult = await ensureSupplierRecord({
    supabase,
    companyId,
    supplierId: currentSupplierId,
    supplierName: currentSupplierName,
    supplierOrgNumber: currentSupplierOrgNumber,
    supplierEmail: currentSupplierEmail,
    supplierPhone: currentSupplierPhone,
    saveIfMissing: saveNewCurrentSupplier,
    forceCreateIfMarkedAsOwn: markCurrentSupplierAsOwn,
  });

  currentSupplierName = currentSupplierResult.resolvedSupplierName;
  currentSupplierOrgNumber = currentSupplierResult.resolvedSupplierOrgNumber;

  const incomingSupplierResult = await ensureSupplierRecord({
    supabase,
    companyId,
    supplierId: incomingSupplierId,
    supplierName: incomingSupplierName,
    supplierOrgNumber: incomingSupplierOrgNumber,
    supplierEmail: incomingSupplierEmail,
    supplierPhone: incomingSupplierPhone,
    saveIfMissing: saveNewIncomingSupplier,
    forceCreateIfMarkedAsOwn: markIncomingSupplierAsOwn,
  });

  incomingSupplierName = incomingSupplierResult.resolvedSupplierName;
  incomingSupplierOrgNumber = incomingSupplierResult.resolvedSupplierOrgNumber;

  if (switchDirection === "to_us" && !incomingSupplierName) {
    throw new Error(
      ownSupplier
        ? "Inkommande leverantör saknas trots att riktningen är till oss."
        : "Ingen egen leverantör kunde identifieras automatiskt. Be en plattformsadministratör bekräfta Egen elleverantör på bolagskortet och ladda sedan om kundkortet.",
    );
  }

  if (switchDirection === "from_us" && !currentSupplierName) {
    throw new Error(
      ownSupplier
        ? "Nuvarande leverantör saknas trots att riktningen är från oss."
        : "Ingen egen leverantör kunde identifieras automatiskt. Välj eller skriv nuvarande leverantör manuellt.",
    );
  }

  // r443: varje byte har en ny leverantör; prod håller incoming_supplier_name NOT NULL utan
  // standardvärde, så även riktningen manual kräver den.
  if (!incomingSupplierName) {
    throw new Error(
      switchDirection === "from_us"
        ? "Vid byte från oss måste ny/incoming leverantör anges."
        : "Ny/incoming leverantör måste anges för leverantörsbytet.",
    );
  }

  if (markCurrentSupplierAsOwn) {
    if (!currentSupplierResult.resolvedSupplierId) {
      throw new Error(
        "Nuvarande leverantör kunde inte markeras som vår egen eftersom posten inte kunde kopplas eller sparas i leverantörsregistret.",
      );
    }
    await setOwnElectricitySupplier(
      supabase,
      companyId,
      currentSupplierResult.resolvedSupplierId,
    );
  }

  if (markIncomingSupplierAsOwn) {
    if (!incomingSupplierResult.resolvedSupplierId) {
      throw new Error(
        "Inkommande leverantör kunde inte markeras som vår egen eftersom posten inte kunde kopplas eller sparas i leverantörsregistret.",
      );
    }
    await setOwnElectricitySupplier(
      supabase,
      companyId,
      incomingSupplierResult.resolvedSupplierId,
    );
  }

  await supabase
    .from("customer_sites")
    .update({
      current_supplier_name: currentSupplierName ?? site.current_supplier_name,
      current_supplier_org_number:
        currentSupplierOrgNumber ?? site.current_supplier_org_number,
      updated_by: user.id,
    })
    .eq("id", site.id)
    .eq("company_id", companyId)
    .eq("customer_id", customerId);

  const refreshedSite = await findCustomerSiteById(supabase, siteId);

  if (
    !refreshedSite ||
    refreshedSite.company_id !== companyId ||
    refreshedSite.customer_id !== customerId
  ) {
    throw new Error("Kunde inte läsa uppdaterad anläggning i rätt bolag.");
  }

  await assertNoActiveSwitchLifecycleBlock(supabase, {
    companyId,
    customerId,
    siteId,
  });

  const existingOpenRequest = await findOpenSupplierSwitchRequestForSite(
    supabase,
    {
      customerId,
      siteId,
      companyId,
    },
  );

  if (existingOpenRequest) {
    revalidatePath(`/admin/customers/${customerId}`);
    // Surface the duplicate instead of silently returning — the operator must
    // know why no new switch was created.
    throw new Error(
      "Det finns redan ett öppet leverantörsbyte för anläggningen. Hantera det pågående bytet i stället för att skapa ett nytt.",
    );
  }

  const [meteringPoints, powersOfAttorney] = await Promise.all([
    listMeteringPointsForSite(supabase, siteId).then((rows) =>
      rows.filter((row) => row.company_id === companyId),
    ),
    listPowersOfAttorneyByCustomerId(supabase, customerId, { companyId }),
  ]);

  let readiness = evaluateSiteSwitchReadiness({
    site: refreshedSite,
    meteringPoints,
    powersOfAttorney,
  });

  const normalSwitch = switchDirection === "to_us" && requestType === "switch";
  const scope = { companyId, customerId, siteId, pointId: readiness.candidateMeteringPointId ?? "" };
  const intent = normalSwitch && scope.pointId ? await signedSwitchStart(supabase, scope) : null;
  if (intent) {
    await assertNoActiveSwitchLifecycleBlock(supabase, {
      companyId, customerId, siteId, meteringPointId: scope.pointId, contractId: intent.contract.id,
    });
    readiness = evaluateSignedSwitchReadiness({
      site: refreshedSite, meteringPoints, powersOfAttorney, intent, pointId: scope.pointId,
    });
  }
  const plan = intent ? planSwitchStart({ requestType, requestedStartDate }, intent) : null;
  await syncOperationTasksFromReadiness(supabase, readiness, companyId);

  if (!readiness.isReady || !readiness.candidateMeteringPointId) {
    await insertAuditLog({
      actorUserId: user.id,
      entityType: "customer_site",
      entityId: siteId,
      action: "dynamic_switch_request_blocked",
      companyId,
      metadata: {
        customerId,
        siteId,
        requestType,
        readiness,
        switchDirection,
        ownSupplierResolution: ownSupplierLookup.resolution,
        currentSupplierName,
        incomingSupplierName,
        markedCurrentAsOwn: markCurrentSupplierAsOwn,
        markedIncomingAsOwn: markIncomingSupplierAsOwn,
      },
    });

    revalidatePath(`/admin/customers/${customerId}`);
    revalidatePath("/admin/operations");
    revalidatePath("/admin/operations/tasks");
    return {
      code: "readiness",
      message: readiness.issues.some(issue => issue.code.startsWith("power_of_attorney"))
        ? "Bytet har inte startat. Kontrollera fullmaktens omfattning, giltighet, anläggning och avtal under Fullmakt och komplett avtal. Se även Uppgifter."
        : "Bytet har inte startat. Öppna Uppgifter för att se vilka uppgifter som saknas för anläggningen.",
    };
  }

  const meteringPoint =
    meteringPoints.find(
      (point) => point.id === readiness.candidateMeteringPointId,
    ) ?? null;

  if (!meteringPoint) {
    throw new Error("Kunde inte hitta kandidat-mätpunkt för switchärendet");
  }

  const resolvedGridOwnerId = meteringPoint.grid_owner_id ?? refreshedSite.grid_owner_id ?? null;
  const environment = normalSwitch && intent && !plan?.review
    ? await resolveSwitchRuntimeEnvironment({ companyId })
    : undefined;
  try {
    await assertGridOwnerVerifiedForSwitch(resolvedGridOwnerId, companyId, {
      environment,
      normalSwitch: normalSwitch && intent !== null && normalSupplierSwitch({ request_type: requestType }, refreshedSite, intent.contract),
    });
  } catch (error) {
    await insertAuditLog({
      actorUserId: user.id,
      entityType: "customer_site",
      entityId: siteId,
      action: "supplier_switch_blocked_grid_owner_readiness",
      companyId,
      metadata: {
        customerId,
        siteId,
        gridOwnerId: resolvedGridOwnerId,
        reason: error instanceof Error ? error.message : String(error),
        requestType,
        switchDirection,
      },
    });
    throw new Error("Leverantörsbyte kan inte startas eftersom nätägarens tekniska väg inte är klar. Kontakta plattformsadministratör eller kontrollera bolagets produktionsinställningar.");
  }

  if (normalSwitch && !intent) throw new Error("Kontrollera kundens signerade avtal och startval.");
  const validationSnapshot = {
    ...(plan ? { startDateCalculation: plan.calculation } : {}),
    isReady: readiness.isReady,
    issueCount: readiness.issues.length,
    issues: readiness.issues,
    issueCodes: readiness.issues.map((issue) => issue.code),
    candidateMeteringPointId: readiness.candidateMeteringPointId,
    latestPowerOfAttorneyId: readiness.latestPowerOfAttorneyId,
    validatedAt: new Date().toISOString(),
  };

  // Use the same authenticated transaction as the operations view. It checks
  // the writer, protected customer and dispatch evidence before committing
  // the request and its creation event together.
  const { data: created, error: requestError } = await supabase.rpc("gridex_create_supplier_switch_v1", {
    p_company_id: companyId,
    p_request: {
      customer_id: customerId,
      site_id: refreshedSite.id,
      metering_point_id: meteringPoint.id,
      power_of_attorney_id: readiness.latestPowerOfAttorneyId,
      request_type: requestType,
      status: plan?.review ? "manual_followup_required" : "queued",
      requested_start_date: plan?.date ?? requestedStartDate,
      ...(intent && plan ? {
        contract_id: intent.contract.id, customer_contract_id: intent.contract.id, customer_site_id: siteId,
        ...switchStartSnapshot(scope, intent, plan.date),
      } : {}),
      current_supplier_name:
        currentSupplierName ?? refreshedSite.current_supplier_name,
      current_supplier_org_number:
        currentSupplierOrgNumber ?? refreshedSite.current_supplier_org_number,
      incoming_supplier_name: incomingSupplierName,
      incoming_supplier_org_number: incomingSupplierOrgNumber ?? null,
      grid_owner_id: resolvedGridOwnerId,
      price_area_code:
        meteringPoint.price_area_code ?? refreshedSite.price_area_code ?? null,
      validation_snapshot: validationSnapshot,
      created_by: user.id,
      updated_by: user.id,
      company_id: companyId,
    },
    p_event: {
      event_type: "created",
      event_status: "success",
      created_by: user.id,
      message: plan?.review?.message ?? plan?.change ?? "Switchärende skapat från kundkortets dynamiska switchpanel.",
      payload: {
        requestType,
        switchDirection,
        ownSupplierResolution: ownSupplierLookup.resolution,
        requestedStartDate: plan?.requested ?? requestedStartDate,
        effectiveStartDate: plan?.date ?? requestedStartDate,
        currentSupplierName,
        currentSupplierOrgNumber,
        incomingSupplierName,
        incomingSupplierOrgNumber,
        markedCurrentAsOwn: markCurrentSupplierAsOwn,
        markedIncomingAsOwn: markIncomingSupplierAsOwn,
      },
    },
  });
  if (requestError?.code === "23514" && requestError.message === "supplier_switch_not_ready" &&
      requestError.details?.split(",").includes("signed_pdf_not_archived_or_hash_mismatch")) {
    return {
      code: "signed_pdf_not_archived_or_hash_mismatch",
      message: "Bytet har inte startat. Arkivet kunde inte bekräfta den signerade avtalsfilen. Be plattformsadministratören kontrollera arkiveringen av befintligt avtal. Registrera inte kunden på nytt.",
    };
  }
  if (requestError) throw requestError;
  const requestRow = created?.request;
  if (!requestRow?.id || requestRow.company_id !== companyId ||
      requestRow.customer_id !== customerId || requestRow.site_id !== siteId ||
      requestRow.metering_point_id !== meteringPoint.id) {
    throw new Error("Bytets sparade kund, bolag och anläggning kunde inte bekräftas.");
  }

  if (plan?.review && intent) {
    await recordSwitchDateTask(supabase, { ...scope, contractId: intent.contract.id }, requestRow.id, plan, user.id);
    revalidatePath(`/admin/customers/${customerId}`);
    revalidatePath("/admin/operations/tasks");
    return;
  }

  const outboundResult = await ensureOutboundForSwitch({
    supabase, environment,
    userId: user.id,
    requestRow: {
      ...requestRow,
      request_type: requestType,
    },
  });

  if (normalSwitch && intent && plan) {
    // The operator's queued request is also the source of the scheduled job.
    // The job keeps its own operation id and the shared customer/site retry key.
    const { enqueueSupplierSwitchAutomation } = await import("@/lib/customer-operations/automation");
    await enqueueSupplierSwitchAutomation({
      companyId, customerId, siteId, meteringPointId: meteringPoint.id,
      actorUserId: user.id, source: "customer_card_normal_switch",
      payloadContext: {
        supplier_switch_request_id: requestRow.id,
        contract_id: intent.contract.id,
        requested_start_date: plan.date,
      },
    });
  }

  await insertAuditLog({
    actorUserId: user.id,
    entityType: "supplier_switch_request",
    entityId: requestRow.id,
    action: "dynamic_supplier_switch_request_created",
    companyId: requestRow.company_id ?? refreshedSite.company_id ?? null,
    newValues: requestRow,
    metadata: {
      customerId,
      siteId,
      requestType,
      switchDirection,
      validationSnapshot,
      outbound: outboundResult,
      ownSupplierResolution: ownSupplierLookup.resolution,
      markedCurrentAsOwn: markCurrentSupplierAsOwn,
      markedIncomingAsOwn: markIncomingSupplierAsOwn,
    },
  });

  revalidatePath(`/admin/customers/${customerId}`);
  revalidatePath("/admin/operations");
  revalidatePath("/admin/operations/tasks");
  revalidatePath("/admin/operations/switches");
  revalidatePath("/admin/outbound");
  revalidatePath("/admin/outbound/unresolved");
}
