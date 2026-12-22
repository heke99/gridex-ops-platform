import { isReplacedUnderlay } from "@/lib/billing/underlayPeriodOverlap";
import { isFullMonthFee } from "@/lib/pricing/monthlyFee";
import { normalizePricingUnitForComponent } from "@/lib/pricing/unitConversion";
import type { BillingUnderlayInput, PriceComponent } from "@/lib/pricing/types";
import { tenantSelect } from "@/lib/supabase/tenantQuery";

// Two fees are charged once although several underlays are priced for the same month:
//  - the monthly fee (AVT-018): once per contract, metering point and month, also when the month is
//    billed in parts (monthlyFee.ts covers the parts the billing engine splits itself);
//  - a portfolio management fee per invoice: once on a consolidated invoice, not once per site.
// The underlay priced first carries the fee; the others leave it out while that price is in force.

type Row = Record<string, unknown>;
type StoredLine = { runId: string; componentCode: string; lineType: string; unit: string; amount: number; vatRate: number };

const text = (value: unknown): string | null => typeof value === "string" && value.trim() ? value.trim() : null;
const isRow = (value: unknown): value is Row => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function isMonthFee(component: PriceComponent): boolean {
  return component.amount > 0 && isFullMonthFee(
    component.unit === "sek_site_month" ? { ...component, unit: "sek_month" } : component);
}

function isPortfolioFeePerInvoice(component: PriceComponent): boolean {
  return component.amount > 0 &&
    [component.componentType, component.componentCode].includes("portfolio_management_fee") &&
    normalizePricingUnitForComponent(component) === "sek_invoice";
}

async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return Array.isArray(data) ? data.filter(isRow) : [];
}

function overlaps(left: Row, right: Row): boolean {
  const [leftStart, leftEnd, rightStart, rightEnd] =
    [left.billing_period_start, left.billing_period_end, right.billing_period_start, right.billing_period_end].map(text);
  // An unknown bound means the whole month.
  return (!leftStart || !rightEnd || leftStart < rightEnd) && (!rightStart || !leftEnd || rightStart < leftEnd);
}

const rebilledMonth = (row: Row): string | null =>
  text(row.rebilled_month) ?? (isRow(row.payload) ? text(row.payload.rebilled_month) : null);

/** The components to price on this underlay: without a fee that another underlay of the month already carries. */
export async function withoutFeesChargedElsewhere(input: {
  companyId: string;
  underlay: BillingUnderlayInput;
  underlayRow: Row;
  contract: Row | null;
  components: PriceComponent[];
}): Promise<PriceComponent[]> {
  const { companyId, underlay, underlayRow, contract, components } = input;
  const monthFee = components.some(isMonthFee);
  const portfolioFee = contract?.consolidated_invoice === true && components.some(isPortfolioFeePerInvoice);
  if ((!monthFee && !portfolioFee) || !underlay.customerId || underlay.reconciliationOf ||
      (underlay.energyDirection ?? "consumption") !== "consumption" || (underlay.settlementType ?? "invoice") !== "invoice") {
    return components;
  }
  // A period invoiced again after a credit is stored in a later month, but its fees belong to the month of the period.
  // The credited underlay it replaces no longer carries any fee.
  const ownMonth = rebilledMonth(underlayRow) ?? `${underlayRow.underlay_year}-${String(underlayRow.underlay_month).padStart(2, "0")}`;
  const [year, month] = ownMonth.split("-").map(Number);
  const columns = "id,contract_id,metering_point_id,billing_period_start,billing_period_end,status,readiness_status,energy_direction,settlement_type,rebilled_month:payload->>rebilled_month,rebill_of:payload->>rebill_of,billing_block_reason";
  const [stored, rebilled] = await Promise.all([
    rows(tenantSelect(companyId, "billing_underlays", columns).eq("customer_id", underlay.customerId).eq("underlay_year", year).eq("underlay_month", month)),
    rows(tenantSelect(companyId, "billing_underlays", columns).eq("customer_id", underlay.customerId).eq("payload->>rebilled_month", ownMonth)),
  ]);
  const replaced = new Set(rebilled.map((row) => row.rebill_of));
  const siblings = [...stored.filter((row) => !rebilledMonth(row)), ...rebilled]
    .filter((row) => text(row.id) && row.id !== underlayRow.id && !replaced.has(row.id) && !isReplacedUnderlay(row) &&
      (text(row.energy_direction) ?? "consumption") === "consumption" && (text(row.settlement_type) ?? "invoice") === "invoice");
  if (!siblings.length) return components;

  const runs = await rows(tenantSelect(companyId, "pricing_runs", "id,billing_underlay_id,status")
    .in("billing_underlay_id", siblings.map((row) => String(row.id))).in("status", ["success", "locked"]));
  const byId = new Map(siblings.map((row) => [String(row.id), row]));
  const carriers = new Map<string, { sibling: Row; locked: boolean }>();
  for (const run of runs) {
    const sibling = byId.get(String(run.billing_underlay_id));
    const locked = run.status === "locked";
    // An unlocked price counts only while its underlay can still become an invoice.
    if (sibling && (locked || (sibling.status === "validated" && sibling.readiness_status === "ready"))) {
      carriers.set(String(run.id), { sibling, locked });
    }
  }
  if (!carriers.size) return components;
  const lines: StoredLine[] = (await rows(tenantSelect(companyId, "pricing_preview_lines",
    "pricing_run_id,line_type,amount_ex_vat,vat_rate,metadata").in("pricing_run_id", [...carriers.keys()]).gt("amount_ex_vat", 0)))
    .map((row) => {
      const metadata = isRow(row.metadata) ? row.metadata : {};
      return {
        runId: String(row.pricing_run_id), lineType: String(row.line_type ?? ""),
        componentCode: text(metadata.component_code) ?? "", unit: text(metadata.normalized_pricing_unit) ?? "",
        amount: Number(metadata.input_amount ?? row.amount_ex_vat), vatRate: Number(row.vat_rate),
      };
    });

  const monthCarried = lines.some((line) => {
    const { sibling, locked } = carriers.get(line.runId)!;
    return ["monthly_fee", "fixed_monthly_fee"].some((code) => code === line.lineType || code === line.componentCode) &&
      line.unit === "sek_month" && sibling.contract_id === underlayRow.contract_id &&
      sibling.metering_point_id === underlayRow.metering_point_id && (locked || !overlaps(sibling, underlayRow));
  });
  const portfolioLines = portfolioFee ? lines.filter((line) => line.unit === "sek_invoice" &&
    [line.lineType, line.componentCode].includes("portfolio_management_fee")) : [];
  let consolidated = new Set<string>();
  if (portfolioLines.length) {
    const contractIds = [...new Set(portfolioLines.map((line) => text(carriers.get(line.runId)!.sibling.contract_id)).filter((id) => id !== null))];
    consolidated = new Set((await rows(tenantSelect(companyId, "customer_contracts", "id,consolidated_invoice").in("id", contractIds)))
      .filter((row) => row.consolidated_invoice === true).map((row) => String(row.id)));
  }
  const portfolioCarried = (component: PriceComponent) => portfolioLines.some((line) =>
    line.amount === component.amount && (line.vatRate > 0) === (component.vatApplicable !== false) &&
    consolidated.has(String(carriers.get(line.runId)!.sibling.contract_id)));
  return components.filter((component) =>
    !(monthCarried && isMonthFee(component)) && !(isPortfolioFeePerInvoice(component) && portfolioFee && portfolioCarried(component)));
}
