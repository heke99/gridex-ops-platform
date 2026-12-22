import { tenantSelect } from "@/lib/supabase/tenantQuery";
import { assertFrozenFeesComplete } from "@/lib/pricing/frozenFeeCompleteness";

type Row = Record<string, unknown>;

function record(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {};
}

/**
 * AVT-009: stops a signing link, or the import of an uploaded signed agreement, when the contract states fees its frozen price
 * lacks. Reads the same frozen price as billing: the bound contract price
 * snapshot, otherwise the snapshot stored on the contract row. A contract
 * without any frozen price is left to the signature command, which refuses it.
 */
export async function requireFrozenFeesForSigning(input: {
  companyId: string;
  customerId: string;
  contractId: string;
}, action: "signing" | "import" = "signing"): Promise<void> {
  const { data, error } = await tenantSelect(
    input.companyId,
    "customer_contracts",
    "id,energy_direction,contract_price_snapshot_id,price_snapshot,spot_markup_ore_per_kwh,variable_fee_ore_per_kwh,monthly_fee_sek,start_fee_sek,admin_fee_sek,break_fee_sek,green_fee_mode,green_fee_value,discount_value,optional_fee_lines",
  )
    .eq("customer_id", input.customerId)
    .eq("id", input.contractId)
    .maybeSingle();
  if (error) throw error;
  const contract = record(data);
  if (contract.energy_direction === "production") return;
  let snapshot = record(contract.price_snapshot);
  if (typeof contract.contract_price_snapshot_id === "string") {
    const bound = await tenantSelect(input.companyId, "contract_price_snapshots", "base_price_components_snapshot,price_components_snapshot,snapshot_json")
      .eq("contract_id", input.contractId)
      .eq("id", contract.contract_price_snapshot_id)
      .maybeSingle();
    if (bound.error) throw bound.error;
    if (bound.data) {
      const row = record(bound.data);
      snapshot = {
        ...record(row.snapshot_json),
        base_price_components_snapshot: row.base_price_components_snapshot,
        price_components_snapshot: row.price_components_snapshot,
      };
    }
  }
  if (Object.keys(snapshot).length === 0) return;
  // A one-off contract without any price rows: the import itself makes the rows from the contract's own fees.
  if (action === "import" && !(snapshot.price_components_snapshot ?? snapshot.price_components)) return;
  assertFrozenFeesComplete({ contract, snapshot }, action);
}
