// Extracted from db.ts; keep public imports on the facade module.
import type { SupabaseClient } from "@supabase/supabase-js"
import { supabaseService } from '@/lib/supabase/service'
import { mintPublicResourceReference } from '@/lib/supabase/publicResourceReference'






import { quotedIlikeText } from '@/lib/operations/ilikePattern'
import { OPEN_SUPPLIER_SWITCH_STATUSES } from "@/lib/operations/switchLifecycleBlocks"
import { derivePowerOfAttorneyLifecycleStatus, poaStatusIsAccepted } from "@/lib/customers/poaReadiness"
import type { CustomerAuthorizationDocumentRow, CustomerBlockerRow, CustomerOperationTaskRow, PowerOfAttorneyRow, PowerOfAttorneyScope, SupplierSwitchRequestRow } from "@/lib/operations/types"

export async function getActorId(supabase: SupabaseClient): Promise<string | null> {
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return user?.id ?? null;
}

export async function resolveCustomerCompanyId(
  supabase: SupabaseClient,
  customerId: string,
  providedCompanyId?: string | null,
): Promise<string> {
  if (providedCompanyId) return providedCompanyId;

  const { data, error } = await supabase
    .from("customers")
    .select("company_id")
    .eq("id", customerId)
    .maybeSingle();

  if (error) throw error;
  const companyId = (data as { company_id?: string | null } | null)?.company_id ?? null;
  if (!companyId) {
    throw new Error("Kunden saknar bolagskoppling och kan därför inte ändras säkert.");
  }

  return companyId;
}

export function appendNote(
  existing: string | null | undefined,
  extra: string,
): string {
  const base = (existing ?? "").trim();
  if (!base) return extra;
  if (base.includes(extra)) return base;
  return `${base}\n\n${extra}`;
}

export const EMPTY_UUID = "00000000-0000-0000-0000-000000000000";

export function buildDocumentUploadIdempotencyKey(params: {
  customerId: string;
  siteId?: string | null;
  documentType: "power_of_attorney" | "complete_agreement" | "grid_invoice_suggested";
  fileChecksum: string;
}): string {
  return `cust:${params.customerId}|site:${params.siteId ?? EMPTY_UUID}|type:${params.documentType}|sha:${params.fileChecksum}`;
}

export async function createAuditLogEntry(
  supabase: SupabaseClient,
  input: {
    companyId: string;
    actorUserId?: string | null;
    entityType: string;
    entityId: string;
    action: string;
    oldValues?: unknown;
    newValues?: unknown;
    metadata?: unknown;
  },
): Promise<void> {
  if (!input.companyId?.trim()) throw new Error("Bolag krävs för revisionsloggen.");
  const actorId = input.actorUserId ?? (await getActorId(supabase));

  const { error } = await supabase.from("audit_logs").insert({
    company_id: input.companyId,
    actor_user_id: actorId,
    entity_type: input.entityType,
    entity_id: input.entityId,
    action: input.action,
    old_values: input.oldValues ?? null,
    new_values: input.newValues ?? null,
    metadata: input.metadata ?? null,
  });

  if (error) throw error;
}

export async function findExistingCustomerAuthorizationDocumentByFingerprint(
  supabase: SupabaseClient,
  params: {
    companyId?: string;
    customerId: string;
    siteId?: string | null;
    documentType: "power_of_attorney" | "complete_agreement" | "grid_invoice_suggested";
    fileChecksum: string;
  },
): Promise<CustomerAuthorizationDocumentRow | null> {
  let query = supabase
    .from("customer_authorization_documents")
    .select("*")
    .eq("customer_id", params.customerId)
    .eq("document_type", params.documentType)
    .eq("file_checksum", params.fileChecksum)
    .neq("status", "archived")
    .order("uploaded_at", { ascending: false })
    .limit(1);

  if (params.companyId) query = query.eq("company_id", params.companyId);
  query = params.siteId
    ? query.eq("site_id", params.siteId)
    : query.is("site_id", null);

  const { data, error } = await query.maybeSingle();

  if (error) throw error;
  return (data as CustomerAuthorizationDocumentRow | null) ?? null;
}

export async function listCustomerBlockersByCustomerId(
  supabase: SupabaseClient,
  customerId: string,
  options: { companyId?: string | null; includeResolved?: boolean; limit?: number } = {},
): Promise<CustomerBlockerRow[]> {
  let query = supabase
    .from("customer_blockers")
    .select("*")
    .eq("customer_id", customerId);

  if (options.companyId) {
    query = query.eq("company_id", options.companyId);
  }

  if (!options.includeResolved) {
    query = query.in("status", ["open", "pending_review"]);
  }

  const { data, error } = await query
    .order("created_at", { ascending: false })
    .limit(options.limit ?? 50);

  if (error) {
    const code = findPostgresErrorCode(error);
    const message = (error as { message?: string }).message ?? "";
    if (code === "42P01" || code === "42703" || code === "PGRST205" || /schema cache|does not exist/i.test(message)) {
      return [];
    }
    throw error;
  }

  return (data ?? []) as CustomerBlockerRow[];
}

export async function listPowersOfAttorneyByCustomerId(
  supabase: SupabaseClient,
  customerId: string,
  options: { companyId?: string | null; limit?: number } = {},
): Promise<PowerOfAttorneyRow[]> {
  let query = supabase
    .from("powers_of_attorney")
    .select("*")
    .eq("customer_id", customerId);

  if (options.companyId) {
    query = query.eq("company_id", options.companyId);
  }

  const { data, error } = await query
    .order("created_at", { ascending: false })
    .limit(options.limit ?? 100);

  if (error) throw error;
  return (data ?? []) as PowerOfAttorneyRow[];
}

export async function listPowersOfAttorneyByCustomerIds(
  supabase: SupabaseClient,
  customerIds: string[],
  options: { companyId?: string | null; limit?: number } = {},
): Promise<PowerOfAttorneyRow[]> {
  const uniqueCustomerIds = Array.from(new Set(customerIds.filter(Boolean)));
  if (uniqueCustomerIds.length === 0) return [];

  let query = supabase
    .from("powers_of_attorney")
    .select("*")
    .in("customer_id", uniqueCustomerIds);

  if (options.companyId) {
    query = query.eq("company_id", options.companyId);
  }

  const { data, error } = await query
    .order("created_at", { ascending: false })
    .limit(options.limit ?? 200);

  if (error) throw error;
  return (data ?? []) as PowerOfAttorneyRow[];
}

export async function getPowerOfAttorneyById(
  supabase: SupabaseClient,
  powerOfAttorneyId: string,
): Promise<PowerOfAttorneyRow | null> {
  const { data, error } = await supabase
    .from("powers_of_attorney")
    .select("*")
    .eq("id", powerOfAttorneyId)
    .maybeSingle();

  if (error) throw error;
  return (data as PowerOfAttorneyRow | null) ?? null;
}

export async function savePowerOfAttorney(
  supabase: SupabaseClient,
  input: {
    id?: string;
    customer_id: string;
    site_id?: string | null;
    scope: PowerOfAttorneyScope;
    status: "draft" | "sent" | "signed" | "expired" | "revoked";
    signed_at?: string | null;
    valid_from?: string | null;
    valid_to?: string | null;
    document_path?: string | null;
    reference?: string | null;
    notes?: string | null;
    companyId?: string | null;
    // Optional evidence fields, primarily for manual PDF / admin-recorded
    // powers of attorney so they can be used for external grid-owner
    // communication (signer + method + snapshot). All optional and additive.
    method?: string | null;
    signer_name?: string | null;
    signer_identity_number?: string | null;
    accepted_at?: string | null;
    accepted_source?: string | null;
    scopeSummary?: Record<string, unknown> | null;
    signedScopes?: string[] | null;
    switchContract?: { id: string; pointId: string | null } | null;
  },
): Promise<PowerOfAttorneyRow> {
  const actorId = await getActorId(supabase);
  const companyId = await resolveCustomerCompanyId(supabase, input.customer_id, input.companyId);

  const payload: Record<string, unknown> = {
    customer_id: input.customer_id,
    site_id: input.site_id ?? null,
    scope: input.scope,
    status: input.status,
    signed_at: input.signed_at ?? null,
    valid_from: input.valid_from ?? null,
    valid_to: input.valid_to ?? null,
    document_path: input.document_path ?? null,
    reference: input.reference ?? null,
    notes: input.notes ?? null,
    updated_by: actorId,
    company_id: companyId,
  };
  // Only include evidence columns when provided so existing callers and schemas
  // are unaffected.
  if (input.method !== undefined) payload.method = input.method;
  if (input.signer_name !== undefined) payload.signer_name = input.signer_name;
  if (input.signer_identity_number !== undefined) payload.signer_identity_number = input.signer_identity_number;
  if (input.accepted_at !== undefined) payload.accepted_at = input.accepted_at;
  if (input.accepted_source !== undefined) payload.accepted_source = input.accepted_source;
  if (input.scopeSummary !== undefined) payload.scope_summary = input.scopeSummary;
  if (input.signedScopes !== undefined) payload.signed_scope_snapshot = input.signedScopes ?? [];

  if (input.id) {
    // Read the stored fullmakt in the customer's company first. A fullmakt that
    // has ended stays ended, and a signed fullmakt keeps its signing evidence.
    const { data: existingData, error: existingError } = await supabase
      .from("powers_of_attorney")
      .select("*")
      .eq("id", input.id)
      .eq("company_id", companyId)
      .eq("customer_id", input.customer_id)
      .maybeSingle();
    if (existingError) throw existingError;
    const existing = existingData as PowerOfAttorneyRow | null;
    if (!existing) {
      throw new Error("Fullmakten hittades inte");
    }

    const existingTerminal = powerOfAttorneyIsTerminal(existing);
    const existingStatus = String(existing.status ?? "").trim().toLowerCase();
    const savedStatus = String(payload.status ?? "").trim().toLowerCase();

    // An ended fullmakt may only be saved in its own ended status (for example
    // a note on a revoked fullmakt). Anything else would put it back in force
    // or, for a revoked one, drop the time of revocation.
    if (existingTerminal) {
      const allowedStatus = TERMINAL_POWER_OF_ATTORNEY_STATUSES.has(existingStatus)
        ? savedStatus === existingStatus
        : TERMINAL_POWER_OF_ATTORNEY_STATUSES.has(savedStatus);
      if (
        !allowedStatus ||
        !powerOfAttorneyIsTerminal({ ...existing, ...payload } as PowerOfAttorneyRow)
      ) {
        throw terminalPowerOfAttorneyError(existing);
      }
    }

    if (
      poaStatusIsAccepted(existing as Record<string, unknown>) ||
      existingTerminal ||
      existing.signed_at ||
      (existing as Record<string, unknown>).accepted_at
    ) {
      // Never replay a previous signature snapshot. A concurrent correction
      // must survive a notes edit. Keep signer identity and document paths
      // out of PostgREST filter URLs as well as the update body.
      for (const field of SIGNED_POWER_OF_ATTORNEY_EVIDENCE_FIELDS) {
        const stored = (existing as Record<string, unknown>)[field];
        // An absent site is part of the signed scope too. Editing notes
        // must never turn a site-less signature into authority for Z03.
        if (field === "site_id" || (stored != null && stored !== "")) delete payload[field];
      }
      // The period the customer signed for may be narrowed, never widened.
      payload.valid_from = narrowedValidFrom(existing.valid_from, payload.valid_from);
      payload.valid_to = narrowedValidTo(existing.valid_to, payload.valid_to);
    }

    // Bind the write to the same customer and lifecycle snapshot. A concurrent
    // revocation, narrower validity period or customer reassignment must win.
    let updateQuery = supabase
      .from("powers_of_attorney")
      .update(payload)
      .eq("id", input.id)
      .eq("company_id", companyId)
      .eq("customer_id", input.customer_id);
    for (const field of ["status", "revoked_at", "valid_from", "valid_to"] as const) {
      const value = existing[field];
      updateQuery = value == null
        ? updateQuery.is(field, null)
        : updateQuery.eq(field, value);
    }

    // Clearing the site is also a write. Neither site identifier may have
    // changed since the form was checked, including on an unsigned row.
    if ("site_id" in payload || existing.site_id == null) {
      for (const field of ["site_id", "customer_site_id"] as const) {
        const previous = (existing as Record<string, unknown>)[field];
        updateQuery = previous == null
          ? updateQuery.is(field, null)
          : updateQuery.eq(field, previous);
      }
    }

    // Fill a gap only while it is still empty. A new signature or
    // acceptance protects the whole row even when status has not changed.
    for (const field of SIGNED_POWER_OF_ATTORNEY_EVIDENCE_FIELDS) {
      if (field === "site_id") continue;
      if (!(field in payload) && field !== "signed_at" && field !== "accepted_at") continue;
      const stored = (existing as Record<string, unknown>)[field];
      if (stored == null) updateQuery = updateQuery.is(field, null);
      else if (stored === "") updateQuery = updateQuery.eq(field, "");
    }

    const { data, error } = await updateQuery.select("*").maybeSingle();

    if (error) throw error;
    if (!data) {
      throw new Error("Fullmakten ändrades samtidigt av någon annan. Läs in den igen och försök på nytt.");
    }
    return data as PowerOfAttorneyRow;
  }

  // New rows only: the column DEFAULT is service_role-only, so mint the public
  // reference server-side and keep the INSERT itself on the caller's client (RLS).
  const powerOfAttorneyReference = await mintPublicResourceReference("poa");
  const { data, error } = await supabase
    .from("powers_of_attorney")
    .insert({
      ...payload,
      ...(input.switchContract ? {
        contract_id: input.switchContract.id,
        customer_contract_id: input.switchContract.id,
        customer_site_id: input.site_id,
        metering_point_id: input.switchContract.pointId,
      } : {}),
      power_of_attorney_reference: powerOfAttorneyReference,
      created_by: actorId,
    })
    .select("*")
    .single();

  if (error) throw error;
  return data as PowerOfAttorneyRow;
}

export async function revokePowerOfAttorney(
  supabase: SupabaseClient,
  params: {
    powerOfAttorneyId: string;
    reason?: string | null;
  },
): Promise<PowerOfAttorneyRow> {
  const actorId = await getActorId(supabase);
  const existing = await getPowerOfAttorneyById(
    supabase,
    params.powerOfAttorneyId,
  );

  if (!existing) {
    throw new Error("Fullmakten hittades inte");
  }

  const { data, error } = await supabase
    .from("powers_of_attorney")
    .update({
      status: "revoked",
      // Återkallelsen bär sin tidpunkt; databasen återkallar också de
      // omfattningar som materialiserats ur fullmakten (20261211000100).
      revoked_at: existing.revoked_at ?? new Date().toISOString(),
      notes: params.reason
        ? appendNote(existing.notes, params.reason)
        : (existing.notes ?? null),
      updated_by: actorId,
    })
    .eq("id", params.powerOfAttorneyId)
    .select("*")
    .single();

  if (error) throw error;
  return data as PowerOfAttorneyRow;
}

const TERMINAL_POWER_OF_ATTORNEY_LIFECYCLES = new Set([
  "revoked",
  "replaced",
  "expired",
]);

/**
 * A revoked, expired, rejected or replaced fullmakt is final. It is never put
 * back into force; a new fullmakt is required instead.
 */
function terminalPowerOfAttorneyState(
  poa: PowerOfAttorneyRow,
  now: Date = new Date(),
): string | null {
  if (String(poa.status ?? "").trim().toLowerCase() === "rejected") {
    return "rejected";
  }
  const lifecycle = derivePowerOfAttorneyLifecycleStatus(poa, { now });
  return TERMINAL_POWER_OF_ATTORNEY_LIFECYCLES.has(lifecycle) ? lifecycle : null;
}

export function powerOfAttorneyIsTerminal(
  poa: PowerOfAttorneyRow,
  now: Date = new Date(),
): boolean {
  return terminalPowerOfAttorneyState(poa, now) !== null;
}

const TERMINAL_POWER_OF_ATTORNEY_STATUSES = new Set([
  "revoked",
  "expired",
  "rejected",
]);

// Recorded when the fullmakt was signed. A later save may fill in a value that
// is missing, but never replaces one.
const SIGNED_POWER_OF_ATTORNEY_EVIDENCE_FIELDS = [
  "signed_at",
  "site_id",
  "scope",
  "scope_summary",
  "signed_scope_snapshot",
  "document_path",
  "reference",
  "method",
  "signer_name",
  "signer_identity_number",
  "accepted_at",
  "accepted_source",
] as const;

function validityDate(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim().slice(0, 10) : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function narrowedValidFrom(stored: unknown, requested: unknown): unknown {
  const storedDate = validityDate(stored);
  const requestedDate = validityDate(requested);
  if (!requestedDate) return stored ?? null;
  if (!storedDate) return requested;
  return requestedDate >= storedDate ? requested : stored;
}

function narrowedValidTo(stored: unknown, requested: unknown): unknown {
  const storedDate = validityDate(stored);
  const requestedDate = validityDate(requested);
  if (!requestedDate) return stored ?? null;
  if (!storedDate) return stored == null || stored === "" ? requested : stored;
  return requestedDate <= storedDate ? requested : stored;
}

function terminalPowerOfAttorneyError(poa: PowerOfAttorneyRow): Error {
  const state = terminalPowerOfAttorneyState(poa) ?? String(poa.status ?? "");
  return new Error(
    `Fullmakten är avslutad (${state}) och kan inte återaktiveras. En ny fullmakt krävs.`,
  );
}

/**
 * Kept for its existing callers. It never restores: a fullmakt that has ended
 * is refused, any other fullmakt is returned unchanged.
 */
export async function restorePowerOfAttorneyIfRevoked(
  supabase: SupabaseClient,
  params: {
    powerOfAttorneyId: string;
    note?: string | null;
  },
): Promise<PowerOfAttorneyRow> {
  const existing = await getPowerOfAttorneyById(
    supabase,
    params.powerOfAttorneyId,
  );

  if (!existing) {
    throw new Error("Fullmakten hittades inte");
  }

  if (powerOfAttorneyIsTerminal(existing)) {
    throw terminalPowerOfAttorneyError(existing);
  }

  return existing;
}

export async function listCustomerAuthorizationDocumentsByCustomerId(
  supabase: SupabaseClient,
  customerId: string,
  options: { companyId?: string | null; limit?: number } = {},
): Promise<CustomerAuthorizationDocumentRow[]> {
  let query = supabase
    .from("customer_authorization_documents")
    .select("*")
    .eq("customer_id", customerId);

  if (options.companyId) {
    query = query.eq("company_id", options.companyId);
  }

  const { data, error } = await query
    .order("uploaded_at", { ascending: false })
    .limit(options.limit ?? 100);

  if (error) throw error;
  return (data ?? []) as CustomerAuthorizationDocumentRow[];
}

export async function getCustomerAuthorizationDocumentById(
  supabase: SupabaseClient,
  documentId: string,
): Promise<CustomerAuthorizationDocumentRow | null> {
  const { data, error } = await supabase
    .from("customer_authorization_documents")
    .select("*")
    .eq("id", documentId)
    .maybeSingle();

  if (error) throw error;
  return (data as CustomerAuthorizationDocumentRow | null) ?? null;
}

export function findPostgresErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const maybeCode = (error as { code?: unknown }).code;
  return typeof maybeCode === "string" ? maybeCode : null;
}

export function buildGridOwnerDataRequestAutomationKey(params: {
  documentId: string;
  requestScope: "meter_values" | "billing_underlay" | "customer_masterdata";
}): string {
  return `doc:${params.documentId}|gor_scope:${params.requestScope}`;
}

export function buildOutboundRequestAutomationKey(params: {
  documentId: string;
  requestType:
    | "supplier_switch"
    | "customer_masterdata"
    | "meter_values"
    | "billing_underlay";
  sourceType?:
    | "supplier_switch_request"
    | "grid_owner_data_request"
    | "bulk_generation"
    | "manual"
    | null;
}): string {
  return `doc:${params.documentId}|out_req:${params.requestType}|src:${params.sourceType ?? "none"}`;
}

export function buildSupplierSwitchRequestAutomationKey(
  documentId: string,
): string {
  return `doc:${documentId}|switch`;
}

export async function getSupplierSwitchRequestByAutomationKey(
  supabase: SupabaseClient,
  automationKey: string,
): Promise<SupplierSwitchRequestRow | null> {
  // Prefer the open request; a completed/cancelled historical row may share
  // the same automation key (uniqueness is enforced for open statuses only).
  const openResult = await supabase
    .from("supplier_switch_requests")
    .select("*")
    .eq("automation_key", automationKey)
    .in("status", OPEN_SUPPLIER_SWITCH_STATUSES)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (openResult.error) throw openResult.error;
  if (openResult.data) return openResult.data as SupplierSwitchRequestRow;

  const { data, error } = await supabase
    .from("supplier_switch_requests")
    .select("*")
    .eq("automation_key", automationKey)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return (data as SupplierSwitchRequestRow | null) ?? null;
}

export async function assignAuthorizationDocumentToGridOwnerRequest(
  supabase: SupabaseClient,
  params: {
    requestId: string;
    documentId: string;
  },
): Promise<void> {
  const actorId = await getActorId(supabase);
  const { data: existing, error: existingError } = await supabase
    .from("grid_owner_data_requests")
    .select("id, request_scope")
    .eq("id", params.requestId)
    .single();

  if (existingError) throw existingError;

  const { error } = await supabase
    .from("grid_owner_data_requests")
    .update({
      authorization_document_id: params.documentId,
      automation_origin: "document_upload",
      automation_key: buildGridOwnerDataRequestAutomationKey({
        documentId: params.documentId,
        requestScope: existing.request_scope,
      }),
      updated_by: actorId,
    })
    .eq("id", params.requestId);

  if (error) throw error;
}

export async function assignAuthorizationDocumentToOutboundRequest(
  supabase: SupabaseClient,
  params: {
    outboundRequestId: string;
    documentId: string;
  },
): Promise<void> {
  const actorId = await getActorId(supabase);
  const { data: existing, error: existingError } = await supabase
    .from("outbound_requests")
    .select("id, request_type, source_type")
    .eq("id", params.outboundRequestId)
    .single();

  if (existingError) throw existingError;

  const { error } = await supabase
    .from("outbound_requests")
    .update({
      authorization_document_id: params.documentId,
      automation_origin: "document_upload",
      automation_key: buildOutboundRequestAutomationKey({
        documentId: params.documentId,
        requestType: existing.request_type,
        sourceType: existing.source_type,
      }),
      updated_by: actorId,
    })
    .eq("id", params.outboundRequestId);

  if (error) throw error;
}

export async function assignAuthorizationDocumentToSwitchRequest(
  supabase: SupabaseClient,
  params: {
    requestId: string;
    documentId: string;
  },
): Promise<void> {
  const actorId = await getActorId(supabase);

  const { error } = await supabase
    .from("supplier_switch_requests")
    .update({
      authorization_document_id: params.documentId,
      automation_origin: "document_upload",
      automation_key: buildSupplierSwitchRequestAutomationKey(
        params.documentId,
      ),
      updated_by: actorId,
    })
    .eq("id", params.requestId);

  if (error) throw error;
}

export async function findOpenGridOwnerDataRequestByDocument(
  supabase: SupabaseClient,
  params: {
    customerId: string;
    siteId?: string | null;
    meteringPointId?: string | null;
    requestScope: "meter_values" | "billing_underlay" | "customer_masterdata";
    documentId: string;
  },
) {
  const automationKey = buildGridOwnerDataRequestAutomationKey({
    documentId: params.documentId,
    requestScope: params.requestScope,
  });

  const { data: automated, error: automatedError } = await supabase
    .from("grid_owner_data_requests")
    .select("*")
    .eq("automation_key", automationKey)
    .in("status", ["pending", "sent", "received"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (automatedError) throw automatedError;
  if (automated) return automated;

  let query = supabase
    .from("grid_owner_data_requests")
    .select("*")
    .eq("customer_id", params.customerId)
    .eq("request_scope", params.requestScope)
    .eq("authorization_document_id", params.documentId)
    .in("status", ["pending", "sent", "received"]);

  query = params.siteId
    ? query.eq("site_id", params.siteId)
    : query.is("site_id", null);
  query = params.meteringPointId
    ? query.eq("metering_point_id", params.meteringPointId)
    : query.is("metering_point_id", null);

  const { data, error } = await query
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function findOpenOutboundRequestByDocument(
  supabase: SupabaseClient,
  params: {
    customerId: string;
    siteId?: string | null;
    meteringPointId?: string | null;
    requestType:
      | "supplier_switch"
      | "customer_masterdata"
      | "meter_values"
      | "billing_underlay";
    documentId: string;
    sourceType?:
      | "supplier_switch_request"
      | "grid_owner_data_request"
      | "bulk_generation"
      | "manual"
      | null;
    sourceId?: string | null;
  },
) {
  const automationKey = buildOutboundRequestAutomationKey({
    documentId: params.documentId,
    requestType: params.requestType,
    sourceType: params.sourceType ?? null,
  });

  const { data: automated, error: automatedError } = await supabase
    .from("outbound_requests")
    .select("*")
    .eq("automation_key", automationKey)
    .in("status", ["queued", "prepared", "sent", "acknowledged"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (automatedError) throw automatedError;
  if (automated) return automated;

  let query = supabase
    .from("outbound_requests")
    .select("*")
    .eq("customer_id", params.customerId)
    .eq("request_type", params.requestType)
    .eq("authorization_document_id", params.documentId)
    .in("status", ["queued", "prepared", "sent", "acknowledged"]);

  query = params.siteId
    ? query.eq("site_id", params.siteId)
    : query.is("site_id", null);
  query = params.meteringPointId
    ? query.eq("metering_point_id", params.meteringPointId)
    : query.is("metering_point_id", null);

  if (params.sourceType) {
    query = query.eq("source_type", params.sourceType);
  }

  if (params.sourceId) {
    query = query.eq("source_id", params.sourceId);
  }

  const { data, error } = await query
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function listActiveCustomerAuthorizationDocumentsByScope(
  supabase: SupabaseClient,
  params: {
    customerId: string;
    siteId?: string | null;
    documentType: "power_of_attorney" | "complete_agreement" | "grid_invoice_suggested";
    excludeDocumentId?: string | null;
  },
): Promise<CustomerAuthorizationDocumentRow[]> {
  let query = supabase
    .from("customer_authorization_documents")
    .select("*")
    .eq("customer_id", params.customerId)
    .eq("document_type", params.documentType)
    .eq("status", "active");

  query = params.siteId
    ? query.eq("site_id", params.siteId)
    : query.is("site_id", null);

  const { data, error } = await query.order("uploaded_at", {
    ascending: false,
  });

  if (error) throw error;

  const rows = (data ?? []) as CustomerAuthorizationDocumentRow[];
  const excludedId = params.excludeDocumentId ?? null;

  return excludedId ? rows.filter((row) => row.id !== excludedId) : rows;
}

export async function saveCustomerAuthorizationDocument(
  supabase: SupabaseClient,
  input: {
    id?: string;
    companyId?: string | null;
    customer_id: string;
    site_id?: string | null;
    metering_point_id?: string | null;
    customer_contract_id?: string | null;
    power_of_attorney_id?: string | null;
    document_type: "power_of_attorney" | "complete_agreement" | "grid_invoice_suggested";
    status?: "uploaded" | "active" | "archived" | "suggested";
    title?: string | null;
    file_name?: string | null;
    mime_type?: string | null;
    file_size_bytes?: number | null;
    storage_bucket?: string | null;
    file_path: string;
    file_checksum?: string | null;
    upload_idempotency_key?: string | null;
    reference?: string | null;
    notes?: string | null;
    metadata?: Record<string, unknown> | null;
    uploaded_at?: string | null;
  },
): Promise<CustomerAuthorizationDocumentRow> {
  const actorId = await getActorId(supabase);
  const companyId = await resolveCustomerCompanyId(supabase, input.customer_id, input.companyId);

  // Resolve access on the caller's authenticated client before any privileged
  // canonical import. A supplied company ID is not authorization.
  const customer = await supabase.from('customers').select('id')
    .eq('id', input.customer_id).eq('company_id', companyId).maybeSingle();
  if (customer.error) throw customer.error;
  if (!customer.data) throw new Error('Dokumentets kund tillhör inte det valda bolaget.');
  const requireOwned = async (table: string, id: string) => {
    const result = await supabase.from(table).select('id')
      .eq('id', id).eq('company_id', companyId).eq('customer_id', input.customer_id).maybeSingle();
    if (result.error) throw result.error;
    if (!result.data) throw new Error('Dokumentets anläggning eller avtal tillhör inte kunden och bolaget.');
  };
  if (input.site_id) await requireOwned('customer_sites', input.site_id);
  if (input.customer_contract_id) {
    const contract = await supabase.from('customer_contracts').select('id,customer_site_id,site_id,metering_point_id')
      .eq('id', input.customer_contract_id).eq('company_id', companyId).eq('customer_id', input.customer_id).maybeSingle();
    if (contract.error) throw contract.error;
    if (!contract.data) throw new Error('Dokumentets avtal tillhör inte kunden och bolaget.');
    const siteId = contract.data.customer_site_id ?? contract.data.site_id;
    if (input.site_id && siteId && input.site_id !== siteId) throw new Error('Dokumentets anläggning stämmer inte med avtalet.');
    if (input.metering_point_id && contract.data.metering_point_id
      && input.metering_point_id !== contract.data.metering_point_id) throw new Error('Dokumentets mätpunkt stämmer inte med avtalet.');
  }
  if (input.metering_point_id) {
    const point = await supabase.from('metering_points').select('id,customer_id,site_id')
      .eq('id', input.metering_point_id).eq('company_id', companyId).maybeSingle();
    if (point.error) throw point.error;
    if (!point.data || (point.data.customer_id && point.data.customer_id !== input.customer_id)
      || (input.site_id && point.data.site_id !== input.site_id)) throw new Error('Dokumentets mätpunkt tillhör inte kundens anläggning.');
    if (point.data.site_id) await requireOwned('customer_sites', point.data.site_id);
    else if (point.data.customer_id !== input.customer_id) throw new Error('Dokumentets mätpunkt saknar säker kundkoppling.');
  }
  if (input.power_of_attorney_id) {
    const poa = await supabase.from('powers_of_attorney').select('id,customer_site_id,site_id,customer_contract_id,contract_id,metering_point_id')
      .eq('id', input.power_of_attorney_id).eq('company_id', companyId).eq('customer_id', input.customer_id).maybeSingle();
    if (poa.error) throw poa.error;
    if (!poa.data) throw new Error('Dokumentets fullmakt tillhör inte kunden och bolaget.');
    const poaSite = poa.data.customer_site_id ?? poa.data.site_id;
    const poaContract = poa.data.customer_contract_id ?? poa.data.contract_id;
    if ((input.site_id && poaSite && input.site_id !== poaSite)
      || (input.customer_contract_id && poaContract && input.customer_contract_id !== poaContract)
      || (input.metering_point_id && poa.data.metering_point_id && input.metering_point_id !== poa.data.metering_point_id)) {
      throw new Error('Dokumentets anläggnings- eller avtalskoppling stämmer inte med fullmakten.');
    }
  }

  const canonicalSignedImport = input.document_type === 'complete_agreement' && input.status === 'active'
    && input.metadata?.source === 'customer_intake' && input.metadata?.documentRole === 'signed_agreement';
  if (canonicalSignedImport) {
    if (!actorId) throw new Error('En inloggad handläggare krävs för att importera ett signerat avtal.');
    const writeAccess = await supabase.rpc('gridex_can_write_company', { p_company_id: companyId });
    if (writeAccess.error) throw writeAccess.error;
    if (writeAccess.data !== true) throw new Error('Skrivbehörighet till kundens bolag krävs för att importera ett signerat avtal.');
    const permission = await supabaseService.rpc('gridex_assert_contract_permission', {
      p_actor_user_id: actorId, p_permission: 'contracts.create',
    });
    if (permission.error) throw permission.error;
    // Kontrollen ovan gäller alla personens bolag. Rätten måste finnas i just kundens bolag.
    const inCompany = await supabaseService.rpc('gridex_actor_has_company_permission', {
      p_actor_user_id: actorId, p_company_id: companyId, p_permission: 'contracts.create',
    });
    if (inCompany.error) throw inCompany.error;
    if (inCompany.data !== true) throw new Error('Du behöver rätt att skapa avtal i kundens bolag för att importera ett signerat avtal.');
  }
  // The canonical import trigger emits a service-only contract event. Preserve
  // the real actor on the row; do not impersonate a JWT role or weaken that gate.
  const writer = canonicalSignedImport ? supabaseService : supabase;

  const payload = {
    company_id: companyId,
    customer_id: input.customer_id,
    site_id: input.site_id ?? null,
    metering_point_id: input.metering_point_id ?? null,
    customer_contract_id: input.customer_contract_id ?? null,
    power_of_attorney_id: input.power_of_attorney_id ?? null,
    document_type: input.document_type,
    status: input.status ?? "uploaded",
    title: input.title ?? null,
    file_name: input.file_name ?? null,
    mime_type: input.mime_type ?? null,
    file_size_bytes: input.file_size_bytes ?? null,
    storage_bucket: input.storage_bucket ?? null,
    file_path: input.file_path,
    file_checksum: input.file_checksum ?? null,
    upload_idempotency_key: input.upload_idempotency_key ?? null,
    reference: input.reference ?? null,
    notes: input.notes ?? null,
    metadata: input.metadata ?? {},
    uploaded_at: input.uploaded_at ?? new Date().toISOString(),
    updated_by: actorId,
  };

  if (input.id) {
    const { data, error } = await writer
      .from("customer_authorization_documents")
      .update(payload)
      .eq("id", input.id)
      .eq('company_id', companyId)
      .eq('customer_id', input.customer_id)
      .select("*")
      .single();

    if (error) throw error;
    return data as CustomerAuthorizationDocumentRow;
  }

  const { data, error } = await writer
    .from("customer_authorization_documents")
    .insert({
      ...payload,
      created_by: actorId,
    })
    .select("*")
    .single();

  if (error) throw error;
  return data as CustomerAuthorizationDocumentRow;
}

export async function updateCustomerAuthorizationDocumentStatus(
  supabase: SupabaseClient,
  params: {
    documentId: string;
    status: "uploaded" | "active" | "archived";
    notesAppend?: string | null;
    archivedReason?: string | null;
    replacedDocumentId?: string | null;
  },
): Promise<CustomerAuthorizationDocumentRow> {
  const actorId = await getActorId(supabase);
  const existing = await getCustomerAuthorizationDocumentById(
    supabase,
    params.documentId,
  );

  if (!existing) {
    throw new Error("Dokumentet hittades inte");
  }

  const { data, error } = await supabase
    .from("customer_authorization_documents")
    .update({
      status: params.status,
      notes: params.notesAppend
        ? appendNote(existing.notes, params.notesAppend)
        : (existing.notes ?? null),
      archived_reason:
        params.status === "archived" ? (params.archivedReason ?? null) : null,
      replaced_document_id: params.replacedDocumentId ?? null,
      updated_by: actorId,
    })
    .eq("id", params.documentId)
    .select("*")
    .single();

  if (error) throw error;
  return data as CustomerAuthorizationDocumentRow;
}

export async function archiveCustomerAuthorizationDocument(
  supabase: SupabaseClient,
  params: {
    documentId: string;
    reason?: string | null;
    revokeLinkedPowerOfAttorney?: boolean;
    replacementDocumentId?: string | null;
  },
): Promise<{
  documentBefore: CustomerAuthorizationDocumentRow;
  documentAfter: CustomerAuthorizationDocumentRow;
  revokedPowerOfAttorney: PowerOfAttorneyRow | null;
}> {
  const documentBefore = await getCustomerAuthorizationDocumentById(
    supabase,
    params.documentId,
  );

  if (!documentBefore) {
    throw new Error("Dokumentet hittades inte");
  }

  const documentAfter = await updateCustomerAuthorizationDocumentStatus(
    supabase,
    {
      documentId: params.documentId,
      status: "archived",
      notesAppend: params.reason ?? "Dokumentet arkiverades.",
      archivedReason: params.reason ?? "Dokumentet arkiverades.",
      replacedDocumentId: params.replacementDocumentId ?? null,
    },
  );

  let revokedPowerOfAttorney: PowerOfAttorneyRow | null = null;

  if (
    params.revokeLinkedPowerOfAttorney !== false &&
    documentAfter.power_of_attorney_id
  ) {
    revokedPowerOfAttorney = await revokePowerOfAttorney(supabase, {
      powerOfAttorneyId: documentAfter.power_of_attorney_id,
      reason: params.reason
        ? `Fullmakten revokerades eftersom dokumentet arkiverades. Orsak: ${params.reason}`
        : "Fullmakten revokerades eftersom dokumentet arkiverades.",
    });
  }

  return {
    documentBefore,
    documentAfter,
    revokedPowerOfAttorney,
  };
}

export async function setCustomerAuthorizationDocumentAsActive(
  supabase: SupabaseClient,
  params: {
    documentId: string;
    archiveOtherActiveDocuments?: boolean;
  },
): Promise<{
  targetBefore: CustomerAuthorizationDocumentRow;
  targetAfter: CustomerAuthorizationDocumentRow;
  archivedDocuments: CustomerAuthorizationDocumentRow[];
  revokedPowerOfAttorneyIds: string[];
  restoredPowerOfAttorney: PowerOfAttorneyRow | null;
}> {
  const targetBefore = await getCustomerAuthorizationDocumentById(
    supabase,
    params.documentId,
  );

  if (!targetBefore) {
    throw new Error("Dokumentet hittades inte");
  }

  // A document linked to a fullmakt that has ended must not become the active
  // document. Refuse before any other document is archived.
  if (targetBefore.power_of_attorney_id) {
    const linkedPowerOfAttorney = await getPowerOfAttorneyById(
      supabase,
      targetBefore.power_of_attorney_id,
    );
    if (!linkedPowerOfAttorney) {
      throw new Error("Fullmakten hittades inte");
    }
    if (powerOfAttorneyIsTerminal(linkedPowerOfAttorney)) {
      throw terminalPowerOfAttorneyError(linkedPowerOfAttorney);
    }
  }

  const archivedDocuments: CustomerAuthorizationDocumentRow[] = [];
  const revokedPowerOfAttorneyIds: string[] = [];

  if (params.archiveOtherActiveDocuments !== false) {
    const activeConflicts =
      await listActiveCustomerAuthorizationDocumentsByScope(supabase, {
        customerId: targetBefore.customer_id,
        siteId: targetBefore.site_id,
        documentType: targetBefore.document_type,
        excludeDocumentId: targetBefore.id,
      });

    for (const conflict of activeConflicts) {
      const archived = await archiveCustomerAuthorizationDocument(supabase, {
        documentId: conflict.id,
        reason: `Arkiverat automatiskt eftersom dokument ${targetBefore.id} sattes som aktivt standarddokument.`,
        // The fullmakt shared with the document being activated stays in force.
        revokeLinkedPowerOfAttorney:
          !targetBefore.power_of_attorney_id ||
          conflict.power_of_attorney_id !== targetBefore.power_of_attorney_id,
      });

      archivedDocuments.push(archived.documentAfter);

      if (archived.revokedPowerOfAttorney?.id) {
        revokedPowerOfAttorneyIds.push(archived.revokedPowerOfAttorney.id);
      }
    }
  }

  const targetAfter = await updateCustomerAuthorizationDocumentStatus(
    supabase,
    {
      documentId: targetBefore.id,
      status: "active",
      notesAppend: "Satt som aktivt standarddokument.",
    },
  );

  // Activating a document never changes the fullmakt itself.
  return {
    targetBefore,
    targetAfter,
    archivedDocuments,
    revokedPowerOfAttorneyIds,
    restoredPowerOfAttorney: null,
  };
}

export async function listCustomerOperationTasks(
  supabase: SupabaseClient,
  customerId: string,
): Promise<CustomerOperationTaskRow[]> {
  const { data, error } = await supabase
    .from("customer_operation_tasks")
    .select("*")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []) as CustomerOperationTaskRow[];
}

type OperationTaskFilter = {
  status?: string | null
  priority?: string | null
  taskId?: string | null
  query?: string | null
  companyId?: string | null
  limit?: number
}

type OperationTaskPage = {
  tasks: CustomerOperationTaskRow[]
  open: number
  blocked: number
  total: number
  page: number
  pages: number
}

const activeTaskStatuses = ['open', 'in_progress', 'blocked', 'action_required']
const closedTaskStatuses = ['done', 'cancelled', 'completed']

export function listAllOperationTasks(supabase: SupabaseClient, options: OperationTaskFilter & { page: number }): Promise<OperationTaskPage>
export function listAllOperationTasks(supabase: SupabaseClient, options?: OperationTaskFilter): Promise<CustomerOperationTaskRow[]>
export async function listAllOperationTasks(
  supabase: SupabaseClient,
  options: OperationTaskFilter & { page?: number } = {},
): Promise<OperationTaskPage | CustomerOperationTaskRow[]> {
  const size = options.limit ?? 200
  const filter = (statuses: string[]) => options.status && options.status !== 'all'
    ? statuses.filter(s => s === options.status) : statuses
  const active = filter(activeTaskStatuses)
  const closed = filter(closedTaskStatuses)
  const search = options.query?.trim()

  function query(statuses: string[], count = false) {
    let q = supabase.from('customer_operation_tasks').select(count ? 'id' : '*',
      count ? { count: 'exact', head: true } : {})
    if (options.companyId) q = q.eq('company_id', options.companyId)
    if (options.taskId) q = q.eq('id', options.taskId)
    if (options.priority && options.priority !== 'all') q = q.eq('priority', options.priority)
    if (statuses.length === 1) q = q.eq('status', statuses[0])
    else if (statuses.length) q = q.in('status', statuses)
    if (search) {
      // Citattecken och jokertecken i fritext får inte ändra filtret i PostgREST.
      const pattern = quotedIlikeText(search)
      const matches = ['title', 'description', 'task_type', 'status', 'priority']
        .map(column => column + '.ilike."%' + pattern + '%"')
      if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(search)) {
        for (const column of ['site_id', 'customer_id', 'metering_point_id']) matches.push(column + '.eq.' + search)
      }
      q = q.or(matches.join(','))
    }
    return q
  }

  async function countRows(statuses: string[]) {
    if (!statuses.length) return 0
    const { count, error } = await query(statuses, true)
    if (error) throw error
    if (count === null) throw new Error('Antalet driftuppgifter kunde inte hämtas.')
    return count
  }

  async function read(statuses: string[], offset: number, limit: number, newest = false) {
    let q = query(statuses)
    if (newest) q = q.order('resolved_at', { ascending: false, nullsFirst: false }).order('updated_at', { ascending: false })
    else q = q.order('created_at', { ascending: true })
    q = q.order('id', { ascending: true })
    const { data, error } = await (offset ? q.range(offset, offset + limit - 1) : q.limit(limit))
    if (error) throw error
    return (data ?? []) as CustomerOperationTaskRow[]
  }

  if (options.page === undefined && options.taskId && (!options.status || options.status === 'all')) {
    return read([], 0, size)
  }
  const [open, blocked, finished] = options.page === undefined ? [0, 0, 0] : await Promise.all([
    countRows(active), countRows(filter(['blocked'])), countRows(closed),
  ])
  const total = open + finished
  const pages = Math.max(1, Math.ceil(total / size))
  const page = Math.min(pages, Math.max(1, options.page ?? 1))
  const offset = (page - 1) * size
  const tasks = active.length && (options.page === undefined || offset < open) ? await read(active, offset, size) : []
  if (closed.length && tasks.length < size && (options.page === undefined || finished)) {
    const recent = await read(closed, Math.max(0, offset - open), size - tasks.length, true)
    const shown = new Set(tasks.map(task => task.id))
    tasks.push(...recent.filter(task => !shown.has(task.id)))
  }
  if (options.page === undefined) return tasks
  return { tasks, page, pages, total, open, blocked }
}

export async function listSupplierSwitchRequestsByCustomerId(
  supabase: SupabaseClient,
  customerId: string,
  options: { companyId?: string | null; limit?: number } = {},
): Promise<SupplierSwitchRequestRow[]> {
  let query = supabase
    .from("supplier_switch_requests")
    .select("*")
    .eq("customer_id", customerId);

  if (options.companyId) {
    query = query.eq("company_id", options.companyId);
  }

  const { data, error } = await query
    .order("created_at", { ascending: false })
    .limit(options.limit ?? 100);

  if (error) throw error;
  return (data ?? []) as SupplierSwitchRequestRow[];
}

export async function getSupplierSwitchRequestById(
  supabase: SupabaseClient,
  requestId: string,
): Promise<SupplierSwitchRequestRow | null> {
  const { data, error } = await supabase
    .from("supplier_switch_requests")
    .select("*")
    .eq("id", requestId)
    .maybeSingle();

  if (error) throw error;
  return (data as SupplierSwitchRequestRow | null) ?? null;
}
