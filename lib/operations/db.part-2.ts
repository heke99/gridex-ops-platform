// Extracted from db.ts; keep public imports on the facade module.
import { isWithdrawalDecisionRequiredError, WITHDRAWAL_FOLLOWUP_DONE_MESSAGE } from '@/lib/customer-contracts/withdrawalDecision'
import { ONGOING_SUPPLY_MESSAGE, findOngoingOwnSupply } from "@/lib/customer-operations/ongoingOwnSupply";
import { protectedCustomerIds } from '@/lib/customers/protectedIdentity'
import type { SupabaseClient } from "@supabase/supabase-js"
import type { CustomerSiteRow, MeteringPointRow } from "@/lib/masterdata/types"
import { evaluateSiteSwitchReadiness } from "@/lib/operations/readiness"
import { registerOwnElectricitySupplierFromCompany, resolveOwnElectricitySupplier } from "@/lib/masterdata/selfSupplier"
import { calculateEarliestSwitchStartDate } from "@/lib/operations/switchStartDate"
import { closeAnsweredApplicationReviews } from "@/lib/operations/applicationReviewTask"
import { soleSignedContractId } from "@/lib/operations/soleSignedContract"
import {
  resolveSupplyStartWithdrawalFloor, supplyStartWithdrawalEvidence, SUPPLY_START_WITHDRAWAL_CHECK_UNAVAILABLE,
} from "@/lib/customer-operations/supplyStartWithdrawalHold"
import { FACILITY_WAITING_CODE, FACILITY_START_REVIEW_MESSAGE, supplyStartAfterOtherCustomer } from "@/lib/customers/facilityHolder"
import { strictIsoDate } from "@/lib/time/stockholm"
import {
  getSupplierSwitchActivationReadiness, getVerifiedSupplierSwitchActivationReadiness, stockholmMarketDate,
  type SupplierSwitchActivationReadiness,
} from "@/lib/operations/supplierSwitchActivation"
import { readConfirmedMarketStarts } from "@/lib/operations/readyBulkCandidates"
import { scanAdminCandidates, type AdminCandidatePage } from "@/lib/operations/adminPagination"
import { InvalidReadModelResponseError } from "@/lib/read-models/readResult"
import { loadSupplierSwitchPolicy } from "@/lib/operations/supplierSwitchScheduler"
import { resolveAuthorizationDocumentIdForPowerOfAttorney } from "@/lib/legal/authorizationChain"
import { supabaseService } from "@/lib/supabase/service"
import { assertNoActiveSwitchLifecycleBlock, OPEN_SUPPLIER_SWITCH_STATUSES } from "@/lib/operations/switchLifecycleBlocks"
import type { CustomerOperationTaskRow, CustomerOperationTaskStatus, SupplierSwitchEventRow, SupplierSwitchRequestRow, SupplierSwitchRequestStatus, SupplierSwitchRequestType, SwitchReadinessResult } from "@/lib/operations/types"
import { getActorId, getSupplierSwitchRequestById, listPowersOfAttorneyByCustomerId } from './db.part-1'

type SupplierSwitchCandidate = Omit<SupplierSwitchRequestRow, 'metering_point_id'> & { metering_point_id: string | null }
type ReadySupplierSwitchCandidate = SupplierSwitchCandidate & { activation: SupplierSwitchActivationReadiness }

export async function listReadySupplierSwitchCandidatePage(
  supabase: SupabaseClient,
  input: { companyId: string | null; cursor?: string | null; limit?: number },
): Promise<AdminCandidatePage<ReadySupplierSwitchCandidate>> {
  const now = new Date()
  return scanAdminCandidates<ReadySupplierSwitchCandidate>({
    context: { companyId: input.companyId, resource: 'supplier_switch_ready', predicateVersion: `confirmed_market_start_v3:${stockholmMarketDate(now)}` },
    cursor: input.cursor,
    limit: input.limit,
    eligible: request => request.metering_point_id !== null && request.activation.ready,
    load: async (after, limit) => {
      let query = supabase.from('supplier_switch_requests').select('*', { count: 'exact' })
        .eq('status', 'accepted')
        .order('created_at', { ascending: false, nullsFirst: false }).order('id', { ascending: false })
        .limit(limit)
      if (input.companyId) query = query.eq('company_id', input.companyId)
      if (after?.createdAt) {
        query = query.or(`created_at.lt.${after.createdAt},and(created_at.eq.${after.createdAt},id.lt.${after.id}),created_at.is.null`)
      } else if (after) {
        query = query.is('created_at', null).lt('id', after.id)
      }
      const { data, error, count } = await query
      if (error) throw error
      if (!Array.isArray(data) || !Number.isInteger(count)) throw new InvalidReadModelResponseError()
      for (const row of data) {
        if (!row || typeof row !== 'object' || row.status !== 'accepted'
          || typeof row.company_id !== 'string' || !row.company_id
          || ['customer_id', 'site_id'].some(field => typeof row[field] !== 'string' || !row[field])
          || (row.metering_point_id !== null && (typeof row.metering_point_id !== 'string' || !row.metering_point_id))
          || (input.companyId !== null && row.company_id !== input.companyId)) {
          throw new InvalidReadModelResponseError()
        }
      }
      const scanned = data as SupplierSwitchCandidate[]
      const calendarReady = scanned.filter(request => request.metering_point_id !== null && getSupplierSwitchActivationReadiness(request, now).ready)
      const starts = await readConfirmedMarketStarts(supabase, calendarReady)
      const rows = scanned.map(request => ({
        ...request,
        activation: getVerifiedSupplierSwitchActivationReadiness(request, starts.get(request.id.toLowerCase()) ?? null, now),
      }))
      return { rows, count: count as number }
    },
  })
}

/** Search every candidate within a bounded scan; expose continuation rather than a false global empty result. */
export async function listSupplierSwitchCandidatePage(
  supabase: SupabaseClient,
  input: { companyId: string | null; status?: string; requestType?: string; query?: string; stage?: string; cursor?: string | null; limit?: number },
): Promise<AdminCandidatePage<SupplierSwitchCandidate>> {
  const search = (input.query ?? '').trim().toLocaleLowerCase('sv-SE')
  const customerLabels = new Map<string, string>()
  return scanAdminCandidates<SupplierSwitchCandidate>({
    context: { companyId: input.companyId, resource: 'supplier_switch_list', predicateVersion: JSON.stringify(['business_search_v1', input.status ?? 'all', input.requestType ?? 'all', search, input.stage ?? 'all']) },
    cursor: input.cursor,
    limit: input.limit,
    eligible: request => !search || [request.id, request.customer_id, request.site_id, request.metering_point_id,
      request.request_type, request.current_supplier_name, request.incoming_supplier_name, request.external_reference,
      customerLabels.get(request.customer_id)].filter(Boolean).join(' ').toLocaleLowerCase('sv-SE').includes(search),
    load: async (after, limit) => {
      let query = supabase.from('supplier_switch_requests').select('*', { count: 'exact' })
        .order('created_at', { ascending: false, nullsFirst: false }).order('id', { ascending: false }).limit(limit)
      if (input.companyId) query = query.eq('company_id', input.companyId)
      if (input.status && input.status !== 'all') query = query.eq('status', input.status)
      if (input.requestType && input.requestType !== 'all') query = query.eq('request_type', input.requestType)
      if (after?.createdAt) query = query.or(`created_at.lt.${after.createdAt},and(created_at.eq.${after.createdAt},id.lt.${after.id}),created_at.is.null`)
      else if (after) query = query.is('created_at', null).lt('id', after.id)
      const { data, count, error } = await query
      if (error) throw error
      if (!Array.isArray(data) || !Number.isInteger(count)) throw new InvalidReadModelResponseError()
      for (const row of data) {
        if (!row || typeof row.company_id !== 'string' || !row.company_id
          || ['customer_id', 'site_id', 'status', 'request_type'].some(field => typeof row[field] !== 'string' || !row[field])
          || (row.metering_point_id !== null && (typeof row.metering_point_id !== 'string' || !row.metering_point_id))
          || (input.companyId !== null && row.company_id !== input.companyId)
          || (input.status && input.status !== 'all' && row.status !== input.status)
          || (input.requestType && input.requestType !== 'all' && row.request_type !== input.requestType)) throw new InvalidReadModelResponseError()
      }
      if (search && data.length) {
        const customerIds = [...new Set(data.map(row => row.customer_id as string))]
        let customersQuery = supabase.from('customers').select('id,company_id,full_name,first_name,last_name,company_name,customer_number', { count: 'exact' })
          .in('id', customerIds).limit(customerIds.length)
        if (input.companyId) customersQuery = customersQuery.eq('company_id', input.companyId)
        const customers = await customersQuery
        if (customers.error) throw customers.error
        if (!Array.isArray(customers.data) || customers.count !== customers.data.length) throw new InvalidReadModelResponseError()
        for (const customer of customers.data) {
          if (!customer || !data.some(row => row.customer_id === customer.id && row.company_id === customer.company_id)) throw new InvalidReadModelResponseError()
          customerLabels.set(customer.id, [customer.full_name, customer.first_name, customer.last_name, customer.company_name, customer.customer_number].filter(Boolean).join(' '))
        }
        const missing = customerIds.filter(id => !customerLabels.has(id))
        if (missing.length) {
          // The row policies hide a protected customer. The request stays in the list but no name finds it.
          const hidden = await protectedCustomerIds(input.companyId)
          if (missing.some(id => !hidden.has(id))) throw new InvalidReadModelResponseError()
          for (const id of missing) customerLabels.set(id, '')
        }
      }
      return { rows: data as SupplierSwitchCandidate[], count: count as number }
    },
  })
}

export async function listAllSupplierSwitchRequests(
  supabase: SupabaseClient,
  options: {
    status?: string | null;
    requestType?: string | null;
    query?: string | null;
    companyId?: string | null;
    limit?: number;
  } = {},
): Promise<SupplierSwitchRequestRow[]> {
  let requestQuery = supabase
    .from("supplier_switch_requests")
    .select("*")
    .order("created_at", { ascending: false });

  if (options.status && options.status !== "all") {
    requestQuery = requestQuery.eq("status", options.status);
  }

  if (options.requestType && options.requestType !== "all") {
    requestQuery = requestQuery.eq("request_type", options.requestType);
  }

  if (options.companyId) {
    requestQuery = requestQuery.eq("company_id", options.companyId);
  }

  const { data, error } = await requestQuery.limit(options.limit ?? 200);

  if (error) throw error;

  let requests = (data ?? []) as SupplierSwitchRequestRow[];
  const normalizedQuery = (options.query ?? "").trim().toLowerCase();

  if (!normalizedQuery) {
    return requests;
  }

  requests = requests.filter((request) => {
    const haystack = [
      request.id,
      request.customer_id,
      request.site_id,
      request.metering_point_id,
      request.request_type,
      request.status,
      request.current_supplier_name,
      request.incoming_supplier_name,
      request.external_reference,
      request.failure_reason,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return haystack.includes(normalizedQuery);
  });

  return requests;
}

const switchBusinessEventFields =
  "id,company_id,switch_request_id,event_type,event_status,message,payload,archived_at,archived_by,archive_reason,created_at,created_by,metadata,updated_at";

export async function listSupplierSwitchEventsByRequestIds(
  supabase: SupabaseClient,
  requestIds: string[],
  options: { companyId?: string | null; limit?: number } = {},
): Promise<SupplierSwitchEventRow[]> {
  if (requestIds.length === 0) return [];

  let query = supabase
    .from("gridex_supplier_switch_business_events_v")
    .select(switchBusinessEventFields)
    .in("switch_request_id", requestIds)
    .eq("include_active_business_history", true)
    .is("archived_at", null);

  if (options.companyId) {
    query = query.eq("company_id", options.companyId);
  }

  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(options.limit ?? 100);

  if (error) throw error;
  return (data ?? []) as SupplierSwitchEventRow[];
}

export async function listRecentSupplierSwitchEvents(
  supabase: SupabaseClient,
  limit = 50,
): Promise<SupplierSwitchEventRow[]> {
  const { data, error } = await supabase
    .from("gridex_supplier_switch_business_events_v")
    .select(switchBusinessEventFields)
    .eq("include_active_business_history", true)
    .is("archived_at", null)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);

  if (error) throw error;
  return (data ?? []) as SupplierSwitchEventRow[];
}

export async function findExistingOpenTask(
  supabase: SupabaseClient,
  params: {
    customerId: string;
    siteId: string;
    taskType: string;
    companyId?: string;
  },
): Promise<CustomerOperationTaskRow | null> {
  let query = supabase
    .from("customer_operation_tasks")
    .select("*")
    .eq("customer_id", params.customerId)
    .eq("site_id", params.siteId)
    .eq("task_type", params.taskType)
    .in("status", ["open", "in_progress", "blocked"]);
  if (params.companyId) query = query.eq("company_id", params.companyId);

  const { data, error } = await query.order("created_at", { ascending: false }).limit(1).maybeSingle();

  if (error) throw error;
  return (data as CustomerOperationTaskRow | null) ?? null;
}

/**
 * Tasks that only say that customer data is missing; complete data settles them.
 * Every other task (possible duplicate, facility takeover, an answer from the
 * grid owner, an invoice) waits for staff and is never closed by readiness.
 */
const TASKS_SETTLED_BY_READINESS = new Set<string>([
  "power_of_attorney_missing", "power_of_attorney_not_signed", "metering_point_missing", "meter_point_id_missing",
  "grid_owner_missing", "grid_area_missing", "price_area_missing", "current_supplier_missing", "supply_start_type_unclear",
  "move_in_date_missing", "missing_facility_id", "missing_grid_owner", "missing_authorization", "customer_intake_missing_data",
]);

export async function syncOperationTasksFromReadiness(
  supabase: SupabaseClient,
  readiness: SwitchReadinessResult,
  requestedCompanyId?: string,
): Promise<void> {
  const actorId = await getActorId(supabase);
  // The task belongs to the company of the site: without it the database refuses a new task from company staff.
  const companyId = requestedCompanyId
    ?? (await findCustomerSiteById(supabase, readiness.siteId))?.company_id
    ?? undefined;
  const activeTaskTypes = new Set<string>(
    readiness.issues.map((issue) => issue.taskType),
  );

  for (const issue of readiness.issues) {
    const existing = await findExistingOpenTask(supabase, {
      customerId: readiness.customerId,
      siteId: readiness.siteId,
      taskType: issue.taskType,
      companyId,
    });

    if (existing) {
      continue;
    }

    const { error } = await supabase.from("customer_operation_tasks").insert({
      ...(companyId ? { company_id: companyId } : {}),
      customer_id: readiness.customerId,
      site_id: readiness.siteId,
      metering_point_id: readiness.candidateMeteringPointId,
      task_type: issue.taskType,
      status: issue.priority === "critical" ? "blocked" : "open",
      priority: issue.priority,
      title: issue.title,
      description: issue.description,
      metadata: {
        readinessCode: issue.code,
      },
      created_by: actorId,
      updated_by: actorId,
    });

    if (error) throw error;
  }

  let openTasksQuery = supabase
    .from("customer_operation_tasks")
    .select("*")
    .eq("customer_id", readiness.customerId)
    .eq("site_id", readiness.siteId)
    .in("status", ["open", "in_progress", "blocked"]);
  if (companyId) openTasksQuery = openTasksQuery.eq("company_id", companyId);

  const { data: existingOpenTasks, error: fetchOpenTasksError } = await openTasksQuery;
  if (fetchOpenTasksError) throw fetchOpenTasksError;

  const tasks = (existingOpenTasks ?? []) as CustomerOperationTaskRow[];
  if (companyId && readiness.isReady) await closeAnsweredApplicationReviews({ companyId, readiness, tasks, actorUserId: actorId });

  for (const task of tasks) {
    if (activeTaskTypes.has(task.task_type) || !TASKS_SETTLED_BY_READINESS.has(task.task_type)) {
      continue;
    }

    let update = supabase
      .from("customer_operation_tasks")
      .update({
        status: "done",
        resolved_at: new Date().toISOString(),
        updated_by: actorId,
      })
      .eq("id", task.id);
    if (companyId) update = update.eq("company_id", companyId);

    const { error } = await update;
    if (error) throw error;
  }
}

export async function syncCustomerOperationsForSite(
  supabase: SupabaseClient,
  params: {
    customerId: string;
    siteId: string;
    companyId?: string;
  },
): Promise<SwitchReadinessResult> {
  const site = await findCustomerSiteById(supabase, params.siteId);

  if (!site || site.customer_id !== params.customerId || (params.companyId && site.company_id !== params.companyId)) {
    throw new Error("Kunde inte hitta anläggningen för operations-sync");
  }

  const [meteringPoints, powersOfAttorney] = await Promise.all([
    listMeteringPointsForSite(supabase, params.siteId),
    listPowersOfAttorneyByCustomerId(supabase, params.customerId),
  ]);

  const readiness = evaluateSiteSwitchReadiness({
    site,
    meteringPoints,
    powersOfAttorney,
    requireSupplyStartType: true,
  });

  await syncOperationTasksFromReadiness(supabase, readiness, params.companyId ?? site.company_id ?? undefined);
  return readiness;
}

export async function syncCustomerOperationsForCustomer(
  supabase: SupabaseClient,
  customerId: string,
): Promise<{
  siteCount: number;
  readyCount: number;
  blockedCount: number;
  results: SwitchReadinessResult[];
}> {
  const { data, error } = await supabase
    .from("customer_sites")
    .select("*")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false });

  if (error) throw error;

  const sites = (data ?? []) as CustomerSiteRow[];
  const results: SwitchReadinessResult[] = [];

  for (const site of sites) {
    const readiness = await syncCustomerOperationsForSite(supabase, {
      customerId,
      siteId: site.id,
    });

    results.push(readiness);
  }

  return {
    siteCount: sites.length,
    readyCount: results.filter((row) => row.isReady).length,
    blockedCount: results.filter((row) => !row.isReady).length,
    results,
  };
}

export async function canWriteOperationTaskCompany(supabase: SupabaseClient, companyId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("gridex_can_write_company", { p_company_id: companyId });
  if (error) throw error;
  return data === true;
}

export async function updateOperationTaskStatus(
  supabase: SupabaseClient,
  params: {
    taskId: string;
    companyId: string;
    status: CustomerOperationTaskStatus;
  },
): Promise<CustomerOperationTaskRow> {
  const actorId = await getActorId(supabase);

  const updatePayload: {
    status: CustomerOperationTaskStatus;
    updated_by: string | null;
    resolved_at?: string | null;
  } = {
    status: params.status,
    updated_by: actorId,
  };

  if (params.status === "done") {
    updatePayload.resolved_at = new Date().toISOString();
  } else {
    updatePayload.resolved_at = null;
  }

  const { data, error } = await supabase
    .from("customer_operation_tasks")
    .update(updatePayload)
    .eq("id", params.taskId)
    .eq("company_id", params.companyId)
    .select("*")
    .single();

  if (isWithdrawalDecisionRequiredError(error)) throw new Error(WITHDRAWAL_FOLLOWUP_DONE_MESSAGE);
  if (error) throw error;
  return data as CustomerOperationTaskRow;
}

export async function findCustomerSiteById(
  supabase: SupabaseClient,
  siteId: string,
): Promise<CustomerSiteRow | null> {
  const { data, error } = await supabase
    .from("customer_sites")
    .select("*")
    .eq("id", siteId)
    .maybeSingle();

  if (error) throw error;
  return (data as CustomerSiteRow | null) ?? null;
}

export async function listMeteringPointsForSite(
  supabase: SupabaseClient,
  siteId: string,
): Promise<MeteringPointRow[]> {
  const { data, error } = await supabase
    .from("metering_points")
    .select("*")
    .eq("site_id", siteId)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []) as MeteringPointRow[];
}

export async function findOpenSupplierSwitchRequestForSite(
  supabase: SupabaseClient,
  params: {
    customerId: string;
    siteId: string;
    companyId?: string | null;
  },
): Promise<SupplierSwitchRequestRow | null> {
  let query = supabase
    .from("supplier_switch_requests")
    .select("*")
    .eq("customer_id", params.customerId)
    .eq("site_id", params.siteId)
    .in("status", OPEN_SUPPLIER_SWITCH_STATUSES)
    .order("created_at", { ascending: false })
    .limit(1);

  if (params.companyId) {
    query = query.eq("company_id", params.companyId);
  }

  const { data, error } = await query.maybeSingle();

  if (error) throw error;
  return (data as SupplierSwitchRequestRow | null) ?? null;
}

export async function createSupplierSwitchRequest(
  supabase: SupabaseClient,
  params: {
    readiness: SwitchReadinessResult;
    site: CustomerSiteRow;
    meteringPoint: MeteringPointRow;
    requestType: SupplierSwitchRequestType;
    requestedStartDate: string | null;
    authorizationDocumentId?: string | null;
    automationOrigin?: string | null;
    automationKey?: string | null;
    companyId?: string | null;
    contractId?: string | null;
    externalReference?: string | null;
    metadata?: Record<string, unknown> | null;
    initialStatus?: SupplierSwitchRequestStatus;
    businessBlockers?: Array<{ code: string; message: string }>;
    lifecycleBlocked?: boolean;
    lifecycleBlockSource?: string | null;
  },
): Promise<SupplierSwitchRequestRow> {
  const actorId = await getActorId(supabase);

  const switchCompanyId =
    params.companyId ??
    params.site.company_id ??
    params.meteringPoint.company_id ??
    null;
  const contractId = params.contractId ?? (switchCompanyId
    ? await soleSignedContractId(supabase, { companyId: switchCompanyId, customerId: params.readiness.customerId, siteId: params.site.id })
    : null);

  // N7: the fence for every entry, also an uploaded document: a customer the
  // company already supplies here is never switched from the company to itself.
  if (switchCompanyId && await findOngoingOwnSupply({
    companyId: switchCompanyId, customerId: params.readiness.customerId, siteId: params.site.id,
    contractId, meteringPointId: params.meteringPoint.id,
  })) throw new Error(ONGOING_SUPPLY_MESSAGE);

  await assertNoActiveSwitchLifecycleBlock(supabase, {
    companyId: switchCompanyId,
    customerId: params.readiness.customerId,
    siteId: params.site.id,
    meteringPointId: params.meteringPoint.id,
    contractId,
  });

  // F-9: the incoming supplier on a switch to us is the operating tenant, never a
  // platform-wide default. The previous "Gridex" literal attributed every tenant's
  // switch to one company.
  if (!switchCompanyId) {
    throw new Error(
      "Bolag saknas för leverantörsbytet och den egna leverantören kan därför inte avgöras.",
    );
  }

  const ownSupplierLookup = await resolveOwnElectricitySupplier(
    supabase,
    switchCompanyId,
  );
  const ownSupplier = ownSupplierLookup.supplier
    ?? await registerOwnElectricitySupplierFromCompany(supabase, switchCompanyId);

  if (!ownSupplier?.name) {
    throw new Error(
      "Bolaget saknar en registrerad egen elhandlare. Markera bolagets leverantör som den egna innan ett byte till oss skapas.",
    );
  }

  const incomingSupplierName = ownSupplier.name;
  const incomingSupplierOrgNumber = ownSupplier.org_number ?? null;

  // Compute the earliest legally/market-valid start date from notice period,
  // contract end and move-in date. We honor a provided requested date but fill
  // it in when missing, and always record the calculation for audit/review.
  const resolvedPolicyCompanyId = params.companyId ?? params.site.company_id ?? params.meteringPoint.company_id ?? null;
  if (!resolvedPolicyCompanyId) throw new Error("supplier_switch_company_missing");
  const switchPolicy = await loadSupplierSwitchPolicy(resolvedPolicyCompanyId, "production");
  const isMove = params.requestType === "move_in" || params.requestType === "move_out_takeover";
  let switchSite = params.site;
  let supplierStartFloor: string | null = null;
  let manualSupplierTerms: Record<string, unknown> | null = null;
  let confirmedEarliestStart = false;
  // The current supplier's dates are information only (EU 2026/855 bilaga
  // tabell III.1 steg 1.2–1.4). A failed lookup is logged and shown to staff;
  // it never stops creating the switch.
  const currentSupplierInformationUnavailable: string[] = [];
  if (!isMove) {
    // A queued job can hold a site snapshot from before the supplier reply.
    // Reload its exact ownership scope before calculating or recording terms.
    const { data: currentSite, error: siteError } = await supabase.from("customer_sites")
      .select("*")
      .eq("id", params.site.id)
      .eq("company_id", switchCompanyId)
      .eq("customer_id", params.readiness.customerId)
      .maybeSingle();
    if (siteError) throw siteError;
    if (!currentSite || currentSite.id !== params.site.id || currentSite.company_id !== switchCompanyId
      || currentSite.customer_id !== params.readiness.customerId
      || params.site.customer_id !== params.readiness.customerId || params.readiness.siteId !== params.site.id
      || (params.site.company_id && params.site.company_id !== switchCompanyId)
      || (params.meteringPoint.company_id && params.meteringPoint.company_id !== switchCompanyId)
      || params.meteringPoint.site_id !== params.site.id
      || (params.meteringPoint.customer_id && params.meteringPoint.customer_id !== params.readiness.customerId)) {
      throw new Error("supplier_switch_site_scope_mismatch");
    }
    switchSite = currentSite as CustomerSiteRow;
    // The caller's scoped RLS read above must succeed before private server
    // proofs run. These read-only helpers remain service-only; canonical switch
    // creation below still uses the caller's client and authorization.
    const { data: verifiedFloor, error: proofError } = await supabaseService.rpc("gridex_manual_supplier_start_floor_v1", {
      p_company_id: switchCompanyId,
      p_customer_id: params.readiness.customerId,
      p_site_id: params.site.id,
    });
    if (proofError) {
      console.warn("[supplier-switch-create] current supplier date lookup failed", proofError.code ?? "unknown");
      currentSupplierInformationUnavailable.push("supplier_start_floor_unavailable");
    } else if (verifiedFloor !== null) {
      try { supplierStartFloor = strictIsoDate(verifiedFloor, "supplier_start_floor"); }
      catch { currentSupplierInformationUnavailable.push("supplier_start_floor_invalid"); }
    }

    const record = (value: unknown): Record<string, unknown> | null =>
      value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
    const snapshot = record(record(currentSite.metadata)?.manual_supplier_terms);
    const terms = record(snapshot?.terms);
    if (supplierStartFloor && snapshot?.version === 1 && terms
      && snapshot.companyId === switchCompanyId && snapshot.customerId === params.readiness.customerId && snapshot.siteId === params.site.id
      && typeof snapshot.inboundId === "string" && /^[0-9a-f-]{36}$/i.test(snapshot.inboundId)
      && typeof snapshot.requestId === "string" && /^[0-9a-f-]{36}$/i.test(snapshot.requestId)
      && typeof snapshot.sourceHash === "string" && /^[0-9a-f]{64}$/i.test(snapshot.sourceHash)
      && typeof snapshot.receivedAt === "string" && Number.isFinite(Date.parse(snapshot.receivedAt))) {
      try {
        const earliest = terms.earliestStartDate == null ? null : strictIsoDate(terms.earliestStartDate);
        const effective = terms.effectiveStartDate == null ? null : strictIsoDate(terms.effectiveStartDate);
        const snapshotFloor = earliest && effective ? (earliest > effective ? earliest : effective) : earliest ?? effective;
        if (snapshotFloor === supplierStartFloor) {
          manualSupplierTerms = snapshot;
          confirmedEarliestStart = earliest !== null && switchSite.current_supplier_response_status === "free_to_switch";
        }
      } catch {
        // Keep the authoritative floor and conservative notice on malformed or
        // concurrently replaced metadata; never waive a notice by guessing.
      }
    }
    if (confirmedEarliestStart && manualSupplierTerms) {
      // A date proof does not prove that an editable site snapshot contained an
      // explicit earliest start. Bind the entire snapshot to the applied reply
      // before allowing it to remove the otherwise conservative notice floor.
      const { data: snapshotVerified, error: snapshotError } = await supabaseService.rpc("gridex_manual_supplier_terms_verified_v1", {
        p_company_id: switchCompanyId,
        p_customer_id: params.readiness.customerId,
        p_site_id: params.site.id,
        p_snapshot: manualSupplierTerms,
      });
      if (snapshotError) {
        console.warn("[supplier-switch-create] current supplier terms proof failed", snapshotError.code ?? "unknown");
        currentSupplierInformationUnavailable.push("supplier_terms_proof_unavailable");
      }
      confirmedEarliestStart = !snapshotError && snapshotVerified === true;
      if (!confirmedEarliestStart) manualSupplierTerms = null;
    }
  }
  // Owner decision 2026-12-19 (samlad åtgärdsplan 8.1): without an explicit
  // early-start request at signing, supply to a consumer or sole trader starts
  // no earlier than the day after the withdrawal period. Every creator of a
  // switch request passes here, so the start is moved, never refused, and the
  // reason is stored. Unreadable facts never give an earlier start: the request
  // is created on hold (a managed blocker the next reconcile releases).
  const withdrawalFloor = await resolveSupplyStartWithdrawalFloor({
    companyId: switchCompanyId,
    customerId: params.readiness.customerId,
    siteId: params.site.id,
    contractId,
  });
  // Another customer's supply at the point: its confirmed end is a floor, so the
  // switch can be sent in advance and never overlaps. Without one it is held.
  const otherCustomer = await supplyStartAfterOtherCustomer({
    companyId: switchCompanyId, customerId: params.readiness.customerId, meteringPointId: params.meteringPoint.id,
  });
  const startDateCalculation = calculateEarliestSwitchStartDate({
    requestType: params.requestType,
    requestedStartDate: params.requestedStartDate,
    noticePeriod: confirmedEarliestStart ? null : switchSite.current_supplier_notice_period ?? null,
    contractEndDate: switchSite.current_supplier_contract_end_date ?? null,
    earliestSupplierStartDate: supplierStartFloor,
    moveInDate: switchSite.move_in_date ?? null,
    marketLeadDays: switchPolicy.marketLeadDays,
    withdrawalEarliestStartDate: withdrawalFloor.earliestStartDay,
    previousCustomerEarliestStartDate: otherCustomer.earliestStartDate,
  });
  const effectiveRequestedStartDate = startDateCalculation.effectiveStartDate;
  const supplyStartWithdrawalHold = supplyStartWithdrawalEvidence({
    floor: withdrawalFloor,
    requestedStartDate: params.requestedStartDate,
    effectiveStartDate: effectiveRequestedStartDate,
  });

  // The authorization chain must not be dropped at switch creation: when the
  // caller does not pass an authorization document explicitly, resolve it from
  // the POA so supplier_switch_requests.authorization_document_id and the
  // downstream outbound/intent chain always carry the legal reference.
  const resolvedCompanyId =
    params.companyId ??
    params.site.company_id ??
    params.meteringPoint.company_id ??
    null;
  let authorizationDocumentId = params.authorizationDocumentId ?? null;
  if (!authorizationDocumentId && params.readiness.latestPowerOfAttorneyId && resolvedCompanyId) {
    authorizationDocumentId = await resolveAuthorizationDocumentIdForPowerOfAttorney({
      companyId: resolvedCompanyId,
      powerOfAttorneyId: params.readiness.latestPowerOfAttorneyId,
    }).catch(() => null);
  }

  const businessBlockers = [...(params.businessBlockers ?? [])];
  if (withdrawalFloor.unavailable && !businessBlockers.some((blocker) => blocker.code === SUPPLY_START_WITHDRAWAL_CHECK_UNAVAILABLE)) {
    businessBlockers.push({ code: SUPPLY_START_WITHDRAWAL_CHECK_UNAVAILABLE, message: withdrawalFloor.reason });
  }
  if (otherCustomer.blocked && !businessBlockers.some((blocker) => blocker.code === FACILITY_WAITING_CODE)) {
    businessBlockers.push({ code: FACILITY_WAITING_CODE, message: FACILITY_START_REVIEW_MESSAGE });
  }
  const primaryBusinessBlocker = businessBlockers[0] ?? null;
  const initialStatus: SupplierSwitchRequestStatus = withdrawalFloor.unavailable || otherCustomer.blocked
    ? "manual_followup_required"
    : params.initialStatus ?? (primaryBusinessBlocker ? "manual_followup_required" : "queued");

  const insertPayload = {
    customer_id: params.readiness.customerId,
    contract_id: contractId,
    customer_contract_id: contractId,
    site_id: params.site.id,
    // Keep the legacy alias column coherent: several read paths (e.g. the
    // customer intake orchestrator's open-switch detection) filter on
    // customer_site_id, which ediel_rules.sql backfilled from site_id.
    customer_site_id: params.site.id,
    metering_point_id: params.meteringPoint.id,
    power_of_attorney_id: params.readiness.latestPowerOfAttorneyId,
    authorization_document_id: authorizationDocumentId,
    request_type: params.requestType,
    status: initialStatus,
    requested_start_date: effectiveRequestedStartDate,
    current_supplier_id: switchSite.current_supplier_id ?? null,
    current_supplier_name: switchSite.current_supplier_name,
    current_supplier_org_number: switchSite.current_supplier_org_number,
    current_supplier_ediel_id: switchSite.current_supplier_ediel_id ?? null,
    current_supplier_unknown: Boolean(switchSite.current_supplier_unknown),
    current_supplier_contract_status: switchSite.current_supplier_contract_status ?? null,
    current_supplier_contract_end_date: switchSite.current_supplier_contract_end_date ?? null,
    current_supplier_notice_period: switchSite.current_supplier_notice_period ?? null,
    current_supplier_termination_fee: switchSite.current_supplier_termination_fee ?? null,
    current_supplier_response_status: switchSite.current_supplier_response_status ?? null,
    incoming_supplier_name: incomingSupplierName,
    incoming_supplier_org_number: incomingSupplierOrgNumber,
    grid_owner_id:
      params.meteringPoint.grid_owner_id ?? params.site.grid_owner_id ?? null,
    price_area_code:
      params.meteringPoint.price_area_code ??
      params.site.price_area_code ??
      null,
    validation_snapshot: {
      isReady: params.readiness.isReady,
      issues: params.readiness.issues,
      candidateMeteringPointId: params.readiness.candidateMeteringPointId,
      latestPowerOfAttorneyId: params.readiness.latestPowerOfAttorneyId,
      ownSupplierResolution: ownSupplierLookup.resolution,
      currentSupplier: {
        id: switchSite.current_supplier_id ?? null,
        name: switchSite.current_supplier_name ?? null,
        orgNumber: switchSite.current_supplier_org_number ?? null,
        edielId: switchSite.current_supplier_ediel_id ?? null,
        unknown: Boolean(switchSite.current_supplier_unknown),
        contractStatus: switchSite.current_supplier_contract_status ?? null,
        contractEndDate: switchSite.current_supplier_contract_end_date ?? null,
        noticePeriod: switchSite.current_supplier_notice_period ?? null,
        terminationFee: switchSite.current_supplier_termination_fee ?? null,
        responseStatus: switchSite.current_supplier_response_status ?? null,
      },
      manualSupplierTerms,
      startDateCalculation,
      supplyStartWithdrawalHold,
      currentSupplierInformationUnavailable,
      businessBlockers,
    },
    lifecycle_blocked: withdrawalFloor.unavailable || otherCustomer.blocked || (params.lifecycleBlocked ?? Boolean(primaryBusinessBlocker)),
    lifecycle_block_source: params.lifecycleBlockSource ?? primaryBusinessBlocker?.code ?? null,
    automation_origin: params.automationOrigin ?? null,
    automation_key: params.automationKey ?? null,
    external_reference: params.externalReference ?? null,
    metadata: {
      ...(params.metadata ?? {}),
      supplier_switch_blockers: businessBlockers,
      pending_review_reason: primaryBusinessBlocker?.code ?? null,
      supply_start_withdrawal_hold: supplyStartWithdrawalHold,
    },
    created_by: actorId,
    updated_by: actorId,
    company_id: params.companyId ?? null,
  };

  // Request and its "created" event are written in one transaction.
  const switchRpcCompanyId = params.companyId ?? switchCompanyId;
  const { data: created, error } = await supabase.rpc("gridex_create_supplier_switch_v1", {
    p_company_id: switchRpcCompanyId,
    p_request: insertPayload,
    p_event: {
      event_type: "created",
      event_status: "success",
      message: primaryBusinessBlocker
      ? `Switchärende skapat men väntar på komplettering: ${primaryBusinessBlocker.message}.`
      : "Switchärende skapat och köat för vidare handläggning.",
      payload: {
      requestType: params.requestType,
      requestedStartDate: params.requestedStartDate,
      effectiveStartDate: effectiveRequestedStartDate,
      supplyStartWithdrawalHold,
      incomingSupplierName,
      incomingSupplierOrgNumber,
      ownSupplierResolution: ownSupplierLookup.resolution,
      businessBlockers,
    },
      created_by: actorId,
    },
  });

  if (error) throw error;

  const request = (created as { request: SupplierSwitchRequestRow }).request;

  if (currentSupplierInformationUnavailable.length > 0 && request?.id) {
    const { emitCustomerOperationEvent } = await import("@/lib/customers/customerOperationEvents");
    await emitCustomerOperationEvent({
      companyId: switchRpcCompanyId,
      customerId: params.readiness.customerId,
      eventType: "supplier_switch.current_supplier_information_unavailable",
      title: "Uppgifter om kundens nuvarande avtal saknas",
      message: "Uppgifterna från nuvarande leverantör kunde inte läsas. Leverantörsbytet är skapat ändå. Kontrollera uppgifterna och informera kunden.",
      customerSiteId: params.site.id,
      meteringPointId: params.meteringPoint.id,
      status: "in_progress",
      severity: "info",
      actionRequired: true,
      source: "supplier_switch_create",
      payload: { supplier_switch_request_id: request.id, reasons: currentSupplierInformationUnavailable },
      idempotencyKey: `supplier_switch.current_supplier_information_unavailable:${switchRpcCompanyId}:${request.id}`,
    });
  }

  return request;
}

export async function updateSupplierSwitchValidationSnapshot(
  supabase: SupabaseClient,
  params: {
    requestId: string;
    validationSnapshot: Record<string, unknown>;
  },
): Promise<SupplierSwitchRequestRow> {
  const actorId = await getActorId(supabase);

  const { data, error } = await supabase
    .from("supplier_switch_requests")
    .update({
      validation_snapshot: params.validationSnapshot,
      updated_by: actorId,
    })
    .eq("id", params.requestId)
    .select("*")
    .single();

  if (error) throw error;

  return data as SupplierSwitchRequestRow;
}

export type SupplierSwitchEventInput = {
  eventType: string;
  eventStatus: string;
  message?: string | null;
  payload?: Record<string, unknown>;
};

export async function updateSupplierSwitchRequestStatus(
  supabase: SupabaseClient,
  params: {
    requestId: string;
    status: SupplierSwitchRequestStatus;
    failureReason?: string | null;
    externalReference?: string | null;
    // Replaces the default "status_updated" event; written in the same transaction.
    event?: SupplierSwitchEventInput;
  },
): Promise<SupplierSwitchRequestRow> {
  const actorId = await getActorId(supabase);
  const nowIso = new Date().toISOString();

  const current = await getSupplierSwitchRequestById(supabase, params.requestId);
  if (!current?.company_id) {
    throw new Error("Switchärendet hittades inte för bolaget.");
  }

  const patch: Record<string, unknown> = {
    status: params.status,
    updated_by: actorId,
    failure_reason: params.failureReason ?? null,
    external_reference: params.externalReference ?? null,
  };
  if (params.status === "submitted") patch.submitted_at = nowIso;
  if (params.status === "completed") patch.completed_at = nowIso;
  if (params.status === "failed" || params.status === "rejected") patch.failed_at = nowIso;

  const event = params.event ?? {
    eventType: "status_updated",
    eventStatus: params.status,
    message:
      params.status === "failed" || params.status === "rejected"
        ? (params.failureReason ?? "Status uppdaterad med felorsak.")
        : `Switchärende uppdaterat till status ${params.status}.`,
    payload: {
      status: params.status,
      externalReference: params.externalReference ?? null,
      failureReason: params.failureReason ?? null,
    },
  };

  const { data, error } = await supabase.rpc("gridex_transition_supplier_switch_v1", {
    p_company_id: current.company_id,
    p_request_id: params.requestId,
    p_patch: patch,
    p_event: {
      event_type: event.eventType,
      event_status: event.eventStatus,
      message: event.message ?? null,
      payload: event.payload ?? {},
      created_by: actorId,
    },
  });

  if (error) throw error;
  return (data as { request: SupplierSwitchRequestRow }).request;
}

type ArchivedSupplierSwitchEventRow = SupplierSwitchEventRow & { company_id: string | null }

export async function archiveSupplierSwitchEvent(
  supabase: SupabaseClient,
  params: {
    eventId: string;
    actorUserId: string;
    reason?: string | null;
  },
): Promise<ArchivedSupplierSwitchEventRow> {
  const { data, error } = await supabase
    .from("supplier_switch_events")
    .update({
      archived_at: new Date().toISOString(),
      archived_by: params.actorUserId,
      archive_reason:
        params.reason?.trim() || "Arkiverad från operationsöversikten.",
    })
    .eq("id", params.eventId)
    .select("*")
    .single();

  if (error) throw error;
  return data as ArchivedSupplierSwitchEventRow;
}

export async function createSupplierSwitchEvent(
  supabase: SupabaseClient,
  params: {
    switchRequestId: string;
    eventType: string;
    eventStatus: string;
    message?: string | null;
    payload?: Record<string, unknown>;
    companyId?: string | null;
  },
): Promise<SupplierSwitchEventRow> {
  const actorId = await getActorId(supabase);

  const { data, error } = await supabase
    .from("supplier_switch_events")
    .insert({
      switch_request_id: params.switchRequestId,
      event_type: params.eventType,
      event_status: params.eventStatus,
      message: params.message ?? null,
      payload: params.payload ?? {},
      company_id: params.companyId ?? null,
      created_by: actorId,
    })
    .select("*")
    .single();

  if (error) throw error;
  return data as SupplierSwitchEventRow;
}

export async function finalizeSupplierSwitchExecution(
  supabase: SupabaseClient,
  params: {
    requestId: string;
    actorUserId: string;
    executionSource:
      | "manual_admin"
      | "automation_sweep"
      | "bulk_admin_ready_queue";
    executionNotes?: string | null;
    authorizeTargetCompany?: (companyId: string | null) => Promise<void>;
  },
): Promise<{
  alreadyCompleted: boolean;
  requestBefore: SupplierSwitchRequestRow;
  request: SupplierSwitchRequestRow;
  siteBefore: CustomerSiteRow;
  siteAfter: CustomerSiteRow;
  meteringPointBefore: MeteringPointRow | null;
  meteringPointAfter: MeteringPointRow | null;
}> {
  const requestBefore = await getSupplierSwitchRequestById(
    supabase,
    params.requestId,
  );

  if (!requestBefore) {
    throw new Error("Switchärendet hittades inte");
  }

  await params.authorizeTargetCompany?.(requestBefore.company_id ?? null);

  const siteBefore = await findCustomerSiteById(
    supabase,
    requestBefore.site_id,
  );

  if (!siteBefore) {
    throw new Error("Anläggningen för switchärendet hittades inte");
  }

  const pointQuery = requestBefore.metering_point_id
    ? await supabase
        .from("metering_points")
        .select("*")
        .eq("id", requestBefore.metering_point_id)
        .maybeSingle()
    : null;

  if (pointQuery?.error) {
    throw pointQuery.error;
  }

  const meteringPointBefore =
    (pointQuery?.data as MeteringPointRow | null | undefined) ?? null;

  if (requestBefore.status === "completed") {
    return {
      alreadyCompleted: true,
      requestBefore,
      request: requestBefore,
      siteBefore,
      siteAfter: siteBefore,
      meteringPointBefore,
      meteringPointAfter: meteringPointBefore,
    };
  }

  if (requestBefore.status !== "accepted") {
    throw new Error(
      "Switchärendet måste vara accepted efter inbound PRODAT Z04 innan det kan slutföras",
    );
  }

  const activationReadiness = getSupplierSwitchActivationReadiness(requestBefore);
  if (!activationReadiness.ready) {
    throw new Error(`supplier_switch_activation_blocked:${activationReadiness.code}:${activationReadiness.reason}`);
  }

  // Site, metering point, completed request and event in one transaction.
  const { data: finalized, error: finalizeError } = await supabase.rpc(
    "gridex_finalize_supplier_switch_v1",
    {
      p_company_id: requestBefore.company_id,
      p_request_id: requestBefore.id,
      p_actor_user_id: params.actorUserId,
      p_event: {
        event_type: "execution_completed",
        event_status: "completed",
        message:
          params.executionSource === "automation_sweep"
            ? "Leveransen aktiverades automatiskt efter inbound PRODAT Z04 och uppnått startdatum."
            : params.executionSource === "bulk_admin_ready_queue"
              ? "Switchen slutfördes från bulk-kön för ready-to-execute."
              : "Switchen slutfördes manuellt från operations.",
        payload: {
          executionSource: params.executionSource,
          executionNotes: params.executionNotes ?? null,
          previousSupplierName: requestBefore.current_supplier_name,
          newSupplierName: requestBefore.incoming_supplier_name,
        },
      },
    },
  );
  if (finalizeError) throw finalizeError;

  const result = finalized as {
    already_completed?: boolean;
    request: SupplierSwitchRequestRow;
    site_after?: CustomerSiteRow;
    metering_point_after?: MeteringPointRow | null;
  };
  const request = result.request;
  const siteAfter = result.site_after ?? siteBefore;
  const meteringPointAfter = result.metering_point_after ?? meteringPointBefore;

  return {
    alreadyCompleted: result.already_completed === true,
    requestBefore,
    request,
    siteBefore,
    siteAfter,
    meteringPointBefore,
    meteringPointAfter,
  };
}
