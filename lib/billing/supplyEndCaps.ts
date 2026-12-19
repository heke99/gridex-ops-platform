import { supabaseService } from "@/lib/supabase/service";
import { tenantDb } from "@/lib/supabase/tenantDb";
import { contractBillingEnd, earliestMoveOutDay } from "./contractBillingEnd";
import { addDays, localDateBoundary, text, type JsonRecord, type SegmentEndCaps } from "./underlayIntervals";

const PAGE = 100;

export type StoredContractBillingEnd = {
  customerId: string;
  /** contract_last_billing_day_v1::text: a date, 'infinity' (no cap) or null (no extension). */
  contractLastDay: string | null;
  /** supply_billing_end_v1 of the contract's latest supply period. */
  billingLastDay: string | null;
  billingEndBasis: string | null;
};

type ContractBillingEndsRpc = {
  rpc(name: "gridex_read_contract_billing_ends_v1", args: { p_company_id: string; p_contract_ids: string[] }):
    PromiseLike<{ data: unknown; error: unknown }>;
};

/**
 * The database's own contract caps and billing ends
 * (public.gridex_read_contract_billing_ends_v1: company-scoped, service_role only).
 * The notice-period end comes from the stored notice receipt, so the application
 * never derives a different end than the store and the billing gate.
 */
export async function loadStoredContractBillingEnds(
  companyId: string,
  contractIds: string[],
): Promise<Map<string, StoredContractBillingEnd>> {
  const result = new Map<string, StoredContractBillingEnd>();
  const unique = [...new Set(contractIds.filter((id) => typeof id === "string" && id))].sort();
  const service = supabaseService as unknown as ContractBillingEndsRpc;
  for (let index = 0; index < unique.length; index += PAGE) {
    const batch = unique.slice(index, index + PAGE);
    const { data, error } = await service.rpc("gridex_read_contract_billing_ends_v1", { p_company_id: companyId, p_contract_ids: batch });
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error("contract_billing_end_read_invalid");
    for (const raw of data as JsonRecord[]) {
      const contractId = text(raw?.contract_id);
      const customerId = text(raw?.customer_id);
      if (!contractId || !customerId || !batch.includes(contractId) || result.has(contractId)) {
        throw new Error("contract_billing_end_read_invalid");
      }
      result.set(contractId, {
        customerId,
        contractLastDay: text(raw.contract_last_day),
        billingLastDay: text(raw.billing_last_day),
        billingEndBasis: text(raw.billing_end_basis),
      });
    }
  }
  return result;
}

function marketEndAfterCivilEnd(period: JsonRecord): boolean {
  const marketEnd = text(period.market_end_at);
  const endDate = text(period.end_date);
  return period.status === "ended" && marketEnd !== null && endDate !== null && /^\d{4}-\d{2}-\d{2}$/.test(endDate) &&
    Date.parse(marketEnd) > Date.parse(localDateBoundary(addDays(endDate, 1)));
}

/**
 * Owner decisions 2026-12-19: the billing caps for each period whose confirmed
 * market end is later than its civil end. Only the contract terminated with
 * supply_end is extended; its last billable day comes from the database
 * (contract_last_billing_day_v1: fixed term = ends_at, tillsvidare = stored
 * notice-period end or no cap without a notice). A move-out (planned move-out
 * end, move-out termination, site, customer; the earliest day) caps it. Every
 * read is scoped to the company.
 */
export async function loadSupplyEndCaps(companyId: string, periods: JsonRecord[]): Promise<Map<string, SegmentEndCaps>> {
  const result = new Map<string, SegmentEndCaps>();
  const extended = periods.filter(marketEndAfterCivilEnd);
  if (extended.length === 0) return result;
  const db = tenantDb(companyId);
  const read = async (table: string, columns: string, ids: string[]): Promise<Map<string, JsonRecord>> => {
    const rows = new Map<string, JsonRecord>();
    const unique = [...new Set(ids)].sort();
    for (let index = 0; index < unique.length; index += PAGE) {
      const response = await (db.from(table).select(columns) as ReturnType<ReturnType<typeof supabaseService.from>["select"]>)
        .in("id", unique.slice(index, index + PAGE));
      if (response.error) throw response.error;
      for (const row of (response.data ?? []) as unknown as JsonRecord[]) rows.set(String(row.id), row);
    }
    return rows;
  };
  const contracts = await read("customer_contracts", "id,customer_id,status,termination_reason,ends_at,ended_at,site_id,customer_site_id",
    extended.map((period) => text(period.contract_id)).filter((id): id is string => Boolean(id)));
  const siteOf = (period: JsonRecord) => {
    const contract = contracts.get(String(period.contract_id));
    return text(period.customer_site_id) ?? text(period.site_id) ?? text(contract?.customer_site_id) ?? text(contract?.site_id);
  };
  const sites = await read("customer_sites", "id,move_out_date",
    extended.map(siteOf).filter((id): id is string => Boolean(id)));
  const customers = await read("customers", "id,moved_out_at",
    extended.map((period) => text(period.customer_id)).filter((id): id is string => Boolean(id)));
  // Only an ordinary supply end (terminated with supply_end) is extended past
  // the civil end, as in gridex_billing_source.ordinary_ended_supply_v1.
  const ownContract = (period: JsonRecord) => {
    const contract = contracts.get(String(period.contract_id));
    return contract && text(contract.customer_id) === text(period.customer_id)
      && contract.status === "terminated" && contract.termination_reason === "supply_end" ? contract : null;
  };
  const stored = await loadStoredContractBillingEnds(companyId,
    extended.map(ownContract).filter((contract): contract is JsonRecord => Boolean(contract)).map((contract) => String(contract.id)));
  for (const period of extended) {
    const contract = contracts.get(String(period.contract_id));
    const moveOutDate = earliestMoveOutDay({
      period, contract, site: sites.get(siteOf(period) ?? ""), customer: customers.get(String(period.customer_id)),
    });
    const own = ownContract(period);
    const row = own ? stored.get(String(own.id)) : undefined;
    const contractEnd = own && row && row.customerId === text(own.customer_id)
      ? contractBillingEnd(own, row.contractLastDay) : { kind: "none" as const };
    result.set(String(period.id), {
      moveOutDate,
      contractEndDate: contractEnd.kind === "date" ? contractEnd.date : null,
      openEndedContract: contractEnd.kind === "open",
    });
  }
  return result;
}
