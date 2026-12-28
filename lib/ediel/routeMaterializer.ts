import { prodatRulePackEdition } from './rulebook/prodatRulePackEdition'
//lib/ediel/routeMaterializer.ts
import { UUID_PATTERN } from "@/lib/ediel/matching/postgrestFilter";
import { requireElRegistryRouteSource, type SourceQualifiedRegistryRoute } from "@/lib/actor-registry/registryMarketSource";
import { supabaseService } from "@/lib/supabase/service";
import { tenantDb } from "@/lib/supabase/tenantDb";
import { gridOwnerE73Reference } from "@/lib/ediel/gridOwnerTransport";
import { evaluateRouteProfileProductionReadiness } from "@/lib/ediel/routeProfileProductionReadiness";
import { makeCustomerOperationBlocker } from "@/lib/customer-operations/blockers";
import { getCompanyGridOwnerRouteReadiness } from "@/lib/ediel/companyRouteReadiness";
import {
  resolveSenderSettings,
  senderSettingProductionLockStatus,
  type SenderSettingRow,
} from "@/lib/ediel/senderSettingsResolver";
import { projectCanonicalAckMode } from "@/lib/ediel/ack/routeAckModeProjection";
import { resolveCanonicalActorContext } from "@/lib/ediel/core/actorRegistry";
import { operationalProfileRole, processActorRole, tenantMarketRoleFor, type EdielActorRole } from "@/lib/ediel/core/marketRole";
import { validateRouteDeclaredApplicationReference } from "@/lib/ediel/core/applicationReferenceResolver";
import { validateApplicationReferencePolicy } from "@/lib/ediel/intent/applicationReferencePolicy";
import { canonicalAiListProfile } from "@/lib/ediel/rulebook/canonicalEdielFacade";
import {
  routeScopeForProcess,
  targetSystemForEnvironment,
} from "@/lib/ediel/routeMatrix";

type JsonRecord = Record<string, unknown>;

function pgErrorCode(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && code.trim() ? code.trim() : null;
}

function pgErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  const candidate = error as { message?: unknown; details?: unknown; hint?: unknown } | null;
  return [candidate?.message, candidate?.details, candidate?.hint]
    .filter((value): value is string => typeof value === "string" && value.length > 0)
    .join(" ") || String(error ?? "unknown_error");
}

function isSchemaError(error: unknown): boolean {
  const code = pgErrorCode(error) ?? "";
  return (
    ["42P01", "42703", "PGRST204", "PGRST205"].includes(code) ||
    /schema cache|does not exist|column .* does not exist|could not find the table/i.test(pgErrorMessage(error))
  );
}

function isUniqueViolation(error: unknown): boolean {
  return pgErrorCode(error) === "23505";
}

// Maps a thrown upsert error to the structured per-step reason code so the
// caller never surfaces a raw exception into a Server Component render.
function stepFailureReason(
  error: unknown,
  insertFailed: string,
  updateFailed: string,
  isUpdate: boolean,
): string {
  if (isSchemaError(error)) return "schema_mismatch";
  if (isUniqueViolation(error)) return "duplicate_route_conflict";
  return isUpdate ? updateFailed : insertFailed;
}

export type PlatformActorRouteRow = {
  id: string;
  actor_id: string;
  message_family: string;
  application_reference: string | null;
  environment: "test" | "production";
  subaddress: string | null;
  communication_type: string | null;
  communication_address: string | null;
  party_id: string | null;
  interchange_party_id: string | null;
  is_verified: boolean;
  auto_send_allowed?: boolean | null;
  registry_market?: string | null;
  valid_from?: string | null;
  valid_to?: string | null;
  status: string;
  metadata: JsonRecord | null;
};

export type GridOwnerMaterializationRow = {
  id: string;
  company_id: string | null;
  name: string | null;
  ediel_id: string | null;
  platform_market_actor_id: string | null;
};

export type ActorSettingRow = SenderSettingRow;

export type RouteMaterializationResult = {
  platformActorRouteId: string;
  companyId: string | null;
  gridOwnerId: string | null;
  status: "materialized" | "skipped" | "blocked";
  reasonCode: string | null;
  nextRequiredAction: string | null;
  communicationRouteId: string | null;
  edielRouteProfileId: string | null;
  companyMarketPartyRouteId: string | null;
  technicalMessage?: string | null;
  messageFamily?: string | null;
  messageCode?: string | null;
  environment?: string | null;
};

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function upper(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toUpperCase();
}

function lower(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function metadata(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}


function defaultMessageCode(messageFamily: string): string | null {
  if (upper(messageFamily) === "PRODAT") return "Z01";
  if (upper(messageFamily) === "AI_LIST") return canonicalAiListProfile().supplierOutboundType;
  return null;
}

function materializedFamily(sourceFamily: string): string {
  return upper(sourceFamily) === "AI" ? "AI_LIST" : upper(sourceFamily);
}

/** Steg 12. Kandidatbolag väljs per marknadsroll. Aktören och mandatet
 * verifieras separat för det valda bolaget före första skrivningen. */
export type TenantActorRoleRow = {
  company_id: string | null;
  role_code: string | null;
  valid_from?: string | null;
  valid_to?: string | null;
};

const SUPPLIER_ROLE_CODES = new Set(["supplier", "electricity_supplier", "ddq"]);

export function tenantRoleMatches(row: TenantActorRoleRow, messageFamily: string, role?: EdielActorRole): boolean {
  if (role === "energy_service_company") return row.role_code === tenantMarketRoleFor(role);
  if (upper(messageFamily) !== "PRODAT") return true;
  return SUPPLIER_ROLE_CODES.has(lower(row.role_code));
}

export function companyIdsFromTenantRoles(
  rows: readonly TenantActorRoleRow[],
  messageFamily: string,
  at: Date = new Date(),
  role?: EdielActorRole,
): string[] {
  const ids = new Set<string>();
  for (const row of rows) {
    if (!row.company_id) continue;
    if (row.valid_from && new Date(row.valid_from) > at) continue;
    if (row.valid_to && new Date(row.valid_to) <= at) continue;
    if (tenantRoleMatches(row, messageFamily, role)) ids.add(row.company_id);
  }
  return [...ids].sort();
}

function routeAllowsBlankSubaddress(route: PlatformActorRouteRow): boolean {
  const meta = metadata(route.metadata);
  const status = lower(meta.subaddress_status);
  return (
    !text(route.subaddress) &&
    (status === "not_required_confirmed" ||
      meta.blank_subaddress_requires_review === false)
  );
}

export async function getPlatformActorRoute(
  routeId: string,
): Promise<PlatformActorRouteRow | null> {
  const { data, error } = await supabaseService
    .from("platform_actor_routes")
    .select("*")
    .eq("id", routeId)
    .maybeSingle();
  if (error) throw error;
  return (data as PlatformActorRouteRow | null) ?? null;
}

async function getMappedGridOwners(
  actorId: string, environment: string,
): Promise<GridOwnerMaterializationRow[]> {
  const { data, error } = await supabaseService
    .from("grid_owners")
    .select("id,company_id,name,ediel_id,platform_market_actor_id,environment,is_active")
    .eq("environment", environment)
    .eq("platform_market_actor_id", actorId)
    .eq("is_active", true);
  if (error) throw error;
  return (data ?? []).filter(row => row.environment === environment && row.is_active === true &&
    row.platform_market_actor_id === actorId && (row.company_id === null || Boolean(text(row.company_id))));
}

export async function candidateCompanyIdsForTest(params: {
  gridOwnerCompanyId?: string | null;
  environment: string;
  messageFamily: string;
}): Promise<string[]> {
  return candidateCompanyIds(params);
}

async function candidateCompanyIds(params: {
  actorRole?: EdielActorRole;
  gridOwnerCompanyId?: string | null;
  environment: string;
  messageFamily: string;
}): Promise<string[]> {
  if (params.gridOwnerCompanyId) return [params.gridOwnerCompanyId];
  // service-role-undantag PLATTFORMSJOBB_ALLA_BOLAG: en plattformsaktörs rutt materialiseras till varje bolag med giltig roll; varje rad skrivs sedan per bolag.
  const { data, error, count } = await supabaseService
    .from("tenant_actor_roles")
    .select("company_id,role_code,valid_from,valid_to", { count: "exact" })
    .eq("environment", params.environment)
    .not("company_id", "is", null)
    .limit(2000);
  if (error) throw error;
  if (!data || count !== data.length) throw new Error("incomplete_tenant_actor_roles");
  return companyIdsFromTenantRoles((data ?? []) as TenantActorRoleRow[], params.messageFamily, new Date(), params.actorRole);
}

function routeIdentity(route: PlatformActorRouteRow, family: string, code: string | null, registryApp: string | null) {
  let applicationReference = text(route.application_reference) ?? text(registryApp);
  if (family === "UTILTS" && route.environment === "production") {
    if (upper(code) === "ERR") throw new Error("utilts_application_reference_message_unsupported:ERR");
    if ((code !== null && code !== "E73") || route.application_reference !== registryApp ||
      (registryApp !== null && !gridOwnerE73Reference(registryApp))) {
      throw new Error("ediel_registry_materialization_scope_mismatch");
    }
    // A generic network profile does not bind UNB 0026. E73 selects it per request.
    const actorRole = processActorRole(registryApp);
    return { applicationReference: registryApp, actorRole: actorRole ?? undefined,
      marketRole: actorRole ? tenantMarketRoleFor(actorRole) : undefined };
  }
  // A family-only registry entry has no field 311. In UTILTS a unique
  // tenant profile may supply it. Do not invent a DDQ or DGI default.
  if (family === "UTILTS" && !applicationReference) {
    return { applicationReference: null, actorRole: undefined, marketRole: undefined };
  }
  if (family === "PRODAT" || family === "UTILTS") {
    const checked = validateRouteDeclaredApplicationReference({
      messageFamily: family, businessCode: code, routeProfile: { applicationReference },
    });
    if (!checked.ok || (text(registryApp) && upper(registryApp) !== upper(checked.policyApplicationReference))) {
      throw new Error("ediel_application_reference_route_mismatch");
    }
    applicationReference = checked.policyApplicationReference;
  }
  const actorRole = family === "AI_LIST" ? "supplier" : processActorRole(applicationReference);
  if (!actorRole) throw new Error("ediel_registry_materialization_scope_mismatch");
  return { applicationReference, actorRole, marketRole: tenantMarketRoleFor(actorRole) };
}

// Only explicit actor eligibility decisions are local to one company.
// Database availability and unexpected errors must still reach the caller.
const actorRefusals = new Set([
  "canonical_actor_market_role_missing", "canonical_actor_legacy_identity_mismatch",
  "ambiguous_active_tenant_ediel_actor_setting", "tenant_market_roles_missing",
  "tenant_ediel_profile_not_enabled", "tenant_legal_ediel_identity_not_unique",
  "tenant_ediel_transport_agent_mandate_role_not_held", "tenant_ediel_transport_agent_agreement_incomplete",
  "tenant_ediel_transport_agent_agreement_unreadable", "tenant_ediel_transport_agent_actor_missing",
  "tenant_ediel_transport_agent_not_distinct", "tenant_ediel_transport_agent_ambiguous",
  "transport_actor_ediel_identity_not_unique",
]);

async function materializationSender(
  companyId: string, environment: PlatformActorRouteRow["environment"],
  messageFamily: string, messageCode: string | null, identity: ReturnType<typeof routeIdentity>,
) {
  const network = environment === "production" && messageFamily === "UTILTS";
  const sender = await resolveSenderSettings({ companyId, environment, messageFamily,
    messageCode: network ? "E73" : messageCode, ...identity });
  if (sender.status !== "resolved" || messageFamily === "AI_LIST") return sender;
  const selected = sender.setting;
  const missing = { status: "missing", blockerCode: "sender_settings_missing", setting: null, matches: [] } as const;
  const stored = network ? null : text(selected.application_reference) ?? text(selected.default_application_reference);
  if (identity.applicationReference && stored && upper(stored) !== upper(identity.applicationReference)) return missing;
  const declared = identity.applicationReference ?? stored;
  const role = network && !declared ? operationalProfileRole(selected) : processActorRole(declared);
  if (!role || role !== operationalProfileRole(selected) || (!identity.actorRole && sender.matches.length !== 1)) return missing;
  if (!network && !identity.applicationReference && !validateRouteDeclaredApplicationReference({
    messageFamily, businessCode: messageCode, routeProfile: { applicationReference: declared },
  }).ok) return missing;
  const actor = await (network
    ? resolveCanonicalActorContext(environment, companyId, role, "UTILTS")
    : resolveCanonicalActorContext(environment, companyId, role)).catch((error: unknown) => {
    if (error instanceof Error && actorRefusals.has(error.message.split(":")[0])) return null;
    throw error;
  });
  if (!actor || selected.company_id !== companyId || actor.actor.id !== selected.id ||
      actor.actorRole !== role ||
      actor.legalActorEdielId !== (text(selected.ediel_id) ?? text(selected.actor_ediel_id))) {
    return missing;
  }
  return { ...sender, transportSender: actor.senderEdielId };
}

// The production registry writer prepares the channel, profile and mapping in
// one transaction. It neither opens a stopped profile nor changes its identity.
async function prepareGridOwnerUtilts(params: {
  companyId: string;
  gridOwner: GridOwnerMaterializationRow;
  route: PlatformActorRouteRow;
  source: Awaited<ReturnType<typeof requireElRegistryRouteSource>>;
  sender: SenderSettingRow;
  transportSender: string | null;
}): Promise<RouteMaterializationResult> {
  const { companyId, gridOwner, route, source, sender, transportSender } = params;
  const code = metadata(route.metadata).message_code;
  const messageCode = text(code);
  const scope = {
    companyId, gridOwnerId: gridOwner.id, platformActorRouteId: route.id,
    environment: "production", messageFamily: "UTILTS", messageCode,
  };
  const hold = (reasonCode: string, technicalMessage?: string): RouteMaterializationResult => ({
    ...scope, status: "blocked", reasonCode, technicalMessage,
    nextRequiredAction: "Kontrollera nätägarens EL-adress, aktuell avsändare och befintlig UTILTS-väg.",
    communicationRouteId: null, edielRouteProfileId: null, companyMarketPartyRouteId: null,
  });
  const receiver = source.legalEdielId;
  const legal = text(sender.ediel_id) ?? text(sender.actor_ediel_id);
  if (!legal || !transportSender || [legal, transportSender].includes(receiver) || ["91100", "91109"].includes(receiver) ||
    ![legal, transportSender, receiver].every(id => /^[0-9]{5}$/.test(id)) ||
    !/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(source.wire.address) ||
    source.market !== "EL" || source.routeId !== route.id || !source.roles.includes("grid_owner") ||
    source.wire.environment !== "production" || source.wire.family !== "UTILTS" ||
    source.wire.partyId !== receiver || source.wire.interchangePartyId !== receiver ||
    source.wire.address !== route.communication_address || lower(source.wire.transport) !== "smtp" ||
    source.wire.applicationReference !== route.application_reference || source.wire.subaddress !== null ||
    route.auto_send_allowed !== true || route.party_id !== receiver || route.interchange_party_id !== receiver ||
    route.registry_market !== "EL" || route.message_family !== "UTILTS" || lower(route.communication_type) !== "smtp" ||
    metadata(route.metadata).subaddress_status !== "not_required_confirmed" || !routeAllowsBlankSubaddress(route) ||
    (metadata(route.metadata).blank_subaddress_requires_review ?? false) !== false ||
    gridOwner.ediel_id !== receiver || gridOwner.platform_market_actor_id !== source.actorId ||
    (code != null && code !== "E73")) return hold("ediel_registry_materialization_scope_mismatch");

  try {
    const { data, error } = await tenantDb(companyId).unscoped().rpc("gridex_materialize_company_operational_routes", {
      p_company_id: companyId, p_environment: "production", p_message_family: "UTILTS",
      p_grid_owner_id: gridOwner.id, p_platform_actor_route_id: route.id, p_message_code: messageCode, p_dry_run: false,
    });
    if (error) throw error;
    const row = Array.isArray(data) && data.length === 1 ? data[0] : null;
    if (row?.result_status !== "materialized" || row.company_id !== companyId || row.grid_owner_id !== gridOwner.id ||
      row.grid_owner_ediel_id !== receiver || row.platform_actor_route_id !== route.id || row.environment !== "production" ||
      row.message_family !== "UTILTS" || row.message_code !== messageCode ||
      row.repaired_outbound_count !== 0 || row.repaired_customer_info_count !== 0) {
      return hold(text(row?.reason_code) ?? "route_settings_wrong");
    }
    const communicationRouteId = text(row.communication_route_id);
    const edielRouteProfileId = text(row.ediel_route_profile_id);
    const companyMarketPartyRouteId = text(row.company_market_party_route_id);
    if (!communicationRouteId || !edielRouteProfileId || !companyMarketPartyRouteId) return hold("route_materialization_postcheck_failed");
    // The view can have one row per company role. Never pick the first role.
    const { data: ready, error: checkError } = await tenantDb(companyId).unscoped()
      .from("gridex_company_route_readiness_v")
      .select("*")
      .eq("company_id", companyId).eq("grid_owner_id", gridOwner.id).eq("platform_actor_route_id", route.id)
      .eq("environment", "production").eq("message_family", "UTILTS").eq("sender_settings_id", sender.id)
      .maybeSingle();
    if (checkError) throw checkError;
    if (ready?.company_id !== companyId || ready.grid_owner_id !== gridOwner.id || ready.sender_settings_id !== sender.id ||
      ready.platform_market_actor_id !== source.actorId || ready.message_family !== "UTILTS" || ready.message_code !== messageCode ||
      !confirmsWrittenRoute(ready, route, communicationRouteId, edielRouteProfileId, companyMarketPartyRouteId)) {
      return hold("route_materialization_postcheck_failed");
    }
    return { ...scope, status: "materialized", reasonCode: null, nextRequiredAction: null,
      communicationRouteId, edielRouteProfileId, companyMarketPartyRouteId };
  } catch (error) {
    return hold(stepFailureReason(error, "route_materialization_failed", "route_materialization_failed", false), pgErrorMessage(error));
  }
}

type SwitchSource = { sourceSha256: string; senderSettingsId: string; actorId: string; mailbox: string };

// Manuell materialisering har redan fått en EL-källa från registerkontrollen.
// Bind alla tre nya rader till just den källan. Företagets avsändare,
// mottagarcertifikatet och godkännandet omprövas fortfarande för varje byte.
async function switchSourceForMaterialization(
  companyId: string, source: SourceQualifiedRegistryRoute, route: PlatformActorRouteRow, owner: GridOwnerMaterializationRow,
  sender: SenderSettingRow, family: string, code: string | null,
): Promise<SwitchSource | null> {
  if (route.environment !== "production" || family !== "PRODAT" || code !== "Z03") return null;
  const wire = source.wire;
  const declared = text(metadata(route.metadata).message_code);
  if (source.status !== "source_qualified" || source.market !== "EL" || wire.market !== "EL" || source.countryCode !== "SE" ||
      !source.roles.includes("grid_owner") || sender.company_id !== companyId ||
      (owner.company_id !== null && owner.company_id !== companyId) ||
      source.routeId !== route.id || source.actorId !== route.actor_id || source.legalEdielId !== owner.ediel_id ||
      wire.actorId !== route.actor_id || wire.partyId !== route.party_id || wire.interchangePartyId !== route.interchange_party_id ||
      wire.address !== route.communication_address || wire.transport !== route.communication_type ||
      wire.subaddress !== route.subaddress || wire.applicationReference !== route.application_reference ||
      (declared && declared !== code) || route.auto_send_allowed !== true || operationalProfileRole(sender) !== "supplier" ||
      sender.environment !== route.environment || !UUID_PATTERN.test(sender.company_id)) {
    throw new Error("ediel_registry_materialization_scope_mismatch");
  }
  const { data, error } = await supabaseService.from("ediel_mailboxes")
    .select("id,company_id,email_address,is_shared_platform_mailbox")
    .eq("environment", "production").eq("is_active", true)
    .or(`company_id.eq.${sender.company_id},and(company_id.is.null,is_shared_platform_mailbox.eq.true)`).limit(2);
  if (error) throw error;
  const box = data?.[0];
  const mailbox = text(box?.email_address)?.toLowerCase();
  if (data?.length !== 1 || !box || !mailbox || (sender.mailbox_id && box.id !== sender.mailbox_id) ||
      !(box.company_id === sender.company_id || (box.company_id === null && box.is_shared_platform_mailbox === true))) {
    throw new Error("ediel_original_mailbox_smtp_custody_required");
  }
  return { sourceSha256: source.sourceSha256, senderSettingsId: sender.id, actorId: route.actor_id, mailbox };
}

function existingSwitchRow(match: JsonRecord, evidence: SwitchSource, config: unknown, active: boolean): string {
  const saved = metadata(config);
  if (!active || saved.sourceSha256 !== evidence.sourceSha256 ||
      saved.sender_settings_id !== evidence.senderSettingsId || saved.platform_market_actor_id !== evidence.actorId) {
    throw new Error("ediel_registry_materialization_scope_mismatch");
  }
  return String(match.id);
}

async function upsertCommunicationRoute(params: {
  evidence: SwitchSource | null;
  actorUserId: string | null;
  companyId: string;
  route: PlatformActorRouteRow;
  gridOwner: GridOwnerMaterializationRow;
  messageFamily: string;
  messageCode: string | null;
}): Promise<string> {
  const routeScope = routeScopeForProcess({ messageFamily: params.messageFamily, messageCode: params.messageCode }) ?? "customer_masterdata";
  const routeName = `${params.gridOwner.name ?? "Nätägare"} ${params.messageFamily} ${params.route.environment}`;
  const authConfig = {
    ...(params.evidence ? { sender_settings_id: params.evidence.senderSettingsId, sourceSha256: params.evidence.sourceSha256 } : {}),
    platform_actor_route_id: params.route.id,
    platform_market_actor_id: params.route.actor_id,
    materialized_from: "platform_actor_routes",
    message_family: params.messageFamily,
    message_code: params.messageCode,
    environment: params.route.environment,
    receiver_subaddress_status:
      metadata(params.route.metadata).subaddress_status ?? null,
    blank_subaddress_requires_review:
      metadata(params.route.metadata).blank_subaddress_requires_review ?? null,
  };
  const existing = await supabaseService
    .from("communication_routes")
    .select("id,auth_config,is_active")
    .eq("company_id", params.companyId)
    .eq("grid_owner_id", params.gridOwner.id)
    .eq("route_scope", routeScope)
    .limit(20);
  if (existing.error) throw existing.error;
  const match = ((existing.data ?? []) as Array<JsonRecord>).find(
    (row) =>
      metadata(row.auth_config).platform_actor_route_id === params.route.id,
  );
  if (params.evidence && match?.id) return existingSwitchRow(match, params.evidence, match.auth_config, match.is_active === true);
  const payload = {
    company_id: params.companyId,
    route_name: routeName,
    is_active: true,
    route_scope: routeScope,
    // communication_routes_route_type_check allows only
    // partner_api | ediel_partner | file_export | email_manual.
    // EDIEL counterparty operational routes are 'ediel_partner'.
    route_type: "ediel_partner",
    route_group: "grid_owner",
    grid_owner_id: params.gridOwner.id,
    target_system: targetSystemForEnvironment(params.route.environment),
    endpoint: params.route.communication_address,
    target_email: params.route.communication_address,
    auth_config: authConfig,
    supported_payload_version: params.messageFamily,
    supported_message_families: [params.messageFamily],
    supported_message_codes: params.messageCode ? [params.messageCode] : [],
    environment_type: params.route.environment,
    market_party_role: "grid_owner",
    counterparty_ediel_id:
      text(params.route.party_id) ??
      text(params.route.interchange_party_id) ??
      text(params.gridOwner.ediel_id),
    notes: "Materialiserad från verifierad aktörsregister-route.",
    updated_by: params.actorUserId,
    updated_at: new Date().toISOString(),
  };
  const query = match?.id
    ? supabaseService
        .from("communication_routes")
        .update(payload)
        .eq("company_id", params.companyId)
        .eq("id", match.id)
    : supabaseService
        .from("communication_routes")
        .insert({ ...payload, created_by: params.actorUserId });
  const { data, error } = await query.select("id").single();
  if (error) throw Object.assign(error as object, { gridexIsUpdate: Boolean(match?.id) });
  return String((data as { id: string }).id);
}

async function upsertRouteProfile(params: {
  evidence: SwitchSource | null;
  actorUserId: string | null;
  route: PlatformActorRouteRow;
  communicationRouteId: string;
  gridOwner: GridOwnerMaterializationRow;
  senderSettings: ActorSettingRow;
  messageFamily: string;
  messageCode: string | null;
}): Promise<string> {
  const senderEdielId =
    text(params.senderSettings.ediel_id) ??
    text(params.senderSettings.actor_ediel_id);
  const senderSubaddress =
    params.messageFamily === "AI_LIST"
      ? (text(params.senderSettings.sender_subaddress) ?? text(params.senderSettings.sender_sub_address))
      : params.messageFamily === "PRODAT"
      ? (text(params.senderSettings.sender_subaddress_prodat) ??
        text(params.senderSettings.sender_subaddress) ??
        text(params.senderSettings.sender_sub_address))
      : (text(params.senderSettings.sender_subaddress_utilts) ??
        text(params.senderSettings.sender_subaddress) ??
        text(params.senderSettings.sender_sub_address));
  const receiverEdielId = text(params.route.interchange_party_id);
  if (!receiverEdielId) throw new Error("ediel_registry_technical_receiver_required");
  const isAiList = params.messageFamily === "AI_LIST";
  const configuredApplicationReference = isAiList ? text(params.route.application_reference) :
    text(params.route.application_reference) ??
    text(params.senderSettings.application_reference) ??
    text(params.senderSettings.default_application_reference);
  const aiApplication = isAiList ? validateApplicationReferencePolicy({ messageFamily: "AI_LIST", applicationReference: configuredApplicationReference }) : null;
  if (aiApplication && !aiApplication.ok) throw new Error("ediel_registry_ai_list_application_forbidden");
  const applicationReferenceCheck = isAiList ? null : validateRouteDeclaredApplicationReference({
    messageFamily: params.messageFamily,
    businessCode: params.messageCode,
    routeProfile: configuredApplicationReference
      ? { applicationReference: configuredApplicationReference }
      : null,
  });
  if (applicationReferenceCheck && !applicationReferenceCheck.ok) {
    throw new Error(
      `ediel_application_reference_route_mismatch:${applicationReferenceCheck.routeDeclaredApplicationReference ?? 'missing'}:${applicationReferenceCheck.policyApplicationReference}`,
    );
  }
  const applicationReference = applicationReferenceCheck?.policyApplicationReference ?? null;
  const ackMode = projectCanonicalAckMode({
    messageFamily: params.messageFamily,
    messageCode: params.messageCode,
  });
  if (params.messageFamily === "UTILTS" && params.route.environment === "production") {
    throw new Error("ediel_grid_owner_transaction_required");
  }
  const routeMetadata = metadata(params.route.metadata);
  const ownSubaddress = senderSubaddress;
  const metadataPayload = {
    ...(params.evidence ? { sourceSha256: params.evidence.sourceSha256 } : {}),
    platform_actor_route_id: params.route.id,
    platform_market_actor_id: params.route.actor_id,
    sender_settings_id: params.senderSettings.id,
    receiver_subaddress_status:
      routeMetadata.subaddress_status ??
      (routeAllowsBlankSubaddress(params.route)
        ? "not_required_confirmed"
        : null),
    blank_subaddress_requires_review:
      routeMetadata.blank_subaddress_requires_review ??
      !routeAllowsBlankSubaddress(params.route),
    production_send_lock_status: senderSettingProductionLockStatus(
      params.senderSettings,
      params.route.environment,
    ),
  };
  const existing = await supabaseService
    .from("ediel_route_profiles")
    .select("id,metadata,transport_security_mode,is_enabled,is_active")
    .eq("company_id", params.senderSettings.company_id)
    .eq("communication_route_id", params.communicationRouteId)
    .eq("environment", params.route.environment)
    .limit(10);
  if (existing.error) throw existing.error;
  const match = ((existing.data ?? []) as Array<JsonRecord>).find(
    (row) => metadata(row.metadata).platform_actor_route_id === params.route.id,
  );
  const quarantineReason = text(metadata(match?.metadata).quarantineReason);
  if (params.evidence && match?.id) {
    return existingSwitchRow(match, params.evidence, match.metadata, match.is_enabled === true && match.is_active === true && !quarantineReason);
  }
  const payload = {
    company_id: params.senderSettings.company_id,
    actor_setting_id: params.senderSettings.id,
    communication_route_id: params.communicationRouteId,
    environment: params.route.environment,
    route_name: `${params.gridOwner.name ?? "Nätägare"} ${params.messageFamily}`,
    route_type: "email",
    payload_format: isAiList ? "raw" : "edifact",
    message_standard: isAiList ? "ai_list" : "edifact",
    ack_mode: ackMode,
    default_test_flag: params.route.environment === "production" ? 0 : 1,
    default_timezone: 1,
    sender_ediel_id: senderEdielId,
    own_ediel_id: senderEdielId,
    sender_sub_address: ownSubaddress,
    sender_subaddress: ownSubaddress,
    own_subaddress: ownSubaddress,
    receiver_ediel_id: receiverEdielId,
    counterparty_ediel_id: receiverEdielId,
    receiver_sub_address: text(params.route.subaddress),
    receiver_subaddress: text(params.route.subaddress),
    counterparty_subaddress: text(params.route.subaddress),
    receiver_name: params.gridOwner.name,
    application_reference: applicationReference,
    message_family: params.messageFamily,
    message_code: params.messageCode,
    default_message_version: isAiList ? canonicalAiListProfile().technicalVersion : params.messageFamily === "PRODAT" ? prodatRulePackEdition().guideVersion.replace(".", "") : null,
    mailbox: params.evidence?.mailbox ?? null,
    ...(params.evidence ? {
      // Bind adressen här. En ny mailbox_id skulle vara en ändring av
      // bolagets egen konfiguration och kräva ett separat godkännande.
      environment_type: "production", is_test_route: false, is_production_route: true,
      receiver_email: params.route.communication_address, smtp_to: params.route.communication_address,
      receiver_source: "fixed_counterparty", transport_security_mode: "required_encrypted", certificate_required: true,
      allow_unencrypted_production: false,
    } : {}),
    encryption_mode: params.messageFamily === "PRODAT" ? "smime" : "none",
    transport_type: "smtp",
    ack_policy: ackMode,
    is_active: true,
    is_enabled: quarantineReason ? match?.is_enabled === true : true,
    metadata: { ...metadataPayload, ...(quarantineReason ? { quarantineReason } : {}) },
    updated_at: new Date().toISOString(),
    updated_by: params.actorUserId,
  };
  const query = match?.id
    ? supabaseService
        .from("ediel_route_profiles")
        .update(payload)
        .eq("company_id", params.senderSettings.company_id)
        .eq("id", match.id)
    : supabaseService
        .from("ediel_route_profiles")
        .insert({ ...payload, created_by: params.actorUserId });
  const { data, error } = await query.select("id").single();
  if (error) throw Object.assign(error as object, { gridexIsUpdate: Boolean(match?.id) });
  return String((data as { id: string }).id);
}


async function applySafeRouteProfileReadiness(params: {
  routeProfileId: string;
  actorUserId?: string | null;
}) {
  try {
    await evaluateRouteProfileProductionReadiness({
      routeProfileId: params.routeProfileId,
      actorUserId: params.actorUserId ?? null,
      applyFixes: true,
      approveProduction: false,
    });
  } catch (error) {
    console.warn("[routeMaterializer] Route profile production readiness sync skipped", {
      routeProfileId: params.routeProfileId,
      error: pgErrorMessage(error),
    });
  }
}

async function upsertCompanyMarketPartyRoute(params: {
  evidence: SwitchSource | null;
  companyId: string;
  marketPartyId: string;
  messageFamily: string;
  messageCode: string | null;
  environment: string;
  routeProfileId: string;
  actorUserId: string | null;
  platformActorRouteId: string;
  communicationRouteId: string;
  senderSettings: ActorSettingRow;
  route: PlatformActorRouteRow;
}): Promise<string> {
  const payload = {
    company_id: params.companyId,
    market_party_id: params.marketPartyId,
    message_family: params.messageFamily,
    message_code: params.messageCode,
    environment: params.environment,
    platform_actor_route_id: params.platformActorRouteId,
    communication_route_id: params.communicationRouteId,
    route_profile_id: params.routeProfileId,
    active: true,
    metadata: {
      ...(params.evidence ? { platform_market_actor_id: params.evidence.actorId, sourceSha256: params.evidence.sourceSha256 } : {}),
      platform_actor_route_id: params.platformActorRouteId,
      materialized_from: "platform_actor_routes",
      environment: params.environment,
      message_code: params.messageCode,
      communication_route_id: params.communicationRouteId,
      ediel_route_profile_id: params.routeProfileId,
      sender_settings_id: params.senderSettings.id,
      receiver_ediel_id:
        text(params.route.party_id) ??
        text(params.route.interchange_party_id),
      receiver_subaddress: text(params.route.subaddress),
      target_email: text(params.route.communication_address),
      production_send_lock_enabled: params.senderSettings.production_send_lock_enabled ?? false,
      first_production_send_approved: params.senderSettings.first_production_send_approved ?? false,
    },
    created_by: params.actorUserId,
    updated_at: new Date().toISOString(),
  };
  const mapped = supabaseService
    .from("company_market_party_routes")
    .select("id,metadata,active")
    .eq("company_id", params.companyId)
    .eq("market_party_id", params.marketPartyId)
    .eq("message_family", params.messageFamily);
  const existing = await (params.evidence ? mapped : mapped.eq("active", true)).limit(25);
  if (existing.error) throw existing.error;
  const match = ((existing.data ?? []) as Array<JsonRecord>).find((row) => {
    const rowMeta = metadata(row.metadata);
    return rowMeta.platform_actor_route_id === params.platformActorRouteId &&
      rowMeta.environment === params.environment &&
      (rowMeta.message_code ?? null) === (params.messageCode ?? null);
  });
  if (params.evidence && match?.id) return existingSwitchRow(match, params.evidence, match.metadata, match.active === true);
  const query = match?.id
    ? supabaseService
        .from("company_market_party_routes")
        .update(payload)
        .eq("company_id", params.companyId)
        .eq("id", match.id)
    : supabaseService.from("company_market_party_routes").insert(payload);
  const { data, error } = await query.select("id").single();
  if (error) throw Object.assign(error as object, { gridexIsUpdate: Boolean(match?.id) });
  return String((data as { id: string }).id);
}


async function getGridOwnerForCompanyMaterialization(gridOwnerId: string, environment: string): Promise<GridOwnerMaterializationRow | null> {
  const { data, error } = await supabaseService
    .from("grid_owners")
    .select("id,company_id,name,ediel_id,platform_market_actor_id,environment,is_active")
    .eq("environment", environment)
    .eq("id", gridOwnerId)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throw error;
  return data?.id === gridOwnerId && data.environment === environment && data.is_active === true ? data : null;
}

export async function materializeCompanyGridOwnerRoute(params: {
  companyId: string;
  gridOwnerId: string;
  platformActorRouteId: string;
  messageFamily?: string | null;
  messageCode?: string | null;
  environment?: "test" | "production" | string | null;
  actorUserId?: string | null;
}): Promise<RouteMaterializationResult> {
  const route = await getPlatformActorRoute(params.platformActorRouteId);
  const messageFamily = materializedFamily(params.messageFamily ?? route?.message_family ?? "PRODAT");
  const messageCode = text(params.messageCode) ?? (route ? text(metadata(route.metadata).message_code) : null) ?? defaultMessageCode(messageFamily);
  const environment = (params.environment === "test" || params.environment === "production")
    ? params.environment
    : route?.environment;

  if (!route) {
    return {
      platformActorRouteId: params.platformActorRouteId,
      companyId: params.companyId,
      gridOwnerId: params.gridOwnerId,
      status: "blocked",
      reasonCode: "platform_route_missing",
      nextRequiredAction: "Verifierad global route saknas för nätägaren.",
      communicationRouteId: null,
      edielRouteProfileId: null,
      companyMarketPartyRouteId: null,
    };
  }

  // An unverified registry route is held before its current source is required.
  if (route.status !== "active" || route.is_verified !== true || route.auto_send_allowed === false) {
    return {
      platformActorRouteId: route.id,
      companyId: params.companyId,
      gridOwnerId: params.gridOwnerId,
      status: "blocked",
      reasonCode: "platform_route_not_verified",
      nextRequiredAction: "Verifiera aktörsregistrets route innan operativ materialisering.",
      communicationRouteId: null,
      edielRouteProfileId: null,
      companyMarketPartyRouteId: null,
    };
  }

  const source = await requireElRegistryRouteSource(route.id);
  if (source.actorId !== route.actor_id || source.wire.family !== (messageFamily === "AI_LIST" ? "AI" : messageFamily) || source.wire.environment !== route.environment
    || messageFamily === "AI_LIST" && source.wire.applicationReference !== null) throw new Error("ediel_registry_materialization_scope_mismatch");
  if (messageFamily === "AI_LIST" && messageCode !== canonicalAiListProfile().supplierOutboundType) throw new Error("ediel_registry_ai_list_message_code_required");

  const gridOwner = await getGridOwnerForCompanyMaterialization(params.gridOwnerId, route.environment);
  if (!gridOwner) {
    return {
      platformActorRouteId: route.id,
      companyId: params.companyId,
      gridOwnerId: params.gridOwnerId,
      status: "blocked",
      reasonCode: "grid_owner_missing",
      nextRequiredAction: "Nätägaren saknas i masterdata.",
      communicationRouteId: null,
      edielRouteProfileId: null,
      companyMarketPartyRouteId: null,
    };
  }

  if (gridOwner.platform_market_actor_id !== route.actor_id || (gridOwner.company_id !== null && gridOwner.company_id !== params.companyId)) {
    return {
      platformActorRouteId: route.id,
      companyId: params.companyId,
      gridOwnerId: gridOwner.id,
      status: "blocked",
      reasonCode: "grid_owner_actor_mismatch",
      nextRequiredAction: "Koppla nätägaren till samma verifierade marknadsaktör som routen innan materialisering.",
      communicationRouteId: null,
      edielRouteProfileId: null,
      companyMarketPartyRouteId: null,
    };
  }

  if (environment && route.environment !== environment) {
    return {
      platformActorRouteId: route.id,
      companyId: params.companyId,
      gridOwnerId: gridOwner.id,
      status: "blocked",
      reasonCode: "platform_route_environment_mismatch",
      nextRequiredAction: "Välj en global route i samma miljö som kundflödet.",
      communicationRouteId: null,
      edielRouteProfileId: null,
      companyMarketPartyRouteId: null,
    };
  }

  const identity = routeIdentity(route, messageFamily, messageCode, source.wire.applicationReference);
  const sender = await materializationSender(params.companyId, route.environment, messageFamily, messageCode, identity);

  if (sender.status !== "resolved") {
    const blocker = makeCustomerOperationBlocker(sender.blockerCode, {
      blocker_reason:
        sender.status === "ambiguous"
          ? "Flera aktiva avsändarinställningar matchar route-materialisering."
          : sender.status === "environment_mismatch"
            ? "Avsändarinställningar finns, men inte för route-materialiseringens miljö."
            : "Avsändarinställning saknas för route-materialisering.",
    });
    return {
      platformActorRouteId: route.id,
      companyId: params.companyId,
      gridOwnerId: gridOwner.id,
      status: "blocked",
      reasonCode: String(blocker.blocker_code ?? blocker.reason_code ?? sender.blockerCode),
      nextRequiredAction: blocker.next_required_action,
      communicationRouteId: null,
      edielRouteProfileId: null,
      companyMarketPartyRouteId: null,
    };
  }

  if (messageFamily === "UTILTS" && route.environment === "production") {
    return prepareGridOwnerUtilts({ companyId: params.companyId, gridOwner, route, source, sender: sender.setting,
      transportSender: "transportSender" in sender ? text(sender.transportSender) : null });
  }

  const failure = (reasonCode: string, nextRequiredAction: string, error: unknown): RouteMaterializationResult => ({
    platformActorRouteId: route.id,
    companyId: params.companyId,
    gridOwnerId: gridOwner.id,
    status: "blocked",
    reasonCode,
    nextRequiredAction,
    communicationRouteId: null,
    edielRouteProfileId: null,
    companyMarketPartyRouteId: null,
    technicalMessage: pgErrorMessage(error),
    messageFamily,
    messageCode,
    environment: route.environment,
  });

  let communicationRouteId: string;
  let evidence: SwitchSource | null;
  try {
    evidence = await switchSourceForMaterialization(params.companyId, source, route, gridOwner, sender.setting, messageFamily, messageCode);
    communicationRouteId = await upsertCommunicationRoute({
      evidence,
      actorUserId: params.actorUserId ?? null,
      companyId: params.companyId,
      route,
      gridOwner,
      messageFamily,
      messageCode,
    });
  } catch (error) {
    return failure(
      stepFailureReason(error, "communication_route_insert_failed", "communication_route_update_failed", Boolean((error as { gridexIsUpdate?: boolean }).gridexIsUpdate)),
      "Communication route kunde inte sparas. Kontrollera schema och dubbletter.",
      error,
    );
  }

  let edielRouteProfileId: string;
  try {
    edielRouteProfileId = await upsertRouteProfile({
      evidence,
      actorUserId: params.actorUserId ?? null,
      route,
      communicationRouteId,
      gridOwner,
      senderSettings: sender.setting,
      messageFamily,
      messageCode,
    });
  } catch (error) {
    return failure(
      stepFailureReason(error, "ediel_route_profile_insert_failed", "ediel_route_profile_update_failed", Boolean((error as { gridexIsUpdate?: boolean }).gridexIsUpdate)),
      "Ediel route profile kunde inte sparas. Kontrollera schema och dubbletter.",
      error,
    );
  }

  await applySafeRouteProfileReadiness({
    routeProfileId: edielRouteProfileId,
    actorUserId: params.actorUserId ?? null,
  });

  let companyMarketPartyRouteId: string;
  try {
    companyMarketPartyRouteId = await upsertCompanyMarketPartyRoute({
      evidence,
      companyId: params.companyId,
      marketPartyId: route.actor_id,
      messageFamily,
      messageCode,
      environment: route.environment,
      routeProfileId: edielRouteProfileId,
      actorUserId: params.actorUserId ?? null,
      platformActorRouteId: route.id,
      communicationRouteId,
      senderSettings: sender.setting,
      route,
    });
  } catch (error) {
    return failure(
      stepFailureReason(error, "company_market_party_route_insert_failed", "company_market_party_route_update_failed", Boolean((error as { gridexIsUpdate?: boolean }).gridexIsUpdate)),
      "Company market party route kunde inte sparas. Kontrollera schema och dubbletter.",
      error,
    );
  }

  // Postcheck: reload the readiness view and confirm the operational route is
  // actually ready for the exact tenant/environment/message scope before we
  // report success. This prevents false "materialized" results.
  let postcheckMessage: string | null = null;
  try {
    const readiness = await getCompanyGridOwnerRouteReadiness({
      materializationCheck: true,
      companyId: params.companyId,
      gridOwnerId: gridOwner.id,
      messageFamily,
      messageCode,
      environment: route.environment,
    });
    const ok = confirmsWrittenRoute(readiness, route, communicationRouteId, edielRouteProfileId, companyMarketPartyRouteId);
    if (!ok) {
      return {
        platformActorRouteId: route.id,
        companyId: params.companyId,
        gridOwnerId: gridOwner.id,
        status: "blocked",
        reasonCode: "route_materialization_postcheck_failed",
        nextRequiredAction:
          "Operativa rader skrevs men readiness-vyn bekräftar inte operativ route. Kontrollera route-profil och constraints.",
        communicationRouteId,
        edielRouteProfileId,
        companyMarketPartyRouteId,
        technicalMessage: readiness ? "readiness_view_operational_route_not_ready" : "readiness_view_row_missing",
        messageFamily,
        messageCode,
        environment: route.environment,
      };
    }
  } catch (error) {
    // A postcheck read failure must not look like a successful materialization.
    postcheckMessage = pgErrorMessage(error);
    return {
      platformActorRouteId: route.id,
      companyId: params.companyId,
      gridOwnerId: gridOwner.id,
      status: "blocked",
      reasonCode: "route_materialization_postcheck_failed",
      nextRequiredAction: "Kunde inte läsa readiness-vyn efter materialisering. Försök igen.",
      communicationRouteId,
      edielRouteProfileId,
      companyMarketPartyRouteId,
      technicalMessage: postcheckMessage,
      messageFamily,
      messageCode,
      environment: route.environment,
    };
  }

  return {
    platformActorRouteId: route.id,
    companyId: params.companyId,
    gridOwnerId: gridOwner.id,
    status: "materialized",
    reasonCode: null,
    nextRequiredAction: null,
    communicationRouteId,
    edielRouteProfileId,
    companyMarketPartyRouteId,
    technicalMessage: null,
    messageFamily,
    messageCode,
    environment: route.environment,
  };
}

function confirmsWrittenRoute(
  readiness: Awaited<ReturnType<typeof getCompanyGridOwnerRouteReadiness>>,
  route: PlatformActorRouteRow,
  communicationRouteId: string,
  edielRouteProfileId: string,
  companyMarketPartyRouteId: string,
) {
  return Boolean(
      readiness &&
        readiness.operational_route_ready === true &&
        readiness.communication_route_id === communicationRouteId &&
        readiness.ediel_route_profile_id === edielRouteProfileId &&
        readiness.company_market_party_route_id === companyMarketPartyRouteId &&
        readiness.platform_actor_route_id === route.id &&
        readiness.environment === route.environment,
    );
}

export async function materializePlatformActorRoute(params: {
  platformActorRouteId: string;
  actorUserId?: string | null;
}): Promise<RouteMaterializationResult[]> {
  const route = await getPlatformActorRoute(params.platformActorRouteId);
  if (!route) return [];
  const source = await requireElRegistryRouteSource(route.id);
  const messageFamily = materializedFamily(route.message_family);
  const messageCode =
    text(metadata(route.metadata).message_code) ??
    defaultMessageCode(messageFamily);
  if (source.actorId !== route.actor_id || source.wire.family !== (messageFamily === "AI_LIST" ? "AI" : messageFamily) || source.wire.environment !== route.environment
    || messageFamily === "AI_LIST" && source.wire.applicationReference !== null) throw new Error("ediel_registry_materialization_scope_mismatch");
  if (messageFamily === "AI_LIST" && messageCode !== canonicalAiListProfile().supplierOutboundType) throw new Error("ediel_registry_ai_list_message_code_required");
  if (
    route.status !== "active" ||
    route.is_verified !== true ||
    route.auto_send_allowed === false
  ) {
    return [
      {
        platformActorRouteId: params.platformActorRouteId,
        companyId: null,
        gridOwnerId: null,
        status: "skipped",
        reasonCode: "platform_route_not_verified",
        nextRequiredAction:
          "Verifiera aktörsregistrets route innan operativ materialisering.",
        communicationRouteId: null,
        edielRouteProfileId: null,
        companyMarketPartyRouteId: null,
      },
    ];
  }

  const identity = routeIdentity(route, messageFamily, messageCode, source.wire.applicationReference);
  const gridOwners = await getMappedGridOwners(route.actor_id, route.environment);
  const results: RouteMaterializationResult[] = [];
  for (const gridOwner of gridOwners) {
    const companies = await candidateCompanyIds({
      gridOwnerCompanyId: gridOwner.company_id,
      actorRole: identity.actorRole,
      environment: route.environment,
      messageFamily,
    });
    if (companies.length === 0) {
      results.push({
        platformActorRouteId: route.id,
        companyId: null,
        gridOwnerId: gridOwner.id,
        status: "blocked",
        reasonCode: "sender_settings_missing",
        nextRequiredAction:
          "Lägg in aktiv Ediel-aktör för bolaget och miljön innan route materialiseras.",
        communicationRouteId: null,
        edielRouteProfileId: null,
        companyMarketPartyRouteId: null,
      });
      continue;
    }

    for (const companyId of companies) {
      // Only one mapped owner may drive a company's writer for this actor.
      const own = gridOwners.filter(row => row.company_id === companyId);
      const preferred = own.length ? own : gridOwners.filter(row => row.company_id === null);
      if (!preferred.includes(gridOwner)) continue;
      if (preferred.length !== 1) {
        results.push({
          platformActorRouteId: route.id, companyId, gridOwnerId: gridOwner.id, status: "blocked",
          reasonCode: "grid_owner_ambiguous", nextRequiredAction: "Kontrollera nätägarens aktörskoppling för bolaget.",
          communicationRouteId: null, edielRouteProfileId: null, companyMarketPartyRouteId: null,
        });
        continue;
      }
      const sender = await materializationSender(companyId, route.environment, messageFamily, messageCode, identity);
      if (sender.status !== "resolved") {
        const blocker = makeCustomerOperationBlocker(sender.blockerCode, {
          blocker_reason:
            sender.status === "ambiguous"
              ? "Flera aktiva avsändarinställningar matchar route-materialisering."
              : sender.status === "environment_mismatch"
                ? "Avsändarinställningar finns, men inte för route-materialiseringens miljö."
                : "Avsändarinställning saknas för route-materialisering.",
        });
        results.push({
          platformActorRouteId: route.id,
          companyId,
          gridOwnerId: gridOwner.id,
          status: "blocked",
          reasonCode: String(blocker.reason_code),
          nextRequiredAction: blocker.next_required_action,
          communicationRouteId: null,
          edielRouteProfileId: null,
          companyMarketPartyRouteId: null,
        });
        continue;
      }
      if (messageFamily === "UTILTS" && route.environment === "production") {
        results.push(await prepareGridOwnerUtilts({ companyId, gridOwner, route, source, sender: sender.setting,
          transportSender: "transportSender" in sender ? text(sender.transportSender) : null }));
        continue;
      }
      const evidence = await switchSourceForMaterialization(companyId, source, route, gridOwner, sender.setting, messageFamily, messageCode);
      const communicationRouteId = await upsertCommunicationRoute({
        evidence,
        actorUserId: params.actorUserId ?? null,
        companyId,
        route,
        gridOwner,
        messageFamily,
        messageCode,
      });
      const edielRouteProfileId = await upsertRouteProfile({
        evidence,
        actorUserId: params.actorUserId ?? null,
        route,
        communicationRouteId,
        gridOwner,
        senderSettings: sender.setting,
        messageFamily,
        messageCode,
      });
      await applySafeRouteProfileReadiness({
        routeProfileId: edielRouteProfileId,
        actorUserId: params.actorUserId ?? null,
      });

      const companyMarketPartyRouteId = await upsertCompanyMarketPartyRoute({
        evidence,
        companyId,
        marketPartyId: route.actor_id,
        messageFamily,
        messageCode,
        environment: route.environment,
        routeProfileId: edielRouteProfileId,
        actorUserId: params.actorUserId ?? null,
        platformActorRouteId: route.id,
        communicationRouteId,
        senderSettings: sender.setting,
        route,
      });
      const readiness = await getCompanyGridOwnerRouteReadiness({
        materializationCheck: true,
        companyId, gridOwnerId: gridOwner.id, messageFamily, messageCode, environment: route.environment,
      });
      const ready = confirmsWrittenRoute(readiness, route, communicationRouteId, edielRouteProfileId, companyMarketPartyRouteId);
      results.push({
        platformActorRouteId: route.id,
        companyId,
        gridOwnerId: gridOwner.id,
        status: ready ? "materialized" : "blocked",
        reasonCode: ready ? null : "route_materialization_postcheck_failed",
        nextRequiredAction: ready ? null : "Kontrollera att den sparade rutten är klar för rätt bolag och miljö.",
        communicationRouteId,
        edielRouteProfileId,
        companyMarketPartyRouteId,
      });
    }
  }
  return results;
}
