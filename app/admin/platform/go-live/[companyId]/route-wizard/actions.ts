"use server";

import { pairedProductionProfile } from "@/lib/ediel/core/marketRole";

import { unstable_rethrow } from 'next/navigation'
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePlatformAdminActionAccess } from "@/lib/admin/guards";
import { retryProductionApprovalAfterSave } from '@/lib/ediel/productionApprovalRetry'
import type { Tables } from "@/supabase/database.types"
import { tenantSelect } from "@/lib/supabase/tenantQuery"
import { supabaseService } from "@/lib/supabase/service";
import { prodatRouteEdition } from "@/lib/ediel/rulebook/prodatRulePackEdition";
import { selectProductionMailboxes, productionMailboxOwner } from "@/lib/ediel/productionMailboxScope";
import { z } from "zod";

type MessageFamily = "PRODAT" | "UTILTS";

const FAMILY_CONFIG: Record<
  MessageFamily,
  {
    routeName: string;
    routeScope: string;
    applicationReference: string;
    /** null: PRODAT-utgåvan som gäller den dag rutten sparas. */
    defaultMessageVersion: string | null;
    ackMode: string;
    encryptionMode: "smime" | "none";
    signingMode: "smime" | "none";
    allowUnencryptedProduction: boolean;
    receiverSource: string;
    notes: string;
  }
> = {
  PRODAT: {
    routeName: "PRODAT produktion",
    routeScope: "supplier_switch",
    applicationReference: "PRODAT",
    defaultMessageVersion: null,
    ackMode: "contrl_and_aperak",
    encryptionMode: "smime",
    signingMode: "smime",
    allowUnencryptedProduction: false,
    receiverSource: "selected_metering_point_grid_owner",
    notes:
      "PRODAT produktion: receiver löses från kundprocess och verifierad nätägare. Gridex shared mailbox är endast transportkanal.",
  },
  UTILTS: {
    routeName: "UTILTS produktion",
    routeScope: "meter_values",
    applicationReference: "UTILTS",
    defaultMessageVersion: "D97A",
    ackMode: "contrl_and_aperak",
    encryptionMode: "smime",
    signingMode: "none",
    allowUnencryptedProduction: false,
    receiverSource: "selected_metering_point_grid_owner",
    notes:
      "UTILTS produktion: mätvärdesflöden och UTILTS_ERR hanteras per tenant, men mottagare löses från kund/anläggning och verifierad nätägare.",
  },
};

function text(formData: FormData, key: string): string | null {
  const value = String(formData.get(key) ?? "").trim();
  return value.length > 0 ? value : null;
}

function normalizeSubAddress(value: string | null): string | null {
  const clean = value?.trim();
  return clean ? clean.toUpperCase() : null;
}

function userSafeErrorMessage(error: unknown): string {
  const record = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const raw = error instanceof Error ? error.message : String(record.message ?? record.details ?? error ?? "");
  const code = String(record.code ?? "");
  if (code === "23514" && /route_scope/i.test(raw)) {
    return "Production route kunde inte sparas eftersom databasen har en äldre route_scope-regel. Kör senaste SQL-migrationen och försök igen.";
  }
  if (["42P01", "42703", "PGRST200", "PGRST201", "PGRST204", "PGRST205"].includes(code) || /schema cache|does not exist|column .* does not exist/i.test(raw)) {
    return "Production route kunde inte sparas eftersom databasschemat saknar en kolumn eller tabell. Kör senaste SQL-migrationen och försök igen.";
  }
  return raw.trim() || "Production route kunde inte skapas. Kontrollera route, transport och migrations.";
}

function routeWizardRedirect(companyId: string, status: "blocked" | "created" | "failed", message: string): never {
  redirect(`/admin/platform/go-live/${companyId}/route-wizard?status=${status}&message=${encodeURIComponent(message)}`);
  throw new Error("Redirect failed after production route wizard action.");
}

function selectedMessageFamilies(formData: FormData): MessageFamily[] {
  const values = formData
    .getAll("message_family")
    .map((value) => String(value).trim().toUpperCase())
    .filter(Boolean);
  return Array.from(
    new Set(
      values.filter((value): value is MessageFamily =>
        ["PRODAT", "UTILTS"].includes(value),
      ),
    ),
  );
}

async function getProductionSettings(companyId: string) {
  const { data, error } = await supabaseService
    .from("companies")
    .select("id,production_mailbox,ediel_primary_production_route_profile_id")
    .eq("id", companyId)
    .maybeSingle();

  if (error) throw error;
  if (!data || data.id !== companyId) throw new Error("Bolaget hittades inte eller är inte åtkomligt.");
  return { supplierMailbox: data.production_mailbox?.trim() || null, primaryId: data.ediel_primary_production_route_profile_id };
}

async function getProductionActorSetting(companyId: string, onboarding: boolean): Promise<{
  edielId: string;
  senderSubAddress: string | null;
  actorSettingId: string;
  actorRole: string;
  mailbox: string | null;
  hasApplicationReference: boolean;
} | null> {
  const { data, error, count } = await tenantSelect(companyId, "ediel_actor_settings", "id,company_id,environment,valid_from,valid_to,ediel_id,actor_ediel_id,sender_subaddress,sender_sub_address,actor_role,role,is_active,mailbox,application_reference,default_application_reference", { count: "exact" })
    .eq("environment", "production")
    .eq("is_active", true)
    .order("id", { ascending: true })
    .limit(3);

  if (error) throw error;
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  if (count != null && count !== rows.length) throw new Error("Alla aktörsprofiler kunde inte läsas.");
  // Only the onboarding RPC verifies the two mandates and prepares the supplier pair.
  const row = rows.length <= 1 ? rows[0] ?? null
    : onboarding && count === rows.length ? pairedProductionProfile(rows, companyId, { onboarding: true }) : null;
  if (rows.length > 1 && !row) throw new Error("Flera aktiva production-profiler finns för bolaget.");
  const edielId = String(row?.ediel_id ?? row?.actor_ediel_id ?? "")
    .trim()
    .toUpperCase();
  if (!row || !edielId) return null;
  // Match canonical_save_ediel_actor_profile before any mutation.
  const storedRole = String(row.role ?? "").trim().toLowerCase();
  const declaredRole = String(row.actor_role ?? "").trim().toLowerCase();
  const actorRole = storedRole || declaredRole;
  if (String(row.role ?? row.actor_role ?? "").toLowerCase() !== actorRole ||
      (declaredRole && actorRole !== declaredRole) ||
      !["supplier", "electricity_supplier", "grid_owner", "energy_service_company",
        "balance_responsible_party", "brp", "system_supplier", "metering_point_operator",
        "metering_data_responsible"].includes(actorRole))
    throw new Error("Aktörens produktionsroll saknas, är motstridig eller kan inte sparas.");

  return {
    edielId,
    senderSubAddress: normalizeSubAddress(
      String(row.sender_subaddress ?? row.sender_sub_address ?? "").trim() ||
        null,
    ),
    actorSettingId: String(row.id),
    hasApplicationReference: Boolean(String(row.application_reference ?? "").trim() || String(row.default_application_reference ?? "").trim()),
    mailbox: typeof row.mailbox === "string" ? row.mailbox.trim() || null : null,
    actorRole,
  };
}

function defaultDynamicReceiverStrategy(receiverSource: string): string {
  if (receiverSource === "selected_customer_site_grid_owner")
    return "resolve_from_selected_customer_site_grid_owner";
  if (receiverSource === "selected_supplier_switch_grid_owner")
    return "resolve_from_supplier_switch_request";
  if (receiverSource === "selected_data_request_grid_owner")
    return "resolve_from_data_request_context";
  if (receiverSource === "original_inbound_sender")
    return "resolve_from_inbound_unb_sender";
  if (
    receiverSource === "fixed_counterparty" ||
    receiverSource === "manual_superadmin_only"
  )
    return "resolve_from_counterparty_id";
  return "resolve_from_selected_metering_point_grid_owner";
}

async function getProductionMailbox(
  companyId: string,
  actor: { actorRole: string; mailbox: string | null },
  supplierMailbox: string | null,
) {
  const missing = { targetEmail: null, mailboxLabel: null, mailboxId: null, mode: "missing" } as const;
  // canonical_save_ediel_actor_profile reserves the company-level address for the supplier.
  const companyAddress = ["supplier", "electricity_supplier"].includes(actor.actorRole.toLowerCase())
    ? supplierMailbox?.toLowerCase()
    : null;
  const actorAddress = actor.mailbox?.toLowerCase();
  if (actorAddress && companyAddress && actorAddress !== companyAddress) return missing;
  const configured = actorAddress ?? companyAddress;

  const { data, error, count } = await selectProductionMailboxes(companyId, "id,company_id,mailbox_name,email_address,environment,is_active,is_shared_platform_mailbox", { count: "exact" });

  // A row cap could conceal a duplicate registration for the same SMTP address.
  if (error || !Array.isArray(data) || data.length !== count) return missing;
  const matches = data.filter((row) =>
    productionMailboxOwner(companyId, row) &&
    (!configured || row.email_address?.toLowerCase() === configured),
  );
  if (matches.length !== 1) return missing;
  const chosen = matches[0];
  if (!chosen.id?.trim() || !z.email().safeParse(chosen.email_address).success) return missing;

  return {
    targetEmail: chosen.email_address,
    mailboxLabel: chosen.mailbox_name?.trim() || null,
    mailboxId: chosen.id,
    mode: chosen.company_id === null ? "shared_platform_mailbox" : "company_specific_mailbox",
  } as const;
}

function routeMatchesFamily(
  row: Record<string, unknown>,
  family: MessageFamily,
): boolean {
  const messageFamily = String(row.message_family ?? "").toUpperCase();
  const applicationReference = String(
    row.application_reference ?? "",
  ).toUpperCase();
  const metadata =
    row.metadata && typeof row.metadata === "object"
      ? (row.metadata as Record<string, unknown>)
      : {};
  const metadataFamily = String(
    metadata.messageFamily ?? metadata.message_family ?? "",
  ).toUpperCase();
  return (
    messageFamily === family ||
    applicationReference === family ||
    metadataFamily === family
  );
}

async function planWizardReplacement(
  companyId: string,
  families: MessageFamily[],
  actorSettingId: string,
  primaryId: string | null,
) {
  const { data, error, count } = await tenantSelect(companyId, "ediel_route_profiles", "id,actor_setting_id,environment,communication_route_id,message_family,application_reference,metadata,production_mode",
      { count: "exact" });

  if (error) throw error;
  if (!Array.isArray(data) || count !== data.length)
    throw new Error("Hela listan över produktionsprofiler kunde inte verifieras.");
  const rows = data as Array<Record<string, unknown>>;
  // The wizard owns its shadow templates only, never live or registry routes.
  const existing = rows.filter((row) => {
    const metadata = row.metadata as Record<string, unknown> | null;
    return row.environment === "production" && row.actor_setting_id === actorSettingId &&
      row.production_mode === "shadow" && metadata?.source === "platform_go_live_route_wizard" &&
      metadata.platform_actor_route_id == null && families.some(family => routeMatchesFamily(row, family));
  });
  const profileIds = existing
    .map((row) => String(row.id ?? "").trim())
    .filter(Boolean);
  const replacing = new Set(existing);
  const protectedRoutes = new Set(rows.filter((row) => !replacing.has(row)).map((row) => row.communication_route_id));
  const routeIds = Array.from(new Set(existing
    .filter((row) => !protectedRoutes.has(row.communication_route_id))
    .map((row) => String(row.communication_route_id ?? "").trim())
    .filter(Boolean)));

  // The route resolver treats multiple active generic routes in the same scope
  // as ambiguous. Check every requested family before touching the first one.
  const scopes = families.map(family => FAMILY_CONFIG[family].routeScope);
  const routes = await tenantSelect(companyId, "communication_routes", "id,route_scope,target_system,auth_config", { count: "exact" }).eq("is_active", true).is("grid_owner_id", null)
    .in("route_scope", scopes)
    .overrideTypes<Pick<Tables<"communication_routes">, "id" | "route_scope" | "target_system" | "auth_config">[], { merge: false }>();
  if (routes.error) throw routes.error;
  if (!routes.data || routes.count !== routes.data.length || routes.data.some(row =>
    !routeIds.includes(row.id) || row.target_system !== "production_ediel" ||
    (row.auth_config as Record<string, unknown> | null)?.platform_actor_route_id != null
  )) throw new Error("En befintlig rutt måste granskas före ändringen.");
  const previous = existing.find(row => row.id === primaryId);
  const primaryFamilies = previous ? families.filter(family => routeMatchesFamily(previous, family)) : [];
  if (previous && primaryFamilies.length !== 1)
    throw new Error("Primärruttens meddelandefamilj är tvetydig.");
  return {
    profileIds, routeIds, scopes,
    replacePrimary: !primaryId || !!previous,
    preferredFamily: primaryFamilies[0] ?? "PRODAT",
  };
}

async function applyWizardReplacement(
  companyId: string, actorUserId: string, actorSettingId: string,
  { profileIds, routeIds, scopes }: Awaited<ReturnType<typeof planWizardReplacement>>,
) {
  if (profileIds.length > 0) {
    const { error: updateError, count: updatedCount } = await supabaseService
      .from("ediel_route_profiles")
      .update({
        is_enabled: false,
        is_active: false,
        production_mode: "disabled",
        updated_by: actorUserId,
        updated_at: new Date().toISOString(),
      }, { count: "exact" })
      .eq("company_id", companyId)
      .eq("environment", "production")
      .eq("actor_setting_id", actorSettingId)
      .eq("production_mode", "shadow")
      .eq("metadata->>source", "platform_go_live_route_wizard")
      .is("metadata->>platform_actor_route_id", null)
      .in("id", profileIds);
    if (updateError) throw updateError;
    if (updatedCount !== profileIds.length)
      throw new Error("Produktionsprofilerna ändrades under kontrollen. Kontrollera rutterna igen.");
  }

  if (routeIds.length > 0) {
    const { error: updateError } = await supabaseService
      .from("communication_routes")
      .update({
        is_active: false,
        updated_at: new Date().toISOString(),
      })
      .eq("company_id", companyId)
      .eq("target_system", "production_ediel")
      .is("auth_config->>platform_actor_route_id", null)
      .is("grid_owner_id", null)
      .in("route_scope", scopes)
      .in("id", routeIds);
    if (updateError) throw updateError;
  }
}

function validateProductionRoute(input: {
  family: MessageFamily;
  senderEdielId: string | null;
  receiverEdielId: string | null;
  targetEmail: string | null;
  applicationReference: string | null;
  receiverSource: string | null;
}) {
  const blockers: string[] = [];
  if (!input.senderEdielId) blockers.push("Produktions Ediel-id saknas.");
  const receiverSource =
    input.receiverSource ?? "selected_metering_point_grid_owner";
  const fixedReceiver =
    receiverSource === "fixed_counterparty" ||
    receiverSource === "manual_superadmin_only";
  if (fixedReceiver && !input.receiverEdielId)
    blockers.push(
      "Fast production route kräver mottagarens Ediel-id. Dynamiska nätägarrutter ska istället använda receiver_source = selected_metering_point_grid_owner.",
    );
  if (input.receiverEdielId === "91100")
    blockers.push(
      "91100 är Edielportal/testsystem och får inte användas i production route.",
    );
  if (input.receiverEdielId === "91109")
    blockers.push(
      "91109 är test-BRP/testmotpart och får inte användas i production route.",
    );
  if (!input.targetEmail)
    blockers.push(
      "Kontrollera att exakt en aktiv produktionsbrevlåda för bolaget eller delad av Gridex matchar aktörens adress.",
    );
  if (
    ![
      "selected_metering_point_grid_owner",
      "selected_customer_site_grid_owner",
      "selected_supplier_switch_grid_owner",
      "selected_data_request_grid_owner",
      "original_inbound_sender",
      "fixed_counterparty",
      "manual_superadmin_only",
    ].includes(receiverSource)
  )
    blockers.push("Ogiltig receiver_source för production route.");
  if (
    String(input.applicationReference ?? "")
      .toUpperCase()
      .startsWith("23-DDQ")
  )
    blockers.push(
      "Application Reference 23-DDQ är test/portal-referens och får inte användas i production route.",
    );
  if (
    String(input.targetEmail ?? "")
      .toLowerCase()
      .endsWith("@ediel.se")
  )
    blockers.push(
      "Mottagaradressen ser ut som Edielportal/testmiljö. Ange riktig produktionsmailbox.",
    );
  if (input.family === "PRODAT" && input.applicationReference !== "PRODAT")
    blockers.push(
      "PRODAT production route måste använda Application Reference PRODAT.",
    );
  if (input.family === "UTILTS" && input.applicationReference !== "UTILTS")
    blockers.push(
      "UTILTS production route måste använda Application Reference UTILTS.",
    );
  return blockers;
}

export async function createProductionRouteFromWizardAction(
  formData: FormData,
) {
  const admin = await requirePlatformAdminActionAccess();
  const companyId = text(formData, "company_id")?.toLowerCase();
  if (!companyId) throw new Error("Bolag saknas.");
  retryProductionApprovalAfterSave(companyId);

  const onboarding = text(formData, "from_onboarding") === "true";
  async function prepareOnboardingRoutes(routes: string[] | null) {
    const { data, error } = await supabaseService.rpc("gridex_prepare_onboarding_routes_v1" as never, {
      p_company_id: companyId, p_actor_user_id: admin.userId, p_routes: routes,
    } as never);
    if (error) throw error;
    if (data !== true) throw new Error("Bolagets rutter kunde inte förberedas.");
  }

  let outcome: { status: "created" | "blocked" | "failed"; message: string } | null = null;

  try {
    const { supplierMailbox, primaryId } = await getProductionSettings(companyId);

    const selectedFamilies = selectedMessageFamilies(formData);
    if (selectedFamilies.length === 0) {
      outcome = {
        status: "blocked",
        message: "Välj minst PRODAT eller UTILTS för production route.",
      };
    } else {
      if (onboarding) {
        if (selectedFamilies.length !== 2 || text(formData, "sender_ediel_id") || text(formData, "sender_sub_address"))
          throw new Error("Använd bolagets registrerade uppgifter för båda meddelandefamiljerna.");
        await prepareOnboardingRoutes(null);
      }
      const actorSetting = await getProductionActorSetting(companyId, onboarding);
      if (!actorSetting) {
        outcome = {
          status: "blocked",
          message:
            "Bolaget saknar aktivt production Ediel-ID i ediel_actor_settings. Lägg in Ediel-ID i bolagskortet innan route skapas.",
        };
      } else {
        const frontendSenderEdielId =
          text(formData, "sender_ediel_id")?.toUpperCase() ?? null;
        if (frontendSenderEdielId && frontendSenderEdielId !== actorSetting.edielId) {
          outcome = {
            status: "blocked",
            message:
              "Sender Ediel-ID får inte override:as i route-wizard. Ändra bolagets Ediel-ID i bolagskortet först.",
          };
        } else {
          const senderEdielId = actorSetting.edielId;
          const senderSubAddress =
            normalizeSubAddress(text(formData, "sender_sub_address")) ??
            actorSetting.senderSubAddress;
          const sharedMailbox = await getProductionMailbox(companyId, actorSetting, supplierMailbox);
          const targetEmail = sharedMailbox.targetEmail;
          const mailboxLabel = sharedMailbox.mailboxLabel ?? sharedMailbox.mode;
          const dynamicReceiverStrategy = defaultDynamicReceiverStrategy(
            "selected_metering_point_grid_owner",
          );
          const created: Array<{
            family: MessageFamily;
            routeId: string;
            profileId: string;
          }> = [];

          let replacement: Awaited<ReturnType<typeof planWizardReplacement>> | null = null;
          for (const family of selectedFamilies) {
            const config = FAMILY_CONFIG[family];
            const receiverSource = config.receiverSource;
            const receiverEdielId = null;
            const blockers = validateProductionRoute({
              family,
              senderEdielId,
              receiverEdielId,
              targetEmail,
              applicationReference: config.applicationReference,
              receiverSource,
            });
            const wizardPayload = {
              family,
              senderEdielId,
              actorSettingId: actorSetting.actorSettingId,
              receiverEdielId,
              receiverSource,
              dynamicReceiverStrategy,
              targetEmail,
              mailboxId: sharedMailbox.mailboxId,
              transportMode: sharedMailbox.mode,
              applicationReference: config.applicationReference,
              senderSubAddress,
              receiverSubAddress: null,
              receiverName: null,
              mailbox: mailboxLabel,
              encryptionMode: config.encryptionMode,
              signingMode: config.signingMode,
              smtpHost: null,
              smtpPort: null,
              defaultMessageVersion: config.defaultMessageVersion ?? prodatRouteEdition(),
              ackMode: config.ackMode,
            };

            if (blockers.length > 0) {
              try {
                await supabaseService.from("production_route_wizard_runs").insert({
                  company_id: companyId,
                  status: "blocked",
                  blocker_summary: blockers,
                  payload: wizardPayload,
                  created_by: admin.userId,
                });
              } catch {
                // Optional diagnostics should not hide the blocker from the caller.
              }
              outcome = { status: "blocked", message: blockers.join(" ") };
              break;
            }

            if (!replacement) {
              replacement = await planWizardReplacement(companyId, selectedFamilies, actorSetting.actorSettingId, primaryId);
              await applyWizardReplacement(companyId, admin.userId, actorSetting.actorSettingId, replacement);
            }

            const { data: route, error: routeError } = await supabaseService
              .from("communication_routes")
              .insert({
                company_id: companyId,
                route_name: config.routeName,
                is_active: true,
                route_scope: config.routeScope,
                route_type: "ediel_partner",
                grid_owner_id: null,
                target_system: "production_ediel",
                endpoint: null,
                // This shadow route has no resolved grid owner yet. target_email is the recipient.
                target_email: null,
                auth_config: {},
                supported_payload_version: config.defaultMessageVersion ?? prodatRouteEdition(),
                notes: config.notes,
                created_by: admin.userId,
                updated_by: admin.userId,
              })
              .select("id")
              .single();
            if (routeError) throw routeError;
            const routeId = String((route as { id: string }).id);

            const { data: profile, error: profileError } = await supabaseService
              .from("ediel_route_profiles")
              .insert({
                company_id: companyId,
                communication_route_id: routeId,
                actor_setting_id: actorSetting.actorSettingId,
                is_active: true,
                is_enabled: true,
                sender_ediel_id: senderEdielId,
                sender_name: null,
                sender_sub_address: senderSubAddress,
                sender_subaddress: senderSubAddress,
                receiver_ediel_id: receiverEdielId,
                receiver_source: receiverSource,
                dynamic_receiver_strategy: dynamicReceiverStrategy,
                receiver_name: null,
                receiver_sub_address: null,
                receiver_subaddress: null,
                application_reference: config.applicationReference,
                default_message_version: config.defaultMessageVersion ?? prodatRouteEdition(),
                default_test_flag: 0,
                default_timezone: 1,
                environment: "production",
                environment_type: "production",
                is_production_route: true,
                production_mode: "shadow",
                message_family: family,
                message_standard: "edifact",
                ack_mode: config.ackMode,
                smtp_host: null,
                smtp_port: null,
                imap_host: null,
                imap_port: null,
                mailbox: targetEmail,
                encryption_mode: config.encryptionMode,
                transport_mode: sharedMailbox.mode,
                mailbox_id: sharedMailbox.mailboxId,
                signing_mode: config.signingMode,
                tls_required: true,
                allow_unencrypted_production: config.allowUnencryptedProduction,
                payload_format: "edifact",
                notes: config.notes,
                metadata: {
                  receiverResolutionOwner: "system",
                  manualReceiverAllowed: false,
                  sharedTransportMode: sharedMailbox.mode,
                  source: "platform_go_live_route_wizard",
                  family,
                },
                created_by: admin.userId,
                updated_by: admin.userId,
              })
              .select("id")
              .single();
            if (profileError) throw profileError;

            created.push({
              family,
              routeId,
              profileId: String((profile as { id: string }).id),
            });
          }

          if (!outcome) {
            const primary = created.find(item => item.family === replacement?.preferredFamily) ?? created[0];
            const primaryProfileId = primary.profileId;
            const primaryFamily = primary.family;
            const { error: updateError } = await supabaseService.rpc(
              "canonical_save_ediel_actor_profile",
              {
                p_command: {
                  company_id: companyId,
                  actor_role: actorSetting.actorRole,
                  production_profile_id: actorSetting.actorSettingId,
                  production_ediel_id: senderEdielId,
                  production_sender_sub_address: senderSubAddress,
                  production_mailbox: targetEmail,
                  ...(replacement?.replacePrimary ? {
                    // The profile RPC preserves a declared actor reference when
                    // omitted. A family label belongs to the route template.
                    ...(actorSetting.hasApplicationReference ? {} : {
                      production_application_reference: FAMILY_CONFIG[primaryFamily].applicationReference,
                    }),
                    production_counterparty_ediel_id: null,
                    production_primary_route_id: primaryProfileId,
                  } : {}),
                  actor_user_id: admin.userId,
                  idempotency_key: `route-wizard-profile:${companyId}:${crypto.randomUUID()}`,
                },
              },
            );
            if (updateError) throw updateError;
            if (onboarding) await prepareOnboardingRoutes(created.map(item => item.profileId));

            try {
              await supabaseService.from("production_route_wizard_runs").insert({
                company_id: companyId,
                status: "created",
                communication_route_id: primary.routeId,
                ediel_route_profile_id: primaryProfileId,
                blocker_summary: [],
                payload: {
                  selectedFamilies,
                  senderEdielId,
                  senderSubAddress,
                  created,
                  mailboxId: sharedMailbox.mailboxId,
                  targetEmail,
                  transportMode: sharedMailbox.mode,
                },
                created_by: admin.userId,
              });
            } catch (error) {
              unstable_rethrow(error)
              console.warn("Production route wizard history could not be written", error);
            }

            revalidatePath(`/admin/platform/go-live/${companyId}`);
            revalidatePath(`/admin/platform/go-live/${companyId}/route-wizard`);
            revalidatePath(`/admin/platform/companies/${companyId}/testing`);
            revalidatePath(`/admin/companies/${companyId}`);
            outcome = {
              status: "created",
              message: `Production route skapad för ${created.map((item) => item.family).join(" + ")}. Kör readiness och dry run innan live aktiveras.`,
            };
          }
        }
      }
    }
  } catch (error) {
    unstable_rethrow(error)
    console.warn("Production route wizard failed", error);
    try {
      await supabaseService.from("production_route_wizard_runs").insert({
        company_id: companyId,
        status: "failed",
        blocker_summary: [userSafeErrorMessage(error)],
        payload: {
          selectedFamilies: selectedMessageFamilies(formData),
          source: "platform_go_live_route_wizard",
        },
        created_by: admin.userId,
      });
    } catch {
      // Logging failure must never crash the admin view.
    }
    outcome = { status: "failed", message: userSafeErrorMessage(error) };
  }

  const finalOutcome = outcome ?? {
    status: "failed" as const,
    message: "Production route kunde inte skapas. Försök igen efter att du kontrollerat konfigurationen.",
  };
  if (onboarding) {
    revalidatePath("/admin/ediel/ny-elhandlare");
    const query = new URLSearchParams({
      company: companyId, environment: "production", step: finalOutcome.status === "created" ? "Aktörstest" : "Förbered rutter",
      status: finalOutcome.status,
    });
    redirect("/admin/ediel/ny-elhandlare?" + query);
  }
  routeWizardRedirect(companyId, finalOutcome.status, finalOutcome.message);
}
