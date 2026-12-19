import { tenantDb } from "@/lib/supabase/tenantDb";
import type { supabaseService } from "@/lib/supabase/service";
import type { ContractNoticeFact } from "./contractBillingEnd";

type Row = Record<string, unknown>;
const PAGE = 100;
const FINAL_EVENTS = ["terminated", "cancelled", "expired"];

/**
 * The latest registered termination notice per contract, read within the company
 * (customer_contract_events, tenantDb). A notice registered after a final event of
 * the same contract is marked registeredOnFinalContract: the database stores no
 * planned contract end for it (gridex_contract_notice_receipts), so it gives no
 * billing extension.
 */
export async function loadContractNoticeFacts(
  companyId: string,
  contracts: Array<{ id: string; customerId: string | null }>,
): Promise<Map<string, ContractNoticeFact>> {
  const result = new Map<string, ContractNoticeFact>();
  const owner = new Map(contracts.filter((c) => c.customerId).map((c) => [c.id, c.customerId]));
  const ids = [...owner.keys()].sort();
  if (ids.length === 0) return result;
  const db = tenantDb(companyId);
  const events: Row[] = [];
  for (let index = 0; index < ids.length; index += PAGE) {
    const response = await (db.from("customer_contract_events")
      .select("id,customer_contract_id,customer_id,event_type,happened_at,created_at") as ReturnType<ReturnType<typeof supabaseService.from>["select"]>)
      .in("customer_contract_id", ids.slice(index, index + PAGE))
      .in("event_type", ["termination_notice_received", ...FINAL_EVENTS]);
    if (response.error) throw response.error;
    events.push(...((response.data ?? []) as unknown as Row[]));
  }
  const order = (row: Row) => `${String(row.created_at ?? "")}|${String(row.id ?? "")}`;
  for (const id of ids) {
    const own = events
      .filter((row) => row.customer_contract_id === id && row.customer_id === owner.get(id))
      .sort((a, b) => order(a).localeCompare(order(b)));
    const notice = own.filter((row) => row.event_type === "termination_notice_received" && typeof row.happened_at === "string").at(-1);
    if (!notice) continue;
    const finalBefore = own.some((row) => FINAL_EVENTS.includes(String(row.event_type)) && order(row) < order(notice));
    result.set(id, { receivedAt: String(notice.happened_at), registeredOnFinalContract: finalBefore });
  }
  return result;
}
