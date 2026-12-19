import { tenantDb } from "@/lib/supabase/tenantDb";
import type { supabaseService } from "@/lib/supabase/service";
import { derivedBillingEnd, earliestMoveOutDay, type DerivedBillingEnd } from "./contractBillingEnd";
import { loadContractNoticeFacts } from "./contractNoticeFacts";

type Row = Record<string, unknown>;
const PAGE = 100;

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * The billing end to show for each contract (staff customer card and portal), by
 * the same rule the underlay engine applies (derivedBillingEnd/contractBillingEnd):
 * notice-period end, confirmed market end, contract end or move-out day. Every read
 * is scoped to the company (tenantDb) and to each contract's own customer.
 */
export async function loadContractBillingEnds(
  companyId: string,
  contracts: Row[],
): Promise<Map<string, DerivedBillingEnd>> {
  const result = new Map<string, DerivedBillingEnd>();
  const own = contracts.filter((contract) => text(contract.id) && text(contract.customer_id)
    && (contract.company_id === undefined || contract.company_id === companyId));
  if (own.length === 0) return result;
  const db = tenantDb(companyId);
  const select = (table: string, columns: string) =>
    db.from(table).select(columns) as ReturnType<ReturnType<typeof supabaseService.from>["select"]>;
  const readIn = async (table: string, columns: string, column: string, ids: string[]): Promise<Row[]> => {
    const rows: Row[] = [];
    const unique = [...new Set(ids)].sort();
    for (let index = 0; index < unique.length; index += PAGE) {
      const response = await select(table, columns).in(column, unique.slice(index, index + PAGE));
      if (response.error) throw response.error;
      rows.push(...((response.data ?? []) as unknown as Row[]));
    }
    return rows;
  };
  const contractIds = own.map((contract) => String(contract.id));
  const periods = await readIn("customer_supply_periods",
    "id,customer_id,contract_id,site_id,customer_site_id,status,start_date,end_date,market_end_at,metadata",
    "contract_id", contractIds);
  const latestPeriod = new Map<string, Row>();
  for (const contract of own) {
    const candidates = periods
      .filter((period) => period.contract_id === contract.id && period.customer_id === contract.customer_id
        && period.status !== "cancelled")
      .sort((a, b) => String(b.start_date ?? "").localeCompare(String(a.start_date ?? "")));
    if (candidates[0]) latestPeriod.set(String(contract.id), candidates[0]);
  }
  const siteOf = (contract: Row) => {
    const period = latestPeriod.get(String(contract.id));
    return text(period?.customer_site_id) ?? text(period?.site_id) ?? text(contract.customer_site_id) ?? text(contract.site_id);
  };
  const sites = new Map((await readIn("customer_sites", "id,move_out_date", "id",
    own.map(siteOf).filter((id): id is string => Boolean(id)))).map((row) => [String(row.id), row]));
  const customers = new Map((await readIn("customers", "id,moved_out_at", "id",
    own.map((contract) => String(contract.customer_id)))).map((row) => [String(row.id), row]));
  const notices = await loadContractNoticeFacts(companyId,
    own.map((contract) => ({ id: String(contract.id), customerId: text(contract.customer_id) })));
  for (const contract of own) {
    const supply = latestPeriod.get(String(contract.id)) ?? null;
    const moveOutDate = earliestMoveOutDay({
      period: supply ?? { customer_id: contract.customer_id },
      contract,
      site: sites.get(siteOf(contract) ?? ""),
      customer: customers.get(String(contract.customer_id)),
    });
    result.set(String(contract.id), derivedBillingEnd({
      contract, notice: notices.get(String(contract.id)) ?? null, supply, moveOutDate,
    }));
  }
  return result;
}
