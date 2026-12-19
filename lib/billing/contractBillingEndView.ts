import { derivedBillingEndFromStored, type DerivedBillingEnd } from "./contractBillingEnd";
import { loadStoredContractBillingEnds } from "./supplyEndCaps";

type Row = Record<string, unknown>;

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * The billing end to show for each contract (staff customer card and portal):
 * the database's own supply_billing_end_v1 (notice-period end, contract end,
 * confirmed market end, supply end or move-out day), read for the company and
 * kept only for each contract's own customer. Contracts of another company are
 * never requested.
 */
export async function loadContractBillingEnds(
  companyId: string,
  contracts: Row[],
): Promise<Map<string, DerivedBillingEnd>> {
  const result = new Map<string, DerivedBillingEnd>();
  const own = contracts.filter((contract) => text(contract.id) && text(contract.customer_id)
    && (contract.company_id === undefined || contract.company_id === companyId));
  if (own.length === 0) return result;
  const stored = await loadStoredContractBillingEnds(companyId, own.map((contract) => String(contract.id)));
  for (const contract of own) {
    const row = stored.get(String(contract.id));
    if (!row || row.customerId !== text(contract.customer_id)) continue;
    result.set(String(contract.id), derivedBillingEndFromStored(row.billingLastDay, row.billingEndBasis));
  }
  return result;
}
