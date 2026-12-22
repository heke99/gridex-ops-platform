// Extracted from actions.ts; keep public imports on the facade module.
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"


import { createSupabaseServerClient } from "@/lib/supabase/server"
import { requireAdminActionAccess } from "@/lib/admin/guards"
import { assertBillingUnderlayTenant, assertContractTenant, assertCustomerSiteTenant, assertMeteringPointTenant, assertPowerOfAttorneyTenant, loadCustomerTenantContext } from "@/lib/tenant/entityGuards"
import { assertUserCanOperateCompany } from "@/lib/tenant/scope"
import { MASTERDATA_PERMISSIONS } from "@/lib/admin/masterdataPermissions"


import { supabaseService } from "@/lib/supabase/service"
import { tenantSelect } from "@/lib/supabase/tenantQuery"
import { syncCustomerOperationsForCustomer } from "@/lib/operations/db"


import { createPartnerExport } from "@/lib/cis/db"








import { logAdminActionAndUsage, logUsageEvent } from "@/lib/audit/actionLogger"
import { emitCustomerOperationEvent } from "@/lib/customers/customerOperationEvents"




import { normalizeUuidOrNull } from "@/lib/validation/uuid"

import { createCustomerCase } from "@/lib/customer-cases/db"
import { END_CONTRACTS_FIRST_MESSAGE, rejectionStoppedByComplaint, supplierTerminationRefusal } from "@/lib/customer-contracts/supplierTermination"
import { assessWithdrawal } from "@/lib/customer-cases/engine"
import { stockholmDateTimeInputToUtc } from "@/lib/time/stockholm"
import type { ContractWithdrawalPreview } from "./withdrawal-decision-form"
import { decideContractWithdrawal } from '@/lib/customer-contracts/withdrawalDecisionStore'
import { formValue, insertAuditLog, normalizeDateOrNull, normalizePartnerExportKind, normalizePriceAreaOrNull, toBoolean } from './actions.part-1'

export async function createPartnerExportAction(
  formData: FormData,
): Promise<void> {
  const guard = await requireAdminActionAccess([MASTERDATA_PERMISSIONS.WRITE]);
  const actor = { id: guard.userId };
  const supabase = await createSupabaseServerClient();
  const customerId = formValue(formData, "customer_id") ?? "";

  if (!customerId) {
    throw new Error("Kunden kunde inte hittas. Ladda om sidan och försök igen.");
  }

  const { companyId } = await requireCustomerMutationContext(customerId, guard);
  const siteId = formValue(formData, "site_id") || null;
  const meteringPointId = formValue(formData, "metering_point_id") || null;
  const billingUnderlayId = formValue(formData, "billing_underlay_id") || null;
  await assertCustomerSiteTenant({ companyId, customerId, siteId });
  await assertMeteringPointTenant({
    companyId,
    customerId,
    siteId,
    meteringPointId,
  });
  await assertBillingUnderlayTenant({
    companyId,
    customerId,
    billingUnderlayId,
  });

  const saved = await createPartnerExport({
    actorUserId: actor.id,
    customerId,
    siteId,
    meteringPointId,
    billingUnderlayId,
    exportKind: normalizePartnerExportKind(formValue(formData, "export_kind")),
    targetSystem: formValue(formData, "target_system") || "billing_partner",
    externalReference: formValue(formData, "external_reference") || null,
    notes: formValue(formData, "notes") || null,
  });

  const syncSummary = await syncCustomerOperationsForCustomer(
    supabase,
    customerId,
  );

  await insertAuditLog({
    actorUserId: actor.id,
    companyId,
    entityType: "partner_export",
    entityId: saved.id,
    action: "partner_export_created",
    newValues: saved,
    metadata: {
      customerId,
      siteId: saved.site_id,
      meteringPointId: saved.metering_point_id,
      exportKind: saved.export_kind,
      syncSummary,
    },
  });

  revalidatePath(`/admin/customers/${customerId}`);
  revalidatePath("/admin/billing");
  revalidatePath("/admin/partner-exports");
  revalidatePath("/admin/operations");
  revalidatePath("/admin/operations/tasks");
}

export function isDatabaseShapeError(error: unknown): boolean {
  const maybe = error as { code?: string; message?: string } | null;
  return Boolean(
    maybe &&
    (maybe.code === "42P01" ||
      maybe.code === "42703" ||
      maybe.code === "PGRST205" ||
      /does not exist|schema cache|relation .* does not exist/i.test(
        maybe.message ?? "",
      )),
  );
}

export async function requireCustomerMutationContext(
  customerId: string,
  guard: Awaited<ReturnType<typeof requireAdminActionAccess>>,
): Promise<{
  customer: { id: string; company_id: string; status: string | null };
  companyId: string;
}> {
  const context = await loadCustomerTenantContext(customerId, guard);
  // Reads of a paused company stay allowed; writes require an operational company.
  await assertUserCanOperateCompany(guard.userId, context.companyId);
  return context;
}

export async function insertLifecycleFollowUpTask(params: {
  actorUserId: string;
  companyId: string | null;
  customerId: string;
  scopeType: string;
  scopeId: string | null;
  decisionType: "withdrawal" | "rejected";
  reason: string;
  billingBlocked: boolean;
}) {
  try {
    await supabaseService.from("customer_operation_tasks").insert({
      company_id: params.companyId,
      customer_id: params.customerId,
      site_id: params.scopeType === "site" ? params.scopeId : null,
      metering_point_id:
        params.scopeType === "metering_point" ? params.scopeId : null,
      task_type:
        params.decisionType === "withdrawal"
          ? "customer_withdrawal_followup"
          : "customer_rejected_followup",
      status: "open",
      priority: "high",
      title:
        params.decisionType === "withdrawal"
          ? "Följ upp ångrad kund"
          : "Följ upp avvisad kund",
      description:
        "Kontrollera att leverantörsbyte, fakturering och export är stoppade på rätt nivå.",
      metadata: {
        scopeType: params.scopeType,
        scopeId: params.scopeId,
        decisionType: params.decisionType,
        reason: params.reason,
        billingBlocked: params.billingBlocked,
      },
      created_by: params.actorUserId,
      updated_by: params.actorUserId,
    });
  } catch (error) {
    if (!isDatabaseShapeError(error)) throw error;
  }
}

export async function cancelOpenSwitchRequestsForLifecycleDecision(params: {
  actorUserId: string;
  companyId: string | null;
  customerId: string;
  scopeType: string;
  scopeId: string | null;
  reason: string;
}) {
  const openStatuses = [
    "draft",
    "queued",
    "submitted",
    "accepted",
    "cancellation_requested",
    "cancellation_sent",
    "manual_followup_required",
  ];
  try {
    let selectQuery = supabaseService
      .from("supplier_switch_requests")
      .select("id")
      .eq("customer_id", params.customerId)
      .in("status", openStatuses);
    if (params.companyId)
      selectQuery = selectQuery.eq("company_id", params.companyId);
    if (params.scopeType === "site" && params.scopeId)
      selectQuery = selectQuery.eq("site_id", params.scopeId);
    if (params.scopeType === "metering_point" && params.scopeId)
      selectQuery = selectQuery.eq("metering_point_id", params.scopeId);

    const { data, error } = await selectQuery;
    if (error) throw error;
    const ids = (data ?? [])
      .map((row: { id: string }) => row.id)
      .filter(Boolean);
    if (ids.length === 0) return 0;

    let updateQuery = supabaseService
      .from("supplier_switch_requests")
      .update({
        status: "failed",
        failed_at: new Date().toISOString(),
        failure_reason: params.reason,
        updated_by: params.actorUserId,
      })
      .in("id", ids);
    if (params.companyId)
      updateQuery = updateQuery.eq("company_id", params.companyId);
    const { error: updateError } = await updateQuery;
    if (updateError) throw updateError;
    return ids.length;
  } catch (error) {
    if (!isDatabaseShapeError(error)) throw error;
    return 0;
  }
}

export async function blockBillingForLifecycleDecision(params: {
  companyId: string | null;
  customerId: string;
  scopeType: string;
  scopeId: string | null;
  reason: string;
  actorUserId: string;
}) {
  const blocker = {
    code: "customer_lifecycle_blocked",
    reason: params.reason,
    scopeType: params.scopeType,
    scopeId: params.scopeId,
    blockedAt: new Date().toISOString(),
    blockedBy: params.actorUserId,
  };

  const scopedUpdates: Array<{ table: string; column: string; value: string }> =
    [];
  if (params.scopeType === "contract" && params.scopeId) {
    scopedUpdates.push({
      table: "customer_contracts",
      column: "id",
      value: params.scopeId,
    });
  }
  if (params.scopeType === "site" && params.scopeId) {
    scopedUpdates.push({
      table: "billing_underlays",
      column: "site_id",
      value: params.scopeId,
    });
  }
  if (params.scopeType === "metering_point" && params.scopeId) {
    scopedUpdates.push({
      table: "billing_underlays",
      column: "metering_point_id",
      value: params.scopeId,
    });
  }
  if (params.scopeType === "customer") {
    scopedUpdates.push({
      table: "billing_underlays",
      column: "customer_id",
      value: params.customerId,
    });
  }

  for (const update of scopedUpdates) {
    try {
      let query = supabaseService
        .from(update.table)
        .update({
          export_status: "blocked",
          status: update.table === "billing_underlays" ? "blocked" : undefined,
          blocker_reasons: [blocker],
          billing_blocker_reasons: [blocker],
          updated_by: params.actorUserId,
        })
        .eq(update.column, update.value);

      if (params.companyId) query = query.eq("company_id", params.companyId);
      const { error } = await query;
      if (error && !isDatabaseShapeError(error)) throw error;
    } catch (error) {
      if (!isDatabaseShapeError(error)) throw error;
    }
  }
}

export async function savePowerOfAttorneyScopeAction(
  formData: FormData,
): Promise<void> {
  const guard = await requireAdminActionAccess([MASTERDATA_PERMISSIONS.WRITE]);
  const actor = { id: guard.userId };
  const customerId = formValue(formData, "customer_id") ?? "";
  const powerOfAttorneyId = formValue(formData, "power_of_attorney_id") ?? "";
  const siteId = formValue(formData, "site_id") || null;
  const meteringPointId = formValue(formData, "metering_point_id") || null;
  const contractId = formValue(formData, "contract_id") || null;
  const scopeType =
    formValue(formData, "scope_type") ||
    (meteringPointId
      ? "metering_point"
      : siteId
        ? "site"
        : contractId
          ? "contract"
          : "customer");
  const validFrom = normalizeDateOrNull(formValue(formData, "valid_from"));
  const validTo = normalizeDateOrNull(formValue(formData, "valid_to"));

  if (!customerId || !powerOfAttorneyId)
    throw new Error("Kund och fullmakt krävs.");
  const { companyId } = await requireCustomerMutationContext(customerId, guard);
  await assertPowerOfAttorneyTenant({
    companyId,
    customerId,
    powerOfAttorneyId,
  });
  await assertCustomerSiteTenant({ companyId, customerId, siteId });
  await assertMeteringPointTenant({
    companyId,
    customerId,
    siteId,
    meteringPointId,
  });
  await assertContractTenant({ companyId, customerId, contractId });

  const payload = {
    company_id: companyId,
    customer_id: customerId,
    power_of_attorney_id: powerOfAttorneyId,
    scope_type: scopeType,
    site_id: siteId,
    metering_point_id: meteringPointId,
    customer_contract_id: contractId,
    status: "active",
    valid_from: validFrom,
    valid_to: validTo,
    created_by: actor.id,
    updated_by: actor.id,
  };

  const { data, error } = await supabaseService
    .from("power_of_attorney_scopes")
    .insert(payload)
    .select("*")
    .single();

  if (error) throw error;

  await insertAuditLog({
    actorUserId: actor.id,
    companyId,
    entityType: "power_of_attorney_scope",
    entityId: data.id,
    action: "power_of_attorney_scope_created",
    newValues: data,
    metadata: {
      customerId,
      powerOfAttorneyId,
      scopeType,
      siteId,
      meteringPointId,
      contractId,
    },
  });

  revalidatePath(`/admin/customers/${customerId}`);
}

function matchingCurrentOrLegacyReference(column: string, legacyColumn: string, id: string) {
  return `and(${column}.eq.${id},or(${legacyColumn}.eq.${id},${legacyColumn}.is.null)),and(${column}.is.null,${legacyColumn}.eq.${id})`;
}

class ContractWithdrawalReviewError extends Error {}

const STAFF_DATE = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", dateStyle: "long" });

/**
 * The staff message for contract_withdrawal_case_already_open (20261222170000):
 * the contract already has an open withdrawal case, read in the same company
 * for the same contract, so staff continue there instead of registering again.
 */
async function openWithdrawalCaseMessage(companyId: string, customerId: string, contractId: string): Promise<string> {
  const base = "Avtalet har redan ett öppet ångerärende. Registrera inte ångern igen; besluta om ångern gäller på avtalet, under Ånger.";
  try {
    const { data, error } = await tenantSelect(companyId, "customer_cases", "id,title,created_at")
      .eq("customer_id", customerId)
      .eq("customer_contract_id", contractId)
      .eq("case_type", "withdrawal")
      .not("status", "in", "(resolved,cancelled,closed)")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    const open = data as { id?: unknown; title?: unknown; created_at?: unknown } | null;
    if (error || typeof open?.id !== "string") return base;
    const opened = typeof open.created_at === "string" && !Number.isNaN(Date.parse(open.created_at))
      ? ` öppnat ${STAFF_DATE.format(new Date(open.created_at))}` : "";
    const title = typeof open.title === "string" && open.title.trim() ? ` "${open.title.trim()}"` : "";
    return `Avtalet har redan ett öppet ångerärende${title}${opened}. Registrera inte ångern igen; besluta om ångern gäller på avtalet, under Ånger.`;
  } catch {
    return base;
  }
}

export async function previewCustomerContractWithdrawalAction(customerInput: string, contractInput: string, intentInput: string): Promise<ContractWithdrawalPreview> {
  const guard = await requireAdminActionAccess([MASTERDATA_PERMISSIONS.WRITE]);
  const customerId = normalizeUuidOrNull(customerInput);
  const contractId = normalizeUuidOrNull(contractInput);
  const intentId = normalizeUuidOrNull(intentInput);
  if (!customerId || !contractId || !intentId) throw new Error("Avtalets omfattning saknas.");
  const { companyId } = await requireCustomerMutationContext(customerId, guard);
  const { data, error } = await supabaseService.rpc("gridex_preview_contract_withdrawal_v1", {
    p_company_id: companyId,
    p_customer_id: customerId,
    p_contract_id: contractId,
    p_actor_id: guard.userId,
    p_intent_id: intentId,
  });
  if (error) throw error;
  const preview = data as ContractWithdrawalPreview | null;
  if (preview?.impact?.contract?.id !== contractId || !normalizeUuidOrNull(preview.impact.site?.id) ||
      !normalizeUuidOrNull(preview.impact.meter?.id) || !Array.isArray(preview.impact.underlays) ||
      preview.impact.underlays.some(underlay => typeof underlay?.hasInvoiceDraftDependency !== "boolean") ||
      typeof preview.impact.requiresFollowUp !== "boolean" ||
      (preview.impact.requiresFollowUp ? preview.receipt !== null : !/^[a-f0-9]{64}$/.test(preview.receipt ?? ""))) {
    throw new Error("Avtalsstoppets omfattning kunde inte verifieras.");
  }
  return preview;
}

export async function saveReviewedCustomerWithdrawalAction(formData: FormData): Promise<string | null> {
  formData.set("decision_type", "withdrawal");
  try {
    await registerCustomerLifecycleDecisionAction(formData);
    return null;
  } catch (error) {
    if (error instanceof ContractWithdrawalReviewError) return error.message;
    throw error;
  }
}

/**
 * Link-signed contracts are stored with is_distance_agreement=true and their
 * withdrawal deadline (gridex_finalize_customer_contract_signature_v1/v2),
 * while their source_type is often 'manual'. A stored distance agreement with a
 * stored withdrawal deadline therefore counts; rows without stored facts keep
 * the channel word list. A flag without a deadline (no withdrawal right, e.g.
 * a business customer) does not create one.
 */
function contractIsDistanceAgreement(contract: Record<string, unknown> | null, agreementChannel: string | null): boolean {
  const deadline = contract?.withdrawal_deadline_at;
  if (contract?.is_distance_agreement === true && typeof deadline === "string" && deadline.trim()) return true;
  return Boolean(agreementChannel && /website|web|online|digital|distance/i.test(agreementChannel));
}

export async function registerCustomerLifecycleDecisionAction(
  formData: FormData,
): Promise<void> {
  const guard = await requireAdminActionAccess([MASTERDATA_PERMISSIONS.WRITE]);
  const actor = { id: guard.userId };
  const customerId = formValue(formData, "customer_id") ?? "";
  const decisionType = formValue(formData, "decision_type");
  if (decisionType !== "withdrawal" && decisionType !== "cancelled" && decisionType !== "rejected") {
    throw new Error("Välj vilken typ av beslut som ska registreras.");
  }

  const encodedTarget = formValue(formData, "scope_target");
  const [encodedScope, encodedId, extraScopePart] = encodedTarget?.split(":") ?? [];
  const legacyScope = formValue(formData, "scope_type")?.trim() || null;
  const legacyId = formValue(formData, "scope_id")?.trim() || null;
  const scopeType = encodedScope ?? legacyScope;
  const scopeId = encodedTarget === null ? legacyId : encodedId?.trim() || null;
  if (
    (encodedTarget !== null && (encodedId === undefined || extraScopePart !== undefined)) ||
    (encodedTarget !== null && legacyScope !== null && legacyScope !== scopeType) ||
    (encodedTarget !== null && legacyId !== null && legacyId !== scopeId) ||
    (scopeType !== "customer" && scopeType !== "contract" && scopeType !== "site" && scopeType !== "metering_point") ||
    (scopeType === "customer" && scopeId !== null)
  ) {
    throw new Error("Välj uttryckligen vilken kundprocess, vilket avtal, vilken anläggning eller mätpunkt beslutet gäller.");
  }

  const stockholmReceivedAt = formValue(formData, "received_at_stockholm");
  const legacyReceivedAt = formValue(formData, "received_at");
  if (stockholmReceivedAt !== null && legacyReceivedAt !== null) {
    throw new ContractWithdrawalReviewError("Ange mottagningstiden en gång.");
  }
  let receivedAt = normalizeDateOrNull(legacyReceivedAt) ?? new Date().toISOString();
  if (stockholmReceivedAt) {
    try {
      receivedAt = stockholmDateTimeInputToUtc(stockholmReceivedAt, formValue(formData, "received_at_offset"));
    } catch (error) {
      if (error instanceof Error) throw new ContractWithdrawalReviewError(error.message);
      throw error;
    }
  }
  const requestedChannel = formValue(formData, "received_channel") ?? "other";
  const receivedChannel = ["phone", "email", "web_form", "letter", "other"].includes(
    requestedChannel,
  )
    ? requestedChannel
    : "other";
  const notes = formValue(formData, "notes")?.trim() || null;
  const defaultReason =
    decisionType === "withdrawal"
      ? "Kunden har använt sin ångerrätt."
      : decisionType === "cancelled"
        ? "Kundprocessen har avbrutits."
        : "Kunden eller ansökan har avvisats.";
  const reason = formValue(formData, "reason")?.trim() || defaultReason;
  const blockBilling = toBoolean(formData, "block_billing");

  if (!customerId) throw new Error("Kund saknas.");
  if (!toBoolean(formData, "confirmed")) {
    throw new Error("Bekräfta beslutet innan det registreras.");
  }
  if (scopeType !== "customer" && !scopeId) {
    throw new Error("Välj vilket avtal, vilken anläggning eller mätpunkt beslutet gäller.");
  }

  const { customer, companyId } = await requireCustomerMutationContext(
    customerId,
    guard,
  );

  let contractContext: Record<string, unknown> | null = null;
  let selectedContractId: string | null = null;
  if (scopeType === "site") {
    await assertCustomerSiteTenant({ companyId, customerId, siteId: scopeId });
  } else if (scopeType === "metering_point") {
    await assertMeteringPointTenant({
      companyId,
      customerId,
      meteringPointId: scopeId,
    });
  } else if (scopeType === "contract") {
    const contract = await assertContractTenant({ companyId, customerId, contractId: scopeId });
    if (!contract) throw new Error("Avtalet tillhör inte kunden eller bolaget.");
    selectedContractId = contract.id;
    const { data, error } = await supabaseService
      .from("customer_contracts")
      .select("*")
      .eq("company_id", companyId)
      .eq("customer_id", customerId)
      .eq("id", selectedContractId)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Avtalet tillhör inte kunden eller bolaget.");
    contractContext = data;
  }

  const stringField = (row: Record<string, unknown> | null, ...keys: string[]) => {
    for (const key of keys) {
      const value = row?.[key];
      if (typeof value === "string" && value.trim()) return value;
    }
    return null;
  };
  const primaryContractSite = stringField(contractContext, "site_id");
  const legacyContractSite = stringField(contractContext, "customer_site_id");
  const contractSite = primaryContractSite ?? legacyContractSite;
  const contractMeter = stringField(contractContext, "metering_point_id");
  const conflictingContractSites = primaryContractSite && legacyContractSite && primaryContractSite !== legacyContractSite;
  const reviewTab = guard.isPlatformAdmin || guard.permissions.includes("contracts.read") ? "contracts" : "legal-readiness";
  const contractReviewPath = `/admin/customers/${encodeURIComponent(customer.id)}?tab=${reviewTab}#${reviewTab}`;
  if (selectedContractId && decisionType === "withdrawal" && (conflictingContractSites || !contractSite || !contractMeter)) {
    throw new ContractWithdrawalReviewError("Avtalet saknar en entydig anläggning eller mätpunkt. Registrera ångern på avtalet i stället, under Ånger.");
  }
  if (selectedContractId && (conflictingContractSites || !contractSite || !contractMeter)) {
    // The case stop code may otherwise broaden an incomplete location to site or customer scope.
    redirect(contractReviewPath);
  }
  if (selectedContractId && contractSite && contractMeter) {
    try {
      await Promise.all([
        assertCustomerSiteTenant({ companyId, customerId, siteId: contractSite }),
        assertMeteringPointTenant({ companyId, customerId, siteId: contractSite, meteringPointId: contractMeter }),
      ]);
    } catch {
      redirect(contractReviewPath);
    }
  }

  if (selectedContractId && contractSite && contractMeter && decisionType === "withdrawal") {
    const intentId = normalizeUuidOrNull(formValue(formData, "decision_intent_id"));
    if (!intentId) throw new Error("Ladda om kundkortet innan du registrerar avtalsstoppet.");
    const impactReceipt = formValue(formData, "withdrawal_impact_receipt");
    if (!impactReceipt || !/^[a-f0-9]{64}$/.test(impactReceipt)) {
      throw new ContractWithdrawalReviewError("Förhandsvisa avtalsstoppet innan du bekräftar beslutet.");
    }
    const agreementChannel = stringField(contractContext, "agreement_channel", "source_type");
    const agreementCreatedAt = stringField(contractContext, "signed_at", "created_at");
    const isDistanceAgreement = contractIsDistanceAgreement(contractContext, agreementChannel);
    const assessment = assessWithdrawal({
      caseType: "withdrawal",
      agreementChannel,
      agreementCreatedAt,
      isDistanceAgreement,
      withdrawalRequestedAt: receivedAt,
    });
    const { data, error } = await supabaseService.rpc(
      "gridex_register_contract_withdrawal_case_v1",
      {
        p_company_id: companyId,
        p_customer_id: customerId,
        p_contract_id: selectedContractId,
        p_site_id: contractSite,
        p_meter_id: contractMeter,
        p_actor_id: actor.id,
        p_intent_id: intentId,
        p_received_at: receivedAt,
        p_channel: receivedChannel,
        p_reason: reason,
        p_notes: notes,
        p_assessment: { ...assessment, impactReceipt, contractUpdatedAt: contractContext?.updated_at, agreementChannel, agreementCreatedAt, isDistanceAgreement },
      },
    );
    if (error?.code === "23514" && error.message === "contract_withdrawal_scope_changed") {
      redirect(contractReviewPath);
    }
    if (error?.code === "23514" && error.message === "contract_withdrawal_impact_changed") {
      throw new ContractWithdrawalReviewError("Omfattningen har ändrats. Förhandsvisa avtalsstoppet igen och bekräfta de aktuella uppgifterna.");
    }
    if (error?.code === "23514" && error.message === "contract_withdrawal_followup_required") {
      throw new ContractWithdrawalReviewError("Avtalet har en ansluten leverantörsprocess. Registrera ångern på avtalet i stället, under Ånger. Då stoppas bytet, och är ångern inom fristen avslutas avtalet direkt.");
    }
    if (error?.code === "23505" && error.message === "contract_withdrawal_case_already_open") {
      throw new ContractWithdrawalReviewError(await openWithdrawalCaseMessage(companyId, customerId, selectedContractId));
    }
    if (error) throw error;
    const receipt = data as { caseId?: unknown; heldUnderlays?: unknown; existing?: unknown } | null;
    if (receipt?.caseId !== intentId || typeof receipt.heldUnderlays !== "number" || typeof receipt.existing !== "boolean") {
      throw new Error("Avtalsstoppets kvitto kunde inte verifieras.");
    }
    // The contract is ended. The decision closes the case and creates the repayment of what the customer has paid (2 kap. 14 §).
    try {
      await decideContractWithdrawal({ companyId, customerId, contractId: selectedContractId, decision: "valid", reason: reason.length < 3 ? defaultReason : reason.slice(0, 500), actorUserId: actor.id });
    } catch (decisionError) {
      console.error("[contract-withdrawal] case saved but not decided", { contractId: selectedContractId, error: (decisionError as { message?: string } | null)?.message ?? String(decisionError) });
    }
    revalidatePath(`/admin/customers/${customerId}`);
    revalidatePath("/admin/customer-cases");
    revalidatePath("/admin/billing/export-center");
    return;
  }

  // N35: a rejection is the company's own decision and ends concluded contracts. Asked here, before
  // the case is saved; the database asks again.
  if (decisionType === "rejected" && (scopeType === "customer" || selectedContractId)) {
    const stopped = await rejectionStoppedByComplaint({ companyId, customerId, ...(selectedContractId ? { contractId: selectedContractId } : {}) });
    if (stopped) throw new Error(stopped);
  }

  let switchContext: Record<string, unknown> | null = null;
  try {
    let query = supabaseService
      .from("supplier_switch_requests")
      .select("*")
      .eq("company_id", companyId)
      .eq("customer_id", customerId)
      .order("created_at", { ascending: false })
      .limit(1);
    if (scopeType === "site" && scopeId) query = query.eq("site_id", scopeId);
    if (scopeType === "metering_point" && scopeId) {
      query = query.eq("metering_point_id", scopeId);
    }
    if (selectedContractId && contractSite && contractMeter) {
      // These IDs come from the tenant-verified PostgreSQL UUID columns.
      const contractMatch = matchingCurrentOrLegacyReference("contract_id", "customer_contract_id", selectedContractId);
      const siteMatch = matchingCurrentOrLegacyReference("site_id", "customer_site_id", contractSite);
      query = query.or(`and(or(${contractMatch}),or(${siteMatch}))`)
        .eq("metering_point_id", contractMeter)
        .order("id", { ascending: false });
    }
    const { data, error } = await query.maybeSingle();
    if (error) throw error;
    switchContext = data;
  } catch (error) {
    if (selectedContractId || !isDatabaseShapeError(error)) throw error;
  }

  const siteId =
    scopeType === "site"
      ? scopeId
      : selectedContractId ? contractSite : stringField(switchContext, "site_id");
  const meteringPointId =
    scopeType === "metering_point"
      ? scopeId
      : selectedContractId ? contractMeter : stringField(switchContext, "metering_point_id");
  const agreementChannel = stringField(
    contractContext,
    "agreement_channel",
    "source_type",
  );
  const agreementCreatedAt = stringField(
    contractContext,
    "signed_at",
    "created_at",
  );
  const deliveryStartAt = stringField(
    contractContext,
    "actual_start_date",
    "actual_start_at",
    "starts_at",
  );
  const prodatSentAt = stringField(
    switchContext,
    "submitted_at",
    "sent_at",
    "dispatched_at",
  );

  const caseType =
    decisionType === "withdrawal"
      ? "withdrawal"
      : decisionType === "cancelled"
        ? "onboarding_aborted"
        : "rejected_customer";
  const title =
    decisionType === "withdrawal"
      ? "Ånger registrerad"
      : decisionType === "cancelled"
        ? "Kundprocess avbruten"
        : "Kund eller ansökan avvisad";

  const customerCase = await createCustomerCase({
    companyId,
    customerId,
    siteId,
    meteringPointId,
    customerContractId: selectedContractId,
    supplierSwitchRequestId: stringField(switchContext, "id"),
    caseType,
    priority: "high",
    title,
    description: reason,
    reasonCategory: decisionType,
    agreementChannel,
    isDistanceAgreement: contractIsDistanceAgreement(contractContext, agreementChannel),
    agreementCreatedAt,
    withdrawalRequestedAt: decisionType === "withdrawal" ? receivedAt : null,
    deliveryStartAt,
    prodatSentAt,
    switchSubtype: stringField(switchContext, "request_type") === "move_in" ? "LK" : "L",
    nextAction:
      decisionType === "withdrawal"
        ? "Bekräfta ångern och kontrollera att byte, utskick och fakturering har stoppats."
        : "Kontrollera att endast rätt kundprocess har stoppats och dokumentera eventuell återstart.",
    source: "customer_card_lifecycle_action",
    metadata: {
      scopeType,
      scopeId,
      decisionType,
      receivedAt,
      receivedChannel,
      notes,
      blockBilling,
    },
    actorUserId: actor.id,
  });

  // The decision's effect for the chosen scope is one transaction.
  const { error: decisionError } = await supabaseService.rpc(
    "gridex_register_customer_lifecycle_decision_v1",
    {
      p_company_id: companyId,
      p_customer_id: customerId,
      p_actor_user_id: actor.id,
      p_decision_type: decisionType,
      p_scope_type: scopeType,
      p_scope_id: scopeType === "customer" ? null : selectedContractId ?? scopeId,
      p_received_at: receivedAt,
      p_reason: reason,
    },
  );
  if (supplierTerminationRefusal(decisionError)) throw new Error(END_CONTRACTS_FIRST_MESSAGE);
  if (decisionError) throw decisionError;

  const entityLabel =
    scopeType === "customer"
      ? "kund"
      : scopeType === "contract"
        ? "avtal"
        : scopeType === "site"
          ? "anläggning"
          : "mätpunkt";
  const usageMetadata = {
    customerId,
    customerCaseId: customerCase.id,
    scopeType,
    scopeId,
    reason,
    decisionType,
    receivedAt,
    receivedChannel,
  };
  await logUsageEvent({
    companyId,
    actorUserId: actor.id,
    customerId,
    entityType: scopeType === "contract" ? "customer_contract" : "customer",
    entityId: scopeId ?? customerId,
    eventKey:
      decisionType === "withdrawal"
        ? "contract.withdrawn"
        : decisionType === "cancelled"
          ? "customer_process.cancelled"
          : "customer.rejected",
    actionLabel:
      decisionType === "withdrawal"
        ? `Ånger registrerad för ${entityLabel}`
        : decisionType === "cancelled"
          ? `Process avbruten för ${entityLabel}`
          : `${entityLabel[0].toUpperCase()}${entityLabel.slice(1)} avvisad`,
    source: "customer_lifecycle_decision",
    billable: true,
    billingUnit: "admin_action",
    metadata: usageMetadata,
  });

  await insertAuditLog({
    actorUserId: actor.id,
    companyId,
    entityType: "customer_lifecycle_decision",
    entityId: customerCase.id,
    action:
      decisionType === "withdrawal"
        ? "customer_withdrawal_registered"
        : decisionType === "cancelled"
          ? "customer_process_cancelled"
          : "customer_rejection_registered",
    oldValues: customer,
    newValues: {
      customerCaseId: customerCase.id,
      decisionType,
      scopeType,
      scopeId,
      reason,
      blockBilling,
      receivedAt,
      receivedChannel,
      notes,
    },
    metadata: { customerId, scopeType, scopeId },
  });

  revalidatePath(`/admin/customers/${customerId}`);
  revalidatePath(`/admin/customers/${customerId}?tab=lifecycle-decisions`);
  revalidatePath("/admin/customers");
  revalidatePath("/admin/customer-cases");
  revalidatePath("/admin/billing/export-center");
}

export async function verifyCustomerSiteGridOwnerManually(formData: FormData) {
  const customerId = normalizeUuidOrNull(formData.get('customer_id'), 'customer_id')
  const companyId = normalizeUuidOrNull(formData.get('company_id'), 'company_id')
  const customerSiteId = normalizeUuidOrNull(formData.get('customer_site_id'), 'customer_site_id')
  const gridOwnerId = normalizeUuidOrNull(formData.get('grid_owner_id'), 'grid_owner_id')
  const gridAreaCode = String(formData.get('grid_area_code') ?? '').trim().toUpperCase() || null
  const priceAreaCode = normalizePriceAreaOrNull(String(formData.get('price_area_code') ?? '').trim() || null)
  const source = String(formData.get('source') ?? 'manual_admin_verification').trim()
  const confidence = Number(formData.get('confidence') ?? 1)

  if (!companyId || !customerId || !customerSiteId || !gridOwnerId || !gridAreaCode) {
    throw new Error('Kund, bolag, anläggning, nätägare och nätområdeskod krävs för verifiering.')
  }

  const access = await requireAdminActionAccess([MASTERDATA_PERMISSIONS.WRITE])
  await assertCustomerSiteTenant({ companyId, customerId, siteId: customerSiteId })

  const gridOwner = await supabaseService
    .from('grid_owners')
    .select('id,name,ediel_id,verification_status,route_status,certificate_status')
    .eq('id', gridOwnerId)
    .maybeSingle()
  if (gridOwner.error) throw gridOwner.error
  if (!gridOwner.data) throw new Error('Nätägaren kunde inte hittas.')

  const now = new Date().toISOString()
  const verificationPayload = {
    resolution_status: 'manual_verified',
    grid_owner_id: gridOwnerId,
    grid_area_code: gridAreaCode,
    price_area_code: priceAreaCode,
    resolution_confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 1,
    address_quality_warnings: [] as unknown[],
    onboarding_issues: [] as unknown[],
    updated_at: now,
  }

  const update = await supabaseService
    .from('customer_sites')
    .update(verificationPayload)
    .eq('id', customerSiteId)
    .eq('company_id', companyId)
  if (update.error) throw update.error

  await emitCustomerOperationEvent({
    companyId,
    customerId,
    actorUserId: access.userId,
    eventType: 'facility.grid_owner_manual_verified',
    title: 'Nätägare verifierad manuellt',
    message: `Nätområde ${gridAreaCode} verifierades manuellt mot ${String(gridOwner.data.name ?? 'vald nätägare')}.`,
    customerSiteId,
    payload: {
      source,
      confidence: verificationPayload.resolution_confidence,
      grid_owner_id: gridOwnerId,
      grid_owner_name: gridOwner.data.name,
      grid_owner_ediel_id: gridOwner.data.ediel_id,
      grid_area_code: gridAreaCode,
      price_area_code: priceAreaCode,
      verification_status: gridOwner.data.verification_status,
      route_status: gridOwner.data.route_status,
      certificate_status: gridOwner.data.certificate_status,
    },
    idempotencyKey: `manual-grid-owner-verify:${customerSiteId}:${gridOwnerId}:${gridAreaCode}`,
  })

  await logAdminActionAndUsage({
    actorUserId: access.userId,
    companyId,
    customerId,
    entityType: 'customer_site',
    entityId: customerSiteId,
    action: 'customer_site.manual_grid_owner_verify',
    label: 'Manuell verifiering av nätägare',
    metadata: {
      customer_id: customerId,
      grid_owner_id: gridOwnerId,
      grid_area_code: gridAreaCode,
      price_area_code: priceAreaCode,
      source,
    },
  })

  revalidatePath(`/admin/customers/${customerId}`)
  return { ok: true, status: 'manual_verified' }
}
