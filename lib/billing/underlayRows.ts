// Rows of a billing month as underlayEngine.ts reads them: paged reads, the direction and the exact quantity.
import { supabaseService } from "@/lib/supabase/service";
import { loadQualifiedBillingValues } from "./sourceBasis";
import { newestDeliveries, readValueVersions } from "@/lib/billing/newestDeliveries";
import { type JsonRecord, quantityKwh, text } from "./underlayIntervals";

export function strictNumberOrNull(value: unknown): number | null {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim()
        ? Number(value.replace(",", "."))
        : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

export function absoluteQuantity(row: JsonRecord): string { const quantity = quantityKwh(row); return quantity.startsWith('-') ? quantity.slice(1) : quantity; }

export type EnergyDirection =
  | "consumption"
  | "production"
  | "consumption_correction";

export function normalizeEnergyDirection(row: JsonRecord): EnergyDirection {
  const explicit = text(row.direction)?.toLowerCase() ?? null;
  if (
    explicit &&
    ["production", "net_production", "export", "surplus"].includes(explicit)
  ) {
    return "production";
  }
  if (
    explicit &&
    [
      "consumption_correction",
      "negative_consumption",
      "correction",
    ].includes(explicit)
  ) {
    return "consumption_correction";
  }
  if (quantityKwh(row).startsWith('-')) return "consumption_correction";
  return "consumption";
}

export function normalizedBillingRow(row: JsonRecord): JsonRecord {
  const energyDirection = normalizeEnergyDirection(row);
  const explicitDirection = text(row.direction)?.toLowerCase() ?? null;
  return {
    ...row,
    direction: energyDirection,
    source_direction: explicitDirection,
    quantity_kwh: quantityKwh(row),
    unit: "kWh",
    energy_direction_inference:
      energyDirection === "consumption_correction" &&
      ![
        "consumption_correction",
        "negative_consumption",
        "correction",
      ].includes(explicitDirection ?? "")
        ? "negative_quantity"
        : "explicit",
  };
}

const PAGE_SIZE = 1_000;

export const RECONCILIATION_PAGE_SIZE = 100;

export async function paginatedRows<T extends JsonRecord>(
  loader: (
    from: number,
    to: number,
  ) => Promise<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const response = await loader(from, from + PAGE_SIZE - 1);
    if (response.error) throw response.error;
    const page = response.data ?? [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

export async function readReconciliationPages<T extends { id: string }>(
  load: (afterId: string | undefined) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = [];
  let afterId: string | undefined;
  for (;;) {
    const { data, error } = await load(afterId);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page);
    if (page.length < RECONCILIATION_PAGE_SIZE) return rows;
    afterId = page[page.length - 1].id;
  }
}

export async function loadNormalizedValues(
  companyId: string,
  start: string,
  end: string,
  meteringPointId?: string | null,
  customerId?: string | null,
): Promise<JsonRecord[]> {
  // The requested scope is applied before qualification so an unqualified source
  // outside the scope cannot stop a scoped run (OPS-1711-81).
  const rows = await paginatedRows<JsonRecord>(async (from, to) => {
    let query = supabaseService
      .from("normalized_metering_values")
      .select("id,source_message_id")
      .eq("company_id", companyId)
      .eq("revision_status", "current")
      .eq("billing_status", "billable")
      .eq("billing_gate_status", "eligible")
      .not("supply_period_id", "is", null)
      .lt("period_start", end)
      .gt("period_end", start);
    if (meteringPointId) query = query.eq("metering_point_id", meteringPointId);
    if (customerId) query = query.eq("customer_id", customerId);
    const response = await query
      .order("period_start", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);
    return {
      data: (response.data ?? []) as JsonRecord[],
      error: response.error,
    };
  });
  // Keep values of one source together without changing the returned row order.
  const sourceOf = new Map(rows.map(row => [String(row.id), String(row.source_message_id ?? "")]));
  const qualified = await loadQualifiedBillingValues(companyId, rows.map(row => String(row.id)), sourceOf);
  // En nyare leverans med annan upplösning ersätter den äldre för samma register och tid.
  return newestDeliveries(rows.map(row => qualified.get(String(row.id))!), (ids) => readValueVersions(companyId, ids));
}
