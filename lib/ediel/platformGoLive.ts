import { readAllRows, type ReadPage } from "@/lib/db/completeRead";
import { mapWithConcurrency } from "@/lib/performance/mapWithConcurrency";
import { pairedProductionProfile } from "@/lib/ediel/core/marketRole";
import { activeProductionProfile, selectProductionMailboxes, productionTransportMode } from "./productionMailboxScope";
import { tenantSelect } from "@/lib/supabase/tenantQuery"
import { supabaseService } from "@/lib/supabase/service";
import { evaluateCustomerApplicationAutomationReadiness } from "@/lib/website/customerApplicationAutomationReadiness";
import {
  REQUIRED_LEGAL_TEXT_TYPES,
  type LegalTextType,
  type TenantWebsiteReadiness,
} from "@/lib/opsMaster/readiness";

export type GoLiveSetupStatus = "ready" | "manual_review_required" | "blocked";

export type GoLiveSetupSummary = {
  companyId: string;
  companyName: string | null;
  orgNumber: string | null;
  status: GoLiveSetupStatus;
  score: number;
  edielId: string | null;
  brpEdielId: string | null;
  senderSubAddress: string | null;
  receiverSubAddressPolicy:
    | "not_required_by_default"
    | "route_specific"
    | "missing_when_required";
  sharedMailboxMode:
    | "shared_platform_mailbox"
    | "company_specific_mailbox"
    | "missing";
  routeResolutionMode: "automatic" | "manual_review_required";
  hasActorSetting: boolean;
  hasBrp: boolean;
  hasProdatRoute: boolean;
  hasUtiltsRoute: boolean;
  hasSharedMailbox: boolean;
  hasSenderIdentity: boolean;
  hasPublishedContracts: boolean;
  legal: Record<LegalTextType, boolean>;
  blockers: string[];
  warnings: string[];
  nextActions: string[];
  routeSimulation: GoLiveRouteSimulation;
  /** Reads that failed; their blockers say "could not read", never "missing". */
  readErrors?: string[];
};

export type GoLiveRouteSimulation = {
  messageFamily: "PRODAT" | "UTILTS" | "CONTRL" | "APERAK" | "UTILTS_ERR";
  processType: string;
  senderEdielId: string | null;
  senderSubAddress: string | null;
  receiverSource: string;
  receiverEdielId: string | null;
  receiverSubAddress: string | null;
  applicationReference: string | null;
  encryptionRequired: boolean;
  transportMode:
    | "shared_platform_mailbox"
    | "company_specific_mailbox"
    | "missing";
  blockers: string[];
  warnings: string[];
};

type DbRow = Record<string, unknown>;

function isSchemaCompatibilityError(error: unknown): boolean {
  const record =
    error && typeof error === "object"
      ? (error as Record<string, unknown>)
      : {};
  const code = String(record.code ?? "");
  const message = String(record.message ?? record.details ?? "");
  return (
    ["42P01", "42703", "PGRST200", "PGRST201", "PGRST204", "PGRST205"].includes(
      code,
    ) ||
    /schema cache|does not exist|column .* does not exist|relationship/i.test(
      message,
    )
  );
}

function str(row: DbRow | null | undefined, ...keys: string[]): string | null {
  if (!row) return null;
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim().length > 0)
      return value.trim();
  }
  return null;
}

function boolish(value: unknown): boolean {
  return value === true || value === "true" || value === 1 || value === "1";
}

function jsonObj(value: unknown): DbRow {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as DbRow)
    : {};
}

function jsonStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is string =>
          typeof item === "string" && item.trim().length > 0,
      )
    : [];
}

function normalizeUpper(value: string | null): string | null {
  return value ? value.trim().toUpperCase() : null;
}

function first<T>(rows: T[]): T | null {
  return rows.length > 0 ? (rows[0] ?? null) : null;
}

function unique(values: Array<string | null | undefined>): string[] {
  return Array.from(
    new Set(
      values.filter((value): value is string =>
        Boolean(value && value.trim().length > 0),
      ),
    ),
  );
}

/**
 * Steg 4: a read failure is never shown as "missing configuration". Every
 * failed read (other than a known schema-compatibility gap) is collected in
 * the caller's sink and surfaced as a blocker, so the page shows "could not
 * read" instead of a misleading empty state.
 */
export type GoLiveReadErrorSink = string[];

export function goLiveReadErrorBlocker(label: string): string {
  return `Kunde inte läsa ${label}; beredskapen är okänd tills läsningen lyckas.`;
}

/** Alla rader, även fler än databasen lämnar i ett svar. */
async function everyRow(readPage: (from: number, to: number) => ReadPage, key: string): Promise<{ data: DbRow[] | null; error: unknown }> {
  try {
    return { data: await readAllRows<DbRow>(readPage, { key: (row) => row[key] }), error: null };
  } catch (error) {
    return { data: null, error };
  }
}

async function safeRows<T extends DbRow>(
  label: string,
  loader: () => Promise<{ data: unknown[] | null; error: unknown }>,
  sink?: GoLiveReadErrorSink,
): Promise<T[]> {
  const { data, error } = await loader();
  if (error) {
    if (isSchemaCompatibilityError(error)) return [];
    console.warn(`[go-live-readiness] ${label} kunde inte läsas`, error);
    sink?.push(label);
    return [];
  }
  return (Array.isArray(data) ? data : []) as T[];
}

async function safeMaybeSingle<T extends DbRow>(
  label: string,
  loader: () => Promise<{ data: unknown | null; error: unknown }>,
): Promise<T | null> {
  const { data, error } = await loader();
  if (error) {
    if (isSchemaCompatibilityError(error)) return null;
    console.warn(`[go-live-readiness] ${label} kunde inte läsas`, error);
    return null;
  }
  return (data ?? null) as T | null;
}

async function listCompanies(companyId?: string | null, sink?: GoLiveReadErrorSink): Promise<DbRow[]> {
  const detailed = await safeRows<DbRow>("companies", () => everyRow((from, to) => {
    let query = supabaseService
      .from("companies")
      .select(
        "id,name,org_number,organization_number,ediel_id,production_ediel_id,production_sender_sub_address,production_mailbox,production_application_reference,ediel_production_enabled,production_readiness_status,ediel_route_resolution_mode,ediel_shared_transport_mode",
      )
      .order("name", { ascending: true })
      .order("id")
      .range(from, to);
    if (companyId) query = query.eq("id", companyId);
    return query;
  }, "id"), sink);

  if (detailed.length > 0) return detailed;

  return safeRows<DbRow>("companies fallback", async () => {
    let query = supabaseService
      .from("companies")
      .select("id,name")
      .eq("status", "active")
      .eq("lifecycle_status", "active")
      .eq("is_active", true)
      .is("archived_at", null)
      .order("name", { ascending: true });
    if (companyId) query = query.eq("id", companyId);
    return query;
  }, sink);
}

async function getTenantWebsiteReadinessSafe(
  companyId: string,
): Promise<TenantWebsiteReadiness | null> {
  return safeMaybeSingle<TenantWebsiteReadiness & DbRow>(
    "tenant_website_readiness_v",
    async () =>
      supabaseService
        .from("tenant_website_readiness_v")
        .select("*")
        .eq("company_id", companyId)
        .maybeSingle(),
  );
}

function routeMatchesFamily(route: DbRow, family: string): boolean {
  const routeFamily = normalizeUpper(str(route, "message_family"));
  const applicationReference = normalizeUpper(
    str(route, "application_reference"),
  );
  const routeScope = normalizeUpper(str(route, "route_scope"));
  const metadataFamily = normalizeUpper(str(route, "metadata_message_family"));
  if (routeFamily === family || metadataFamily === family) return true;
  if (family === "PRODAT" && applicationReference === "PRODAT") return true;
  if (family === "UTILTS" && applicationReference === "UTILTS") return true;
  if (family === "PRODAT" && routeScope?.includes("SUPPLIER_SWITCH"))
    return true;
  return false;
}

function buildLegalMap(
  legalRows: DbRow[],
  websiteReadiness: TenantWebsiteReadiness | null,
): Record<LegalTextType, boolean> {
  const published = new Set(
    legalRows
      .filter((row) => str(row, "status") === "published")
      .map((row) => str(row, "type"))
      .filter((value): value is string => Boolean(value)),
  );

  return {
    terms: published.has("terms") || Boolean(websiteReadiness?.has_terms),
    privacy_policy:
      published.has("privacy_policy") ||
      Boolean(websiteReadiness?.has_privacy_policy),
    withdrawal:
      published.has("withdrawal") || Boolean(websiteReadiness?.has_withdrawal),
    power_of_attorney:
      published.has("power_of_attorney") ||
      Boolean(websiteReadiness?.has_power_of_attorney_text),
    price_terms:
      published.has("price_terms") ||
      Boolean(websiteReadiness?.has_price_terms),
  };
}

function buildRouteSimulation(input: {
  companyId: string;
  company: DbRow;
  actor: DbRow | null;
  brp: DbRow | null;
  productionRoutes: DbRow[];
  mailboxes: DbRow[];
}): GoLiveRouteSimulation {
  const prodatRoute =
    input.productionRoutes.find((route) =>
      routeMatchesFamily(route, "PRODAT"),
    ) ?? first(input.productionRoutes);
  const senderEdielId = normalizeUpper(str(input.actor, "ediel_id", "actor_ediel_id"));
  const senderSubAddress =
    normalizeUpper(
      str(input.actor, "sender_subaddress", "sender_sub_address"),
    ) ?? (input.actor?.actor_role === "energy_service_company" ? null : normalizeUpper(str(input.company, "production_sender_sub_address")));
  const receiverSource =
    str(prodatRoute, "receiver_source") ?? "selected_metering_point_grid_owner";
  const receiverEdielId = normalizeUpper(str(prodatRoute, "receiver_ediel_id"));
  const receiverSubAddress = normalizeUpper(
    str(
      prodatRoute,
      "receiver_subaddress",
      "receiver_sub_address",
      "receiver_message_subaddress",
    ),
  );
  const applicationReference =
    normalizeUpper(str(prodatRoute, "application_reference")) ?? "PRODAT";
  const transportMode = productionTransportMode(input.companyId, input.mailboxes);
  const blockers: string[] = [];
  const warnings: string[] = [];

  if (!senderEdielId) blockers.push("Tenantens Ediel-ID saknas.");
  if (!prodatRoute)
    blockers.push("PRODAT är inte aktiverat för produktion ännu.");
  if (!input.brp)
    warnings.push(
      "Balansansvarig saknas. Välj bolagets balansansvarig på bolagets sida.",
    );
  if (transportMode === "missing")
    blockers.push("Aktiv delad eller bolagsspecifik produktionsbrevlåda saknas.");
  if (receiverSource === "fixed_counterparty" && !receiverEdielId)
    blockers.push("Fast motpart saknar receiver Ediel-ID.");
  if (receiverSource !== "fixed_counterparty" && receiverEdielId)
    warnings.push(
      "Produktionsprofilen har fast receiver trots dynamiskt nätägarflöde. Använd fast receiver endast i avancerat specialfall/test.",
    );
  if (!applicationReference) blockers.push("Application Reference saknas.");

  return {
    messageFamily: "PRODAT",
    processType: "supplier_switch_or_facility_data",
    senderEdielId,
    senderSubAddress,
    receiverSource,
    receiverEdielId,
    receiverSubAddress,
    applicationReference,
    encryptionRequired: true,
    transportMode,
    blockers,
    warnings,
  };
}

function summaryFromReadinessViewRow(row: DbRow, mailboxes: DbRow[], errors: GoLiveReadErrorSink): GoLiveSetupSummary {
  const transportMode = productionTransportMode(str(row, "company_id") ?? "", mailboxes);
  const decision = jsonObj(row.prodat_route_decision);
  const blockers = unique([
    ...unique(errors).map(goLiveReadErrorBlocker),
    ...jsonStringArray(decision.blockers),
    !boolish(row.has_actor_setting)
      ? "Bolaget saknar production Ediel-ID i aktiv actor setting."
      : null,
    !boolish(row.has_prodat_route)
      ? "PRODAT är inte aktiverat för produktion ännu."
      : null,
    transportMode === "missing"
      ? "Gridex shared production mailbox saknas eller är inte aktiv."
      : null,

    !boolish(row.has_terms) ? "Publicerad juridisk text saknas: terms." : null,
    !boolish(row.has_privacy_policy)
      ? "Publicerad juridisk text saknas: privacy_policy."
      : null,
    !boolish(row.has_withdrawal)
      ? "Publicerad juridisk text saknas: withdrawal."
      : null,
    !boolish(row.has_power_of_attorney_text)
      ? "Publicerad juridisk text saknas: power_of_attorney."
      : null,
    !boolish(row.has_price_terms)
      ? "Publicerad juridisk text saknas: price_terms."
      : null,
  ]);
  const warnings = unique([
    ...jsonStringArray(decision.warnings),
    !boolish(row.has_brp) ? "Balansansvarig saknas. Välj bolagets balansansvarig på bolagets sida." : null,
    !boolish(row.has_utilts_route)
      ? "UTILTS är inte aktiverat för produktion ännu."
      : null,
    !boolish(row.has_sender_identity)
      ? "Verifierad avsändaridentitet för kundmail saknas."
      : null,
    !boolish(row.has_published_contracts)
      ? "Hemsida/API saknar publicerat avtal. Påverkar bara hemsidan och Mina sidor; Ediel production och intern kundhantering kan fortsätta."
      : null,
  ]);
  const score = Math.max(
    0,
    Math.min(100, 100 - blockers.length * 12 - warnings.length * 5),
  );
  const status: GoLiveSetupStatus =
    blockers.length > 0
      ? "blocked"
      : warnings.length > 0
        ? "manual_review_required"
        : "ready";
  return {
    companyId: String(row.company_id),
    companyName: str(row, "company_name"),
    orgNumber: null,
    status,
    score,
    edielId: normalizeUpper(str(row, "ediel_id")),
    brpEdielId: str(row, "brp_ediel_id"),
    senderSubAddress: normalizeUpper(
      String(decision.senderSubaddress ?? "").trim() || null,
    ),
    receiverSubAddressPolicy: decision.receiverSubaddress
      ? "route_specific"
      : "not_required_by_default",
    sharedMailboxMode: transportMode,
    routeResolutionMode:
      decision.manualReceiverAllowed === true && !decision.receiverEdielId
        ? "manual_review_required"
        : "automatic",
    hasActorSetting: boolish(row.has_actor_setting),
    hasBrp: boolish(row.has_brp),
    hasProdatRoute: boolish(row.has_prodat_route),
    hasUtiltsRoute: boolish(row.has_utilts_route),
    hasSharedMailbox: transportMode !== "missing",
    readErrors: unique(errors),
    hasSenderIdentity: boolish(row.has_sender_identity),
    hasPublishedContracts: boolish(row.has_published_contracts),
    legal: {
      terms: boolish(row.has_terms),
      privacy_policy: boolish(row.has_privacy_policy),
      withdrawal: boolish(row.has_withdrawal),
      power_of_attorney: boolish(row.has_power_of_attorney_text),
      price_terms: boolish(row.has_price_terms),
    },
    blockers,
    warnings,
    nextActions:
      blockers.length > 0
        ? blockers.slice(0, 5)
        : warnings.length > 0
          ? warnings.slice(0, 5)
          : [
              "Tenantens grundkonfiguration är redo. Kör route-simulering och dry run innan första live-send.",
            ],
    routeSimulation: {
      messageFamily: "PRODAT",
      processType: String(
        decision.processType ?? "supplier_switch_or_facility_data",
      ),
      senderEdielId: normalizeUpper(
        String(decision.senderEdielId ?? "").trim() || null,
      ),
      senderSubAddress: normalizeUpper(
        String(decision.senderSubaddress ?? "").trim() || null,
      ),
      receiverSource: String(
        decision.receiverSource ?? "selected_metering_point_grid_owner",
      ),
      receiverEdielId: normalizeUpper(
        String(decision.receiverEdielId ?? "").trim() || null,
      ),
      receiverSubAddress: normalizeUpper(
        String(decision.receiverSubaddress ?? "").trim() || null,
      ),
      applicationReference: normalizeUpper(
        String(decision.applicationReference ?? "").trim() || null,
      ),
      encryptionRequired: decision.encryptionRequired === true,
      transportMode,
      blockers: jsonStringArray(decision.blockers),
      warnings: jsonStringArray(decision.warnings),
    },
  };
}

export async function getCompanyGoLiveSetupSummary(
  companyId: string,
): Promise<GoLiveSetupSummary | null> {
  const readErrors: GoLiveReadErrorSink = [];
  const company = first(await listCompanies(companyId, readErrors));
  if (!company) {
    // An unreadable company is an error, not "company not found".
    if (readErrors.length > 0) throw new Error(`go_live_read_failed:${unique(readErrors).join(",")}`);
    return null;
  }

  const [
    actors,
    brps,
    routes,
    mailboxes,
    legalRows,
    websiteReadiness,
    senderSettings,
    customerApplicationAutomation,
  ] = await Promise.all([
    safeRows<DbRow>("ediel_actor_settings", async () =>
      tenantSelect(companyId, "ediel_actor_settings", "id,company_id,valid_from,valid_to,actor_name,actor_ediel_id,ediel_id,actor_role,role,environment,sender_sub_address,sender_subaddress,receiver_sub_address,receiver_subaddress,application_reference,default_application_reference,is_active,metadata,updated_at")
        .eq("environment", "production")
        .eq("is_active", true)
        .order("updated_at", { ascending: false })
        .limit(10),
    readErrors),
    safeRows<DbRow>("ediel_brp_settings", async () =>
      tenantSelect(companyId, "ediel_brp_settings", "id,company_id,environment,brp_ediel_id,brp_name,is_default,valid_from,valid_to")
        .eq("environment", "production")
        .order("is_default", { ascending: false })
        .order("updated_at", { ascending: false })
        .limit(10),
    readErrors),
    safeRows<DbRow>("ediel_route_profiles", async () =>
      tenantSelect(companyId, "ediel_route_profiles", "id,company_id,valid_from,valid_to,environment,actor_setting_id,route_name,message_family,application_reference,receiver_source,dynamic_receiver_strategy,sender_ediel_id,sender_sub_address,sender_subaddress,receiver_ediel_id,receiver_sub_address,receiver_subaddress,receiver_message_subaddress,is_enabled,is_active,is_production_route,is_test_route,environment_type,certificate_environment,transport_environment,encryption_mode,allow_unencrypted_production,certificate_required,receiver_certificate_id,certificate_id,security_policy_status,metadata,updated_at")
        .eq("environment", "production")
        .order("updated_at", { ascending: false })
        .limit(50),
    readErrors),
    safeRows<DbRow>("ediel_mailboxes", async () =>
      selectProductionMailboxes(companyId, "company_id,environment,is_active,is_shared_platform_mailbox")
        .order("company_id", { ascending: true, nullsFirst: true })
        .limit(20),
    readErrors),
    safeRows<DbRow>("legal_text_versions", async () =>
      supabaseService
        .from("legal_text_versions")
        .select("id,company_id,type,status,published_at")
        .eq("company_id", companyId)
        .in("type", [...REQUIRED_LEGAL_TEXT_TYPES])
        .order("created_at", { ascending: false }),
    readErrors),
    getTenantWebsiteReadinessSafe(companyId),
    safeRows<DbRow>("company_email_settings", async () =>
      supabaseService
        .from("company_email_settings")
        .select(
          "id,company_id,sender_email,verification_status,is_active,provider",
        )
        .eq("company_id", companyId)
        .order("is_active", { ascending: false })
        .limit(20),
    readErrors),
    evaluateCustomerApplicationAutomationReadiness(companyId).catch((error) => ({
      ready: false,
      blockers: [
        `Kundintagets automations-readiness kunde inte kontrolleras: ${error instanceof Error ? error.message : String(error)}`,
      ],
      warnings: [],
      checks: {},
    })),
  ]);

  const activeActors = actors.filter(
    (row) =>
      boolish(row.is_active) ||
      row.is_active === null ||
      row.is_active === undefined,
  );
  const brp = brps.find((row) => boolish(row.is_default)) ?? first(brps);
  const activeRoutes = routes.filter((row) => activeProductionProfile(companyId, row));
  const actor = activeActors.length <= 1 ? first(activeActors) ?? first(actors)
    : pairedProductionProfile(activeActors, companyId, {
      route: activeRoutes.find(row => routeMatchesFamily(row, "PRODAT")) ?? first(activeRoutes),
    });
  const hasProdatRoute = activeRoutes.some((route) =>
    routeMatchesFamily(route, "PRODAT"),
  );
  const hasUtiltsRoute = activeRoutes.some((route) =>
    routeMatchesFamily(route, "UTILTS"),
  );
  const legal = buildLegalMap(legalRows, websiteReadiness);
  const routeSimulation = buildRouteSimulation({
    companyId,
    company,
    actor,
    brp,
    productionRoutes: activeRoutes,
    mailboxes,
  });
  const hasSharedMailbox = routeSimulation.transportMode !== "missing";
  const hasSenderIdentity =
    senderSettings.some((row) =>
      ["verified", "completed", "active"].includes(
        String(row.verification_status ?? "").toLowerCase(),
      ),
    ) || Boolean(websiteReadiness?.has_verified_sender);
  const hasPublishedContracts = Boolean(websiteReadiness?.has_public_contracts);
  const edielId = routeSimulation.senderEdielId;
  const blockers: string[] = [];
  const warnings: string[] = [];

  if (!actor || !edielId)
    blockers.push("Bolaget saknar production Ediel-ID i aktiv actor setting.");
  if (!brp) warnings.push("Balansansvarig saknas. Välj bolagets balansansvarig på bolagets sida.");
  if (!hasProdatRoute)
    blockers.push("PRODAT är inte aktiverat för produktion ännu.");
  if (!hasUtiltsRoute)
    warnings.push("UTILTS är inte aktiverat för produktion ännu.");
  if (!hasSharedMailbox)
    blockers.push("Production mailbox/transport saknas eller är inte aktiv.");
  if (!hasSenderIdentity)
    blockers.push("Verifierad avsändaridentitet för kundmail saknas.");
  if (!hasPublishedContracts)
    warnings.push(
      "Hemsida/API saknar publicerat avtal. Påverkar bara hemsidan och Mina sidor; Ediel production och intern kundhantering kan fortsätta.",
    );

  for (const type of REQUIRED_LEGAL_TEXT_TYPES) {
    if (!legal[type])
      blockers.push(`Publicerad juridisk text saknas: ${type}.`);
  }

  for (const label of unique(readErrors)) blockers.unshift(goLiveReadErrorBlocker(label));
  blockers.push(...customerApplicationAutomation.blockers);
  warnings.push(...customerApplicationAutomation.warnings);
  blockers.push(...routeSimulation.blockers);
  warnings.push(...routeSimulation.warnings);

  const cleanBlockers = unique(blockers);
  const cleanWarnings = unique(warnings);
  const scoreBase = 100;
  const score = Math.max(
    0,
    Math.min(
      100,
      scoreBase - cleanBlockers.length * 12 - cleanWarnings.length * 5,
    ),
  );
  const status: GoLiveSetupStatus =
    cleanBlockers.length > 0
      ? "blocked"
      : cleanWarnings.length > 0
        ? "manual_review_required"
        : "ready";

  return {
    companyId,
    companyName: str(company, "name"),
    orgNumber: str(company, "org_number", "organization_number"),
    status,
    score,
    edielId,
    brpEdielId: str(brp, "brp_ediel_id"),
    senderSubAddress: routeSimulation.senderSubAddress,
    receiverSubAddressPolicy: routeSimulation.receiverSubAddress
      ? "route_specific"
      : "not_required_by_default",
    sharedMailboxMode: routeSimulation.transportMode,
    routeResolutionMode:
      routeSimulation.receiverSource === "fixed_counterparty" &&
      !routeSimulation.receiverEdielId
        ? "manual_review_required"
        : "automatic",
    hasActorSetting: Boolean(actor && edielId),
    hasBrp: Boolean(brp),
    hasProdatRoute,
    hasUtiltsRoute,
    hasSharedMailbox,
    hasSenderIdentity,
    hasPublishedContracts,
    legal,
    blockers: cleanBlockers,
    warnings: cleanWarnings,
    readErrors: unique(readErrors),
    nextActions:
      cleanBlockers.length > 0
        ? cleanBlockers.slice(0, 5)
        : cleanWarnings.length > 0
          ? cleanWarnings.slice(0, 5)
          : [
              "Tenantens grundkonfiguration är redo. Kör route-simulering och dry run innan första live-send.",
            ],
    routeSimulation,
  };
}

export async function listPlatformGoLiveSetupSummaries(): Promise<
  GoLiveSetupSummary[]
> {
  const viewErrors: GoLiveReadErrorSink = [];
  const viewRows = await safeRows<DbRow>(
    "platform_go_live_readiness_v",
    () => everyRow((from, to) =>
      supabaseService
        .from("platform_go_live_readiness_v")
        .select("*")
        .order("company_name", { ascending: true })
        .order("company_id")
        .range(from, to), "company_id"),
    viewErrors,
  );
  if (viewRows.length > 0) {
    // Older views have no explicit sharing check. Recheck availability in
    // batches and keep all independent blockers from the SQL decision.
    const summaries: GoLiveSetupSummary[] = [];
    for (let start = 0; start < viewRows.length; start += 40) {
      const batch = viewRows.slice(start, start + 40);
      const ids = batch.map((row) => str(row, "company_id")).filter((id): id is string => Boolean(id));
      const errors: GoLiveReadErrorSink = [];
      const [owned, shared] = await Promise.all([
        safeRows<DbRow>("ediel_mailboxes", async () =>
          supabaseService.from("ediel_mailboxes")
            .select("company_id,environment,is_active,is_shared_platform_mailbox")
            .eq("environment", "production").eq("is_active", true).in("company_id", ids), errors),
        safeRows<DbRow>("ediel_mailboxes", async () =>
          supabaseService.from("ediel_mailboxes")
            .select("company_id,environment,is_active,is_shared_platform_mailbox")
            .eq("environment", "production").eq("is_active", true)
            .is("company_id", null).eq("is_shared_platform_mailbox", true).limit(1), errors),
      ]);
      const registrations = errors.length ? [] : [...owned, ...shared];
      for (const row of batch) summaries.push(summaryFromReadinessViewRow(row, registrations, errors));
    }
    return summaries;
  }

  const companies = await listCompanies(null, viewErrors);
  // An unreadable list is an error, not "no companies".
  if (companies.length === 0 && viewErrors.length > 0) {
    throw new Error(`go_live_read_failed:${unique(viewErrors).join(",")}`);
  }
  // Den äldre vägen gör många läsningar per bolag. Fyra bolag åt gången räcker.
  return (
    await mapWithConcurrency(companies, 4, (company) =>
      getCompanyGoLiveSetupSummary(String(company.id)),
    )
  ).filter((summary): summary is GoLiveSetupSummary => Boolean(summary));
}
