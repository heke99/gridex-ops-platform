// Settlement of preliminary invoices, and the periods invoiced again, for underlayEngine.ts.
import { supabaseService } from "@/lib/supabase/service";
import { tenantDb } from "@/lib/supabase/tenantDb";
import { tenantSelect } from "@/lib/supabase/tenantQuery";
import { isPriceArea } from "@/lib/pricing/types";
import { getBillingPeriodLock } from "@/lib/billing/invoiceReadiness";
import { sumUtiltsDecimals } from "@/lib/ediel/utilts/exactDecimal";
import { type JsonRecord, clipMeteringRowToSegment, instantMicros, object, quantityKwh, text, validateIntervalCoverage } from "./underlayIntervals";
import { RECONCILIATION_PAGE_SIZE, absoluteQuantity, loadNormalizedValues, normalizeEnergyDirection, normalizedBillingRow, paginatedRows, readReconciliationPages } from "./underlayRows";
import { isReplacedUnderlay } from "./underlayPeriodOverlap";
import { type UnderlayResult } from "./underlayPriceWindows";

const ESTIMATE_SOURCE_SYSTEMS = ["consumption_estimate", "normalized_metering_values+consumption_estimate"];

function isFinalPeriodLock(status: unknown): boolean {
  return ["locked", "exported", "closed"].includes(String(status ?? "").toLowerCase());
}

/** A locked estimate can be reviewed after final values arrive. The financial
 * correction owner must bind the original invoice before either leg is made. */
export async function reviewLockedEstimateReconciliations(input: {
  companyId: string;
  year: number;
  month: number;
  customerScope: string | null;
  meteringPointScope: string | null;
  actorUserId: string | null;
}): Promise<UnderlayResult[]> {
  const reviews: UnderlayResult[] = [];
  const estimates = await readReconciliationPages((afterId) => {
    let query = supabaseService
      .from("billing_underlays")
      .select("id,underlay_year,underlay_month,payload,customer_id,metering_point_id,supply_period_id,contract_id,site_id,customer_site_id,pricing_snapshot_id,contract_price_snapshot_id,price_plan_id,price_plan_version_id,price_book_id,campaign_id,price_area,pricing_snapshot,billing_block_reason")
      .eq("company_id", input.companyId)
      .eq("energy_direction", "consumption")
      .in("source_system", ESTIMATE_SOURCE_SYSTEMS)
      .or(`underlay_year.lt.${input.year},and(underlay_year.eq.${input.year},underlay_month.lt.${input.month})`)
      .order("id", { ascending: true })
      .limit(RECONCILIATION_PAGE_SIZE);
    if (input.customerScope) query = query.eq("customer_id", input.customerScope);
    if (input.meteringPointScope) query = query.eq("metering_point_id", input.meteringPointScope);
    return afterId ? query.gt("id", afterId) : query;
  });
  // A replaced estimate is history: the underlay that took its place is the one to settle.
  const candidates = estimates.filter((row) => !isReplacedUnderlay(row));
  if (candidates.length === 0) return reviews;

  const byOriginal = new Map<string, JsonRecord[]>();
  for (let index = 0; index < candidates.length; index += RECONCILIATION_PAGE_SIZE) {
    const originalIds = candidates.slice(index, index + RECONCILIATION_PAGE_SIZE).map(({ id }) => id);
    const existing = await readReconciliationPages((afterId) => {
      const query = supabaseService
        .from("billing_underlays")
        .select("id,payload,source_system,customer_id,metering_point_id,supply_period_id,contract_id,underlay_year,underlay_month,energy_direction,settlement_type")
        .eq("company_id", input.companyId)
        .in("payload->>reconciliation_of", originalIds)
        .order("id", { ascending: true })
        .limit(RECONCILIATION_PAGE_SIZE);
      return afterId ? query.gt("id", afterId) : query;
    });
    for (const row of existing) {
      const originalId = text(object(row.payload).reconciliation_of);
      if (!originalId) continue;
      const prior = byOriginal.get(originalId);
      if (prior) prior.push(row);
      else byOriginal.set(originalId, [row]);
    }
  }

  const lockByMonth = new Map<string, boolean>();
  for (const original of candidates) {
    const originalId = String(original.id);
    const payload = object(original.payload);
    const periodStart = text(payload.billing_period_start_instant);
    const periodEnd = text(payload.billing_period_end_instant);
    const exactStart = periodStart ? instantMicros(periodStart) : null;
    const exactEnd = periodEnd ? instantMicros(periodEnd) : null;
    const prior = byOriginal.get(originalId) ?? [];
    const credit = prior.find((row) => object(row.payload).reconciliation_role === "credit_preliminary" &&
      row.energy_direction === "consumption_correction" && row.settlement_type === "credit_invoice");
    const charge = prior.find((row) => object(row.payload).reconciliation_role === "charge_final" &&
      row.energy_direction === "consumption" && row.settlement_type === "invoice");
    if (prior.length === 2 && credit && charge &&
      credit.underlay_year === charge.underlay_year && credit.underlay_month === charge.underlay_month &&
      exactStart !== null && exactEnd !== null && exactEnd > exactStart &&
      prior.every((row) => {
        const priorPayload = object(row.payload);
        return row.source_system === "consumption_estimate_reconciliation" &&
          row.customer_id === original.customer_id && row.metering_point_id === original.metering_point_id &&
          row.supply_period_id === original.supply_period_id && row.contract_id === original.contract_id &&
          instantMicros(text(priorPayload.billing_period_start_instant) ?? "") === exactStart &&
          instantMicros(text(priorPayload.billing_period_end_instant) ?? "") === exactEnd;
      })) continue;
    const originalMonth = `${original.underlay_year}-${String(original.underlay_month).padStart(2, "0")}`;
    if (!lockByMonth.has(originalMonth)) {
      const lock = await getBillingPeriodLock({ companyId: input.companyId, billingMonth: originalMonth });
      lockByMonth.set(originalMonth, isFinalPeriodLock(lock?.status));
    }
    // An open and unbilled estimate is simply regenerated with the final values instead. An issued one is settled
    // whether or not its month is locked: the month is normally still open when the values arrive.
    if (!lockByMonth.get(originalMonth) && await isUnbilledUnderlay(input.companyId, originalId)) continue;
    if (prior.length > 0) {
      reviews.push({ underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
        sourceRows: 0,
        warnings: [`reconciliation_pair_incomplete: Den sparade avstämningen för underlag ${originalId} behöver granskas som kredit och omdebitering.`] });
      continue;
    }

    const meteringPointId = text(original.metering_point_id);
    if (!periodStart || !periodEnd || !meteringPointId) continue;

    const observedRows = (await loadNormalizedValues(input.companyId, periodStart, periodEnd, meteringPointId))
      .filter((row) => text(row.metering_point_id) === meteringPointId)
      .filter((row) => normalizeEnergyDirection(row) === "consumption");
    if (observedRows.length === 0) continue;
    const customerId = text(original.customer_id);
    const supplyPeriodId = text(original.supply_period_id);
    const finalRows = observedRows
      .filter((row) => customerId !== null && supplyPeriodId !== null &&
        text(row.company_id) === input.companyId &&
        text(row.customer_id) === customerId && text(row.supply_period_id) === supplyPeriodId)
      .map((row) => clipMeteringRowToSegment(row, periodStart, periodEnd))
      .filter((row): row is JsonRecord => Boolean(row))
      .map(normalizedBillingRow);
    const issues: string[] = [];
    if (finalRows.length === 0) {
      issues.push("reconciliation_scope_mismatch: Slutvärdena behöver styrkas för originalets kund och leveransperiod.");
    } else if (finalRows.some((row) => object(row.metadata).partial_source_interval === true)) {
      issues.push("source_interval_requires_finer_data: Slutvärdena behöver styrka exakt samma period som det låsta originalet.");
    } else {
      issues.push(...validateIntervalCoverage(finalRows, periodStart, periodEnd).warnings);
      if (finalRows.some((row) => {
        const basis = object(row.billing_source_basis);
        return basis.qualified !== true || basis.qualityEstablished !== true || basis.quality !== null;
      })) {
        issues.push("reconciliation_quality_not_final: Slutvärdenas kvalitet behöver styrkas.");
      }
    }
    if (issues.length > 0) {
      reviews.push({ underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
        sourceRows: observedRows.length, warnings: issues });
      continue;
    }

    const itemsResult = await supabaseService
      .from("billing_underlay_items")
      .select("source_normalized_metering_value_id,source_table")
      .eq("company_id", input.companyId)
      .eq("billing_underlay_id", originalId)
      .order("source_normalized_metering_value_id", { ascending: true, nullsFirst: true })
      .limit(1);
    if (itemsResult.error) throw itemsResult.error;
    const firstItem = itemsResult.data?.[0];
    // N26: an approved estimate has its own evidence instead of a metering value.
    const missingSource = !firstItem?.source_normalized_metering_value_id &&
      !(firstItem?.source_table === "consumption_estimate" && text(object(payload.estimate).approval_id));
    if (missingSource) {
      reviews.push({ underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
        sourceRows: finalRows.length,
        warnings: [`reconciliation_credit_origin_unavailable: Det låsta originalets kreditkälla behöver styrkas före kreditering och omdebitering av underlag ${originalId}.`] });
      continue;
    }
    // FK-12 P7 (owner decision 2026-12-19): the issued preliminary invoice and
    // its stored lines are the credit authority. The pair is stored at once:
    // the credit takes exactly those lines, the final invoice is recalculated.
    const issued = await issuedPreliminaryInvoice(input.companyId, originalId, customerId);
    // Invoiced again after a full credit: the new invoice already has the metered values.
    if (issued.kind === "missing" && await isRebilled(input.companyId, originalId)) continue;
    if (issued.kind !== "found") {
      reviews.push({ underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
        sourceRows: finalRows.length,
        warnings: [issued.kind === "missing"
          ? `reconciliation_credit_issued_basis_required: Den preliminära fakturan för underlag ${originalId} är inte utfärdad. Avstämningen väntar på den utfärdade fakturan och dess sparade rader.`
          : issued.kind === "ambiguous"
            ? `reconciliation_credit_invoice_ambiguous: Underlag ${originalId} har flera utfärdade fakturor. Avstämningen behöver granskas.`
            : `reconciliation_credit_lines_missing: Den utfärdade preliminära fakturan för underlag ${originalId} saknar sparade fakturarader.`] });
      continue;
    }
    const finalCharge = reconciliationChargeCommand({
      original, originalId, finalRows, invoiceId: issued.invoiceId, year: input.year, month: input.month,
      periodStart, periodEnd,
    });
    const stored = await supabaseService.rpc("gridex_store_preliminary_reconciliation_v1", {
      p_company_id: input.companyId,
      p_original_underlay_id: originalId,
      p_invoice_id: issued.invoiceId,
      p_charge: finalCharge,
      p_actor_user_id: input.actorUserId,
    });
    if (stored.error) {
      const refusal = object(stored.error);
      const message = text(refusal.message) ?? "";
      if (!["22023", "23505", "23514", "55000"].includes(String(refusal.code)) ||
        !/^(preliminary_reconciliation_|billing_)/.test(message)) throw stored.error;
      reviews.push({ underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
        sourceRows: finalRows.length,
        warnings: [`reconciliation_pair_refused: Avstämningen av underlag ${originalId} nekades (${message}) och behöver granskas.`] });
      continue;
    }
    const pair = object(stored.data);
    const creditId = text(pair.creditUnderlayId), chargeId = text(pair.chargeUnderlayId);
    if (!creditId || !chargeId) throw new Error("preliminary_reconciliation_result_invalid");
    for (const underlayId of [creditId, chargeId]) {
      reviews.push({ underlayId, status: "ready_for_pricing", sourceTable: "normalized_metering_values",
        sourceRows: underlayId === chargeId ? finalRows.length : 0, warnings: [] });
    }
  }
  return reviews;
}

/** Neither price-locked nor on an invoice: the month's own run can still replace it. */
async function isUnbilledUnderlay(companyId: string, underlayId: string): Promise<boolean> {
  const [runs, invoices] = await Promise.all([
    tenantSelect(companyId, "pricing_runs", "id").eq("billing_underlay_id", underlayId).eq("status", "locked").limit(1),
    tenantSelect(companyId, "customer_invoices", "id").eq("billing_underlay_id", underlayId).neq("status", "cancelled").limit(1),
  ]);
  if (runs.error) throw runs.error;
  if (invoices.error) throw invoices.error;
  return (runs.data ?? []).length === 0 && (invoices.data ?? []).length === 0;
}

async function isRebilled(companyId: string, underlayId: string): Promise<boolean> {
  const { data, error } = await tenantSelect(companyId, "billing_underlays", "id,billing_block_reason").eq("payload->>rebill_of", underlayId);
  if (error) throw error;
  return ((data ?? []) as unknown[]).some((row) => !isReplacedUnderlay(row));
}

/** The planned underlays without the periods that have been invoiced again on an underlay of their own (invoiceRebill.ts). */
export async function withoutRebilledPeriods<T extends { underlay: JsonRecord }>(companyId: string, billingMonth: string, stores: T[]): Promise<T[]> {
  if (stores.length === 0) return stores;
  const rebilled = await paginatedRows<JsonRecord>(async (from, to) => {
    const { data, error } = await tenantSelect(companyId, "billing_underlays", "customer_id,metering_point_id,energy_direction,payload,billing_block_reason")
      .eq("payload->>rebilled_month", billingMonth).order("id", { ascending: true }).range(from, to);
    return { data: (data ?? []) as unknown as JsonRecord[], error };
  });
  return stores.filter(({ underlay }) => !rebilled.some((row) => {
    const payload = object(row.payload);
    return !isReplacedUnderlay(row) && payload.rebilled_month === billingMonth && row.customer_id === underlay.customer_id && row.metering_point_id === underlay.metering_point_id && row.energy_direction === underlay.energy_direction &&
      Date.parse(String(payload.billing_period_start_instant)) < Date.parse(String(underlay.billing_period_end)) &&
      Date.parse(String(payload.billing_period_end_instant)) > Date.parse(String(underlay.billing_period_start));
  }));
}

const ISSUED_INVOICE_STATUSES = ["issued", "sent", "paid", "overdue"];

/** The single issued invoice of a preliminary underlay, read within the company. */
async function issuedPreliminaryInvoice(
  companyId: string,
  underlayId: string,
  customerId: string | null,
): Promise<{ kind: "found"; invoiceId: string } | { kind: "missing" | "ambiguous" | "lines_missing" }> {
  if (!customerId) return { kind: "missing" };
  const db = tenantDb(companyId);
  const invoices = await (db.from("customer_invoices").select("id,source_system") as
      ReturnType<ReturnType<typeof supabaseService.from>["select"]>)
    .eq("billing_underlay_id", underlayId)
    .eq("customer_id", customerId)
    .in("status", ISSUED_INVOICE_STATUSES)
    .order("id", { ascending: true })
    .limit(2);
  if (invoices.error) throw invoices.error;
  const rows = ((invoices.data ?? []) as JsonRecord[])
    .filter((row) => !["invoice_group_v1", "invoice_price_series_test_v1"].includes(String(row.source_system)));
  if (rows.length === 0) return { kind: "missing" };
  if (rows.length > 1) return { kind: "ambiguous" };
  const invoiceId = String(rows[0].id);
  const lines = await (db.from("customer_invoice_lines").select("id") as
      ReturnType<ReturnType<typeof supabaseService.from>["select"]>)
    .eq("invoice_id", invoiceId)
    .limit(1);
  if (lines.error) throw lines.error;
  return (lines.data ?? []).length > 0 ? { kind: "found", invoiceId } : { kind: "lines_missing" };
}

/** The final invoice of a reconciled preliminary period: the final metered values. */
function reconciliationChargeCommand(input: {
  original: JsonRecord;
  originalId: string;
  finalRows: JsonRecord[];
  invoiceId: string;
  year: number;
  month: number;
  periodStart: string;
  periodEnd: string;
}): { underlay: JsonRecord; items: JsonRecord[] } {
  const { original } = input;
  const customerId = text(original.customer_id);
  const meteringPointId = text(original.metering_point_id);
  const contractId = text(original.contract_id);
  const siteId = text(original.site_id) ?? text(original.customer_site_id);
  const customerSiteId = text(original.customer_site_id) ?? siteId;
  const priceArea = text(original.price_area);
  const reconciledMonth = `${original.underlay_year}-${String(original.underlay_month).padStart(2, "0")}`;
  const items = input.finalRows.map((row) => ({
    source_normalized_metering_value_id: text(row.id),
    customer_id: customerId,
    customer_site_id: customerSiteId,
    site_id: siteId,
    metering_point_id: meteringPointId,
    contract_id: contractId,
    price_plan_id: text(original.price_plan_id),
    price_plan_version_id: text(original.price_plan_version_id),
    price_book_id: text(original.price_book_id),
    campaign_id: text(original.campaign_id),
    facility_id: text(row.facility_id),
    price_area: priceArea,
    grid_area: text(row.grid_area),
    source_table: "normalized_metering_values",
    source_transaction_reference: text(row.source_transaction_reference),
    source_line_reference: text(row.source_line_reference),
    period_start: row.period_start,
    period_end: row.period_end,
    quantity: absoluteQuantity(row),
    quantity_kwh: absoluteQuantity(row),
    energy_direction: "consumption",
    settlement_type: "invoice",
    unit: "kWh",
    product_code: text(row.product_code),
    register_code: text(row.register_code),
    quality_code: text(row.quality_status),
    resolution: text(row.resolution),
    status: "ready_for_pricing",
    warnings: [],
    metadata: {
      source_row_id: text(row.id),
      source_metering_value_id: text(row.source_metering_value_id),
      source_message_id: text(row.source_message_id),
      revision_number: row.revision_number ?? null,
      billing_gate_snapshot: object(row.billing_gate_snapshot),
      source_basis: row.billing_source_basis,
      energy_direction: "consumption",
      original_quantity_kwh: quantityKwh(row),
      reconciliation_of: input.originalId,
    },
  }));
  const now = new Date().toISOString();
  return {
    underlay: {
      customer_id: customerId,
      site_id: siteId,
      customer_site_id: customerSiteId,
      metering_point_id: meteringPointId,
      supply_period_id: text(original.supply_period_id),
      contract_id: contractId,
      customer_contract_id: contractId,
      pricing_snapshot_id: text(original.pricing_snapshot_id),
      price_plan_id: text(original.price_plan_id),
      price_plan_version_id: text(original.price_plan_version_id),
      price_book_id: text(original.price_book_id),
      contract_price_snapshot_id: text(original.contract_price_snapshot_id),
      billing_block_reason: null,
      campaign_id: text(original.campaign_id),
      price_area: isPriceArea(priceArea) ? priceArea : null,
      energy_direction: "consumption",
      settlement_type: "invoice",
      underlay_month: input.month,
      underlay_year: input.year,
      billing_period_start: input.periodStart,
      billing_period_end: input.periodEnd,
      status: "validated",
      readiness_status: "ready",
      readiness_issues: [],
      total_kwh: sumUtiltsDecimals(input.finalRows.map(absoluteQuantity)),
      currency: "SEK",
      source_system: "consumption_estimate_reconciliation",
      source_meter_value_count: input.finalRows.length,
      missing_values_count: 0,
      payload: {
        reconciliation_of: input.originalId,
        reconciliation_role: "charge_final",
        reconciled_month: reconciledMonth,
        credited_invoice_id: input.invoiceId,
        source_row_ids: input.finalRows.map((row) => text(row.id)),
        supply_period_id: text(original.supply_period_id),
        generated_from: "normalized_metering_values",
        energy_direction: "consumption",
        settlement_type: "invoice",
        timezone: "Europe/Stockholm",
      },
      pricing_snapshot: object(original.pricing_snapshot),
      received_at: now,
      validated_at: now,
    },
    items,
  };
}
