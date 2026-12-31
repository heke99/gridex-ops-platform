import "server-only";
import { supabaseService } from "@/lib/supabase/service";
import { tenantSelect } from "@/lib/supabase/tenantQuery";
import type { OnlineSignatureReceipt } from "./onlineSigning";

// Durable signed-contract confirmation continuation (OPS API review F27).
// Rows are created by the signing transaction; this module only advances them.

export type ContractConfirmationState = "pending" | "queued" | "failed";

export const CONFIRMATION_MAX_ATTEMPTS = 8;
const TABLE = "customer_contract_confirmation_deliveries";

type Deliver = (receipt: OnlineSignatureReceipt) => Promise<{ documentSha256: string }>;

/** Backoff for the next retry: 5, 10, 20 … minutes, capped at 6 hours. */
export function confirmationRetryDelayMs(attempts: number): number {
  return Math.min(5 * 60_000 * 2 ** Math.max(0, attempts - 1), 6 * 60 * 60_000);
}

type ConfirmationRef = Pick<OnlineSignatureReceipt, "company_id" | "contract_id" | "request_id">;
type AdvanceResult = {
  state: ContractConfirmationState;
  attempts: number;
  claimed: boolean;
  advanced: boolean;
  leaseUntil: string | null;
};

/** All writes use the versioned DB protocol. Never fall back to legacy writes:
 * old runtime workers are denied by the V2 receipt's database version fence. */
async function advanceDelivery(
  receipt: ConfirmationRef,
  action: "claim" | "queued" | "failed",
  leaseUntil: string | null = null,
  documentSha256: string | null = null,
  message: string | null = null,
): Promise<AdvanceResult> {
  const { data, error } = await supabaseService.rpc("gridex_advance_contract_confirmation_v2", {
    p_company_id: receipt.company_id,
    p_contract_id: receipt.contract_id,
    p_request_id: receipt.request_id,
    p_action: action,
    p_expected_lease_until: leaseUntil,
    p_document_sha256: documentSha256,
    p_error: message,
  });
  if (error) throw error;
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("confirmation_protocol_invalid");
  const row = data as Record<string, unknown>;
  const state = row.state;
  if ((state !== "pending" && state !== "queued" && state !== "failed")
    || typeof row.attempts !== "number" || !Number.isInteger(row.attempts) || row.attempts < 0
    || (action === "claim" ? typeof row.claimed !== "boolean" : typeof row.advanced !== "boolean")
    || (row.claimed === true && (typeof row.lease_until !== "string" || !row.lease_until))) {
    throw new Error("confirmation_protocol_invalid");
  }
  return { state, attempts: row.attempts, claimed: row.claimed === true, advanced: row.advanced === true,
    // Do not round PostgreSQL microseconds through a JavaScript Date.
    leaseUntil: typeof row.lease_until === "string" ? row.lease_until : null };
}

export async function attemptContractConfirmationDelivery(
  receipt: OnlineSignatureReceipt,
  deliver: Deliver,
): Promise<{ state: ContractConfirmationState; error: string | null }> {
  const claim = await advanceDelivery(receipt, "claim");
  if (!claim.claimed) return { state: claim.state, error: null };
  let documentSha256: string;
  try {
    documentSha256 = (await deliver(receipt)).documentSha256;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    try {
      const marked = await advanceDelivery(receipt, "failed", claim.leaseUntil, null, message);
      return { state: marked.state, error: marked.advanced ? message : `confirmation_lease_lost: ${message}` };
    } catch {
      return { state: "pending", error: `confirmation_failure_not_recorded: ${message}` };
    }
  }
  // Unknown provider outcomes retain the same existing idempotency key. A
  // stale worker cannot complete or reschedule a newer worker's lease.
  try {
    const marked = await advanceDelivery(receipt, "queued", claim.leaseUntil, documentSha256);
    return { state: marked.state, error: marked.advanced ? null : "confirmation_lease_lost" };
  } catch (error) {
    return { state: "pending", error: `confirmation_queued_but_state_not_recorded: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** Preclaim worker failures may record only after acquiring their own lease.
 * Caller-supplied attempt counts never override the authoritative locked row. */
export async function recordContractConfirmationFailure(
  receipt: Pick<OnlineSignatureReceipt, "company_id" | "request_id">,
  _previousAttempts: number,
  message: string,
): Promise<void> {
  try {
    const { data, error } = await supabaseService.from(TABLE).select("customer_contract_id")
      .eq("company_id", receipt.company_id).eq("signature_request_id", receipt.request_id).maybeSingle();
    if (error || !data?.customer_contract_id) return;
    const ref = { ...receipt, contract_id: String(data.customer_contract_id) };
    const claim = await advanceDelivery(ref, "claim");
    if (claim.claimed) await advanceDelivery(ref, "failed", claim.leaseUntil, null, message);
  } catch {
    // Isolate this row without a direct write, unowned retry or provider call.
  }
}

export async function loadContractConfirmationState(input: {
  companyId: string;
  signatureRequestId: string;
}): Promise<ContractConfirmationState | null> {
  const { data, error } = await supabaseService
    .from(TABLE)
    .select("state")
    .eq("company_id", input.companyId)
    .eq("signature_request_id", input.signatureRequestId)
    .maybeSingle();
  if (error) throw error;
  const state = data?.state;
  if (state === "queued") return readQueuedConfirmationOutcome(input);
  return state === "pending" || state === "failed" ? state : null;
}

const UNDELIVERED = new Set(["failed", "dead_letter", "cancelled", "bounced", "complained"]);

// PROD-104: "queued" säger bara att mejlet lades i kön. Köposten och loggen visar hur det gick.
async function readQueuedConfirmationOutcome(input: { companyId: string; signatureRequestId: string }): Promise<ContractConfirmationState | null> {
  const log = await tenantSelect(input.companyId, "communication_logs", "id,status")
    .eq("event_key", "contract.confirmation_sent")
    .eq("metadata->>signature_request_id", input.signatureRequestId)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (log.error) throw log.error;
  const entry = log.data as { id?: string; status?: string } | null;
  if (!entry) return "queued";
  const mail = await tenantSelect(input.companyId, "tenant_email_outbox", "status")
    .eq("communication_log_id", String(entry.id))
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (mail.error) throw mail.error;
  const outcomes = [String(entry.status ?? ""), String((mail.data as { status?: string } | null)?.status ?? "")];
  if (outcomes.some((status) => UNDELIVERED.has(status))) return "failed";
  // Osäker leverans är varken köad eller misslyckad: sidan säger att status saknas just nu.
  return outcomes.includes("delivery_uncertain") ? null : "queued";
}

/** Plattformens jobb söker över alla bolag. Varje rad läses och skrivs sedan med sitt eget bolag. */
const deliveries = () => supabaseService.from(TABLE).select("company_id,customer_contract_id,signature_request_id,attempts");

export async function listDueContractConfirmations(limit: number) {
  const { data, error } = await deliveries()
    .eq("state", "pending")
    .lte("next_attempt_at", new Date().toISOString())
    .order("next_attempt_at", { ascending: true })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map((row) => ({
    companyId: String(row.company_id),
    signatureRequestId: String(row.signature_request_id),
    attempts: Number(row.attempts ?? 0),
  }));
}

/** Bolagets bekräftelser som slutat försöka, för personalens lista. */
export async function listFailedConfirmations(companyId: string) {
  const failed = await tenantSelect(companyId, TABLE, "customer_contract_id,signature_request_id,updated_at").eq("state", "failed")
    .order("updated_at", { ascending: false }).limit(200);
  if (failed.error) throw failed.error;
  const rows = (failed.data ?? []) as unknown as Array<{ customer_contract_id: string; signature_request_id: string; updated_at: string }>;
  if (!rows.length) return [];
  const contracts = await tenantSelect(companyId, "customer_contracts", "id,customer_id,contract_name,contract_number")
    .in("id", rows.map((row) => row.customer_contract_id));
  if (contracts.error) throw contracts.error;
  const byId = new Map(((contracts.data ?? []) as unknown as Array<{ id: string; customer_id: string; contract_name: string | null; contract_number: string | null }>).map((row) => [row.id, row]));
  return rows.flatMap((row) => {
    const contract = byId.get(row.customer_contract_id);
    return contract ? [{ contractId: contract.id, customerId: contract.customer_id, requestId: row.signature_request_id, failedAt: row.updated_at,
      name: [contract.contract_name ?? "Elavtal", contract.contract_number].filter(Boolean).join(" · ") }] : [];
  });
}

/** PROD-84: personalen startar om försöken. Mejlet har samma nyckel, så kunden får det aldrig två gånger. Falskt om det redan pågår. */
export async function retryContractConfirmation(input: { companyId: string; contractId: string; requestId: string; actorUserId: string }): Promise<boolean> {
  const { data, error } = await supabaseService.rpc("gridex_retry_contract_confirmation_v1" as never, {
    p_company_id: input.companyId, p_contract_id: input.contractId, p_request_id: input.requestId, p_actor_user_id: input.actorUserId,
  } as never);
  if (error) throw error;
  return (data as unknown) === true;
}

/** Kvitton som slutat försöka och vars signerade avtal fortfarande saknar PDF. */
export async function listFailedConfirmationsWithoutDocument() {
  const { data, error } = await deliveries().eq("state", "failed").order("id", { ascending: true }).limit(1000);
  if (error) throw error;
  const byCompany = Map.groupBy(data ?? [], (row) => String(row.company_id));
  const missing: Array<{ companyId: string; customerId: string; contractId: string; signatureRequestId: string }> = [];
  for (const [companyId, rows] of byCompany) {
    for (let start = 0; start < rows.length; start += 100) {
      const part = rows.slice(start, start + 100);
      const contracts = await tenantSelect(companyId, "customer_contracts", "id,customer_id").eq("status", "signed").is("document_sha256", null)
        .in("id", part.map((row) => String(row.customer_contract_id)));
      if (contracts.error) throw contracts.error;
      for (const contract of (contracts.data ?? []) as unknown as Array<{ id: string; customer_id: string }>) {
        const row = part.find((item) => item.customer_contract_id === contract.id)!;
        missing.push({ companyId, customerId: contract.customer_id, contractId: contract.id, signatureRequestId: String(row.signature_request_id) });
      }
    }
  }
  return missing;
}
