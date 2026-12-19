import { spotIntervalResolution } from "@/lib/pricing/spotIntervalResolution";
import { isCanonicalUtiltsDecimal } from "@/lib/ediel/utilts/exactDecimal";
import { resolveContractStartDate } from "@/lib/customer-contracts/operationalDates";
import { supabaseService } from "@/lib/supabase/service";
import { tenantDb } from "@/lib/supabase/tenantDb";
import {
  isPriceArea,
  normalizeBillingMonth,
  type BillingUnderlayInput,
  type PriceArea,
  type PricingPreviewResult,
  type UnfinalizedPricingLine,
} from "@/lib/pricing/types";
import { calculateBasePrice } from "@/lib/pricing/basePriceCalculator";
import { calculatePriceComponents } from "@/lib/pricing/priceComponentCalculator";
import { finalizePricingPreview } from "@/lib/pricing/pricePreviewBuilder";
import {
  addInvoiceDecimals, divideInvoiceDecimals, invoiceDecimal, invoiceSourceDecimal,
} from "@/lib/pricing/exactInvoiceDecimal";
import {
  resolveBasePriceSourceValues,
  resolvePricingConfiguration,
} from "@/lib/pricing/priceSourceResolver";
import { ensureSpotPricesForBillingMonth } from "@/lib/pricing/spot/spotImportScheduler";
import { assertBillingPeriodOpen } from "@/lib/billing/invoiceReadiness";
import {
  stockholmDateForInstant,
  stockholmLocalToUtc,
  stockholmMonthBounds,
  strictIsoDate,
} from "@/lib/time/stockholm";
import {
  resolveIntervalSpotPricing,
  type IntervalPriceEvidence,
  type IntervalInputSnapshot,
} from "@/lib/pricing/intervalPricing";
import { buildProductionSettlement } from "@/lib/pricing/productionSettlement";
import {
  buildConsumptionCorrectionLines,
  isConsumptionCorrectionVariableComponent,
} from "@/lib/pricing/consumptionCorrectionSettlement";

function numberValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function dateFromUnderlayMonth(
  year: unknown,
  month: unknown,
): {
  start: string;
  end: string;
  startDate: string;
  endDate: string;
  billingMonth: string;
} | null {
  const y = numberValue(year);
  const m = numberValue(month);
  if (!y || !m || m < 1 || m > 12) return null;
  const billingMonth = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`;
  const bounds = stockholmMonthBounds(billingMonth);
  return {
    start: bounds.start,
    end: bounds.end,
    startDate: bounds.startDate,
    endDate: bounds.endDateExclusive,
    billingMonth,
  };
}

function underlayIntervalPeriod(
  underlay: Record<string, unknown>,
  period: NonNullable<ReturnType<typeof dateFromUnderlayMonth>>,
): { start: string; end: string } {
  const payload = isObject(underlay.payload) ? underlay.payload : {};
  const explicitStart = payload.billing_period_start_instant;
  const explicitEnd = payload.billing_period_end_instant;
  const hasExplicitPeriod = explicitStart !== undefined || explicitEnd !== undefined;
  const instant = (value: unknown, field: string): string => {
    const text = stringValue(value);
    if (!text || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(text)
      || !Number.isFinite(Date.parse(text))) {
      throw new Error(`Fakturaperiodens ${field} saknar en giltig tidpunkt med tidszon.`);
    }
    return text;
  };
  const legacyBoundary = (value: unknown, fallback: string, field: string): string => {
    const text = stringValue(value);
    if (!text) return fallback;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return instant(text, field);
    const [year, month, day] = strictIsoDate(text, field).split("-").map(Number);
    return stockholmLocalToUtc({ year, month, day }).toISOString();
  };
  const start = hasExplicitPeriod
    ? instant(explicitStart, "billing_period_start_instant")
    : legacyBoundary(underlay.billing_period_start, period.start, "billing_period_start");
  const end = hasExplicitPeriod
    ? instant(explicitEnd, "billing_period_end_instant")
    : legacyBoundary(underlay.billing_period_end, period.end, "billing_period_end");
  if (Date.parse(end) <= Date.parse(start)) {
    throw new Error("Fakturaperiodens slut måste ligga efter dess början.");
  }
  if (hasExplicitPeriod) {
    if ((payload.billing_period_timezone !== undefined && payload.billing_period_timezone !== "Europe/Stockholm")
      || (payload.billing_period_end_exclusive !== undefined && payload.billing_period_end_exclusive !== true)) {
      throw new Error("Fakturaperiodens tidszon eller exklusiva slutgräns är ogiltig.");
    }
    for (const [field, boundary] of [["billing_period_start", start], ["billing_period_end", end]] as const) {
      const civilDate = stringValue(underlay[field]);
      if (civilDate && /^\d{4}-\d{2}-\d{2}$/.test(civilDate)
        && strictIsoDate(civilDate, field) !== stockholmDateForInstant(boundary)) {
        throw new Error("Fakturaperiodens bevarade tidpunkt motsäger dess svenska kalenderdatum.");
      }
    }
  }
  return { start, end };
}

async function loadBillingUnderlay(
  companyId: string,
  billingUnderlayId: string,
): Promise<Record<string, unknown>> {
  const { data, error } = await supabaseService
    .from("billing_underlays")
    .select("*")
    .eq("company_id", companyId)
    .eq("id", billingUnderlayId)
    .single();
  if (error) throw error;
  return data as Record<string, unknown>;
}

const CREDITABLE_PRELIMINARY_STATUSES = new Set(["issued", "sent", "paid", "overdue"]);
const RECONCILIATION_CREDIT_BASIS_INVALID =
  "reconciliation_credit_basis_invalid: Krediten av den preliminära fakturan kräver fakturans egna sparade rader i samma bolag.";

function minorUnits(value: unknown): number | null {
  const parsed = numberValue(value);
  if (parsed === null) return null;
  const minor = Math.round(parsed * 100);
  return Math.abs(parsed * 100 - minor) < 1e-6 ? minor : null;
}

const negatedMinor = (minor: number) => (minor === 0 ? 0 : -minor) / 100;

/**
 * FK-12 P7 (owner decision 2026-12-19): the credit of a preliminary invoice is
 * exactly the issued invoice's stored lines (customer_invoice_lines, already
 * capped), negated line by line. It is never recalculated from the price list.
 */
async function storedPreliminaryCredit(
  companyId: string,
  underlayRow: Record<string, unknown>,
  underlay: BillingUnderlayInput,
  periodLabel: string,
): Promise<PricingPreviewResult> {
  const failed = (): PricingPreviewResult => finalizePricingPreview({
    billingUnderlayId: underlay.billingUnderlayId ?? null,
    lines: [],
    warnings: [],
    errors: [RECONCILIATION_CREDIT_BASIS_INVALID],
  });
  const payload = isObject(underlayRow.payload) ? underlayRow.payload : {};
  const invoiceId = stringValue(payload.credited_invoice_id);
  const expectedLines = numberValue(payload.credited_line_count);
  if (!invoiceId || !underlay.reconciliationOf || !underlay.customerId || expectedLines === null || expectedLines < 1)
    return failed();
  const db = tenantDb(companyId);
  const invoiceRead = await (db.from("customer_invoices")
    .select("id,customer_id,billing_underlay_id,status,invoice_number,source_system,amount_ex_vat,vat_amount,amount_inc_vat") as
      ReturnType<ReturnType<typeof supabaseService.from>["select"]>)
    .eq("id", invoiceId)
    .maybeSingle();
  if (invoiceRead.error) throw invoiceRead.error;
  const invoice = isObject(invoiceRead.data) ? invoiceRead.data : null;
  if (!invoice || stringValue(invoice.billing_underlay_id) !== underlay.reconciliationOf
    || stringValue(invoice.customer_id) !== underlay.customerId
    || !CREDITABLE_PRELIMINARY_STATUSES.has(String(invoice.status))
    || ["invoice_group_v1", "invoice_price_series_test_v1"].includes(String(invoice.source_system))) return failed();
  const linesRead = await (db.from("customer_invoice_lines")
    .select("id,line_type,description,quantity,unit,unit_price,amount_ex_vat,vat_rate,vat_amount,amount_inc_vat,sort_order") as
      ReturnType<ReturnType<typeof supabaseService.from>["select"]>)
    .eq("invoice_id", invoiceId)
    .order("sort_order", { ascending: true })
    .order("id", { ascending: true });
  if (linesRead.error) throw linesRead.error;
  const stored = ((linesRead.data ?? []) as Record<string, unknown>[]);
  if (stored.length !== expectedLines) return failed();
  let ex = 0, vat = 0, inc = 0;
  const lines = [];
  for (const [index, line] of stored.entries()) {
    const lineEx = minorUnits(line.amount_ex_vat), lineVat = minorUnits(line.vat_amount), lineInc = minorUnits(line.amount_inc_vat);
    const vatRate = numberValue(line.vat_rate);
    if (lineEx === null || lineVat === null || lineInc === null || lineInc !== lineEx + lineVat
      || vatRate === null || vatRate < 0 || vatRate > 1) return failed();
    ex += lineEx; vat += lineVat; inc += lineInc;
    const unitPrice = numberValue(line.unit_price);
    lines.push({
      lineType: stringValue(line.line_type) ?? "credit",
      description: `Avräkning ${periodLabel} (preliminär faktura ${stringValue(invoice.invoice_number) ?? invoiceId} krediteras) – ${stringValue(line.description) ?? ""}`,
      quantity: numberValue(line.quantity),
      unit: stringValue(line.unit) ?? "",
      unitPriceExVat: unitPrice === null ? null : unitPrice === 0 ? 0 : -unitPrice,
      amountExVat: negatedMinor(lineEx),
      vatRate,
      vatAmount: negatedMinor(lineVat),
      amountIncVat: negatedMinor(lineInc),
      sortOrder: index + 1,
      metadata: {
        vat_rate_explicit: true,
        energy_direction: "consumption_correction",
        settlement_type: "credit_invoice",
        reconciliation_role: "credit_preliminary",
        reconciliation_of: underlay.reconciliationOf,
        credited_invoice_id: invoiceId,
        credited_invoice_line_id: stringValue(line.id),
      },
    });
  }
  const invoiceInc = minorUnits(invoice.amount_inc_vat);
  const invoiceEx = invoice.amount_ex_vat == null ? null : minorUnits(invoice.amount_ex_vat);
  const invoiceVat = invoice.vat_amount == null ? null : minorUnits(invoice.vat_amount);
  if (invoiceInc === null || invoiceInc <= 0 || inc !== invoiceInc
    || (invoice.amount_ex_vat != null && invoiceEx !== ex) || (invoice.vat_amount != null && invoiceVat !== vat))
    return failed();
  return {
    status: "success",
    billingUnderlayId: underlay.billingUnderlayId ?? null,
    totalExVat: negatedMinor(ex),
    vatAmount: negatedMinor(vat),
    totalIncVat: negatedMinor(inc),
    lines,
    warnings: [],
    errors: [],
  };
}

/**
 * Owner decision 2026-12-19 (9): the customer's production in the period is
 * shown on the consumption invoice. The line is information only: 0 kr, no
 * VAT, and never part of the invoice amount.
 */
function productionInformationLines(
  underlayRow: Record<string, unknown>,
  vatRate: number,
): UnfinalizedPricingLine[] {
  const payload = isObject(underlayRow.payload) ? underlayRow.payload : {};
  const information = isObject(payload.production_information) ? payload.production_information : null;
  const produced = information?.produced_kwh;
  if (!information || !isCanonicalUtiltsDecimal(produced) || produced.startsWith("-") || Number(produced) <= 0)
    return [];
  const net = information.series === "net_production";
  const shown = produced.replace(".", ",");
  return [{
    lineType: "production_information",
    description: net
      ? `Din nettoproduktion (inmatad el) under perioden: ${shown} kWh (information, ingår inte i fakturans belopp)`
      : `Din elproduktion under perioden: ${shown} kWh (information, ingår inte i fakturans belopp)`,
    quantity: Number(produced),
    unit: "kWh",
    unitPriceExVat: null,
    amountExVat: 0,
    vatRate,
    vatAmount: 0,
    amountIncVat: 0,
    sortOrder: 10_000,
    metadata: {
      informational: true,
      production_series: net ? "net_production" : "production",
      produced_kwh: produced,
      period_start: stringValue(information.period_start),
      period_end: stringValue(information.period_end),
    },
  }];
}

async function loadContract(
  companyId: string,
  underlay: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const contractId = stringValue(underlay.contract_id);
  if (!contractId) return null;
  const { data, error } = await supabaseService
    .from("customer_contracts")
    .select("*")
    .eq("company_id", companyId)
    .eq("id", contractId)
    .in("status", ["active", "signed"])
    .maybeSingle();
  if (error && error.code !== "PGRST116") throw error;
  if (data) return data as Record<string, unknown>;

  const underlayId = stringValue(underlay.id);
  if (!underlayId) return null;
  const source = await supabaseService.rpc("gridex_read_billing_underlay_source_basis_v1", {
    p_company_id: companyId,
    p_underlay_ids: [underlayId],
  });
  if (source.error) throw source.error;
  const basis = Array.isArray(source.data) && source.data.length === 1 && isObject(source.data[0])
    ? source.data[0]
    : null;
  if (!basis || basis.id !== underlayId || basis.qualified !== true || basis.correctionRequired !== false)
    return null;
  const endedContract = basis.terminatedPricingContract;
  return isObject(endedContract) && stringValue(endedContract.id) === contractId ? endedContract : null;
}

async function loadContractPriceSnapshot(
  companyId: string,
  underlay: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const snapshotId =
    stringValue(underlay.contract_price_snapshot_id) ??
    stringValue(underlay.pricing_snapshot_id);
  if (!snapshotId) return null;
  const { data, error } = await supabaseService
    .from("contract_price_snapshots")
    .select("*")
    .eq("company_id", companyId)
    .eq("id", snapshotId)
    .eq("contract_id", stringValue(underlay.contract_id))
    .maybeSingle();
  if (error && error.code !== "PGRST116") throw error;
  return (data as Record<string, unknown> | null) ?? null;
}

function normalizePricingSnapshot(
  underlay: Record<string, unknown>,
  snapshot: Record<string, unknown> | null,
): Record<string, unknown> | null {
  const underlaySnapshot = isObject(underlay.pricing_snapshot)
    ? underlay.pricing_snapshot
    : {};
  if (snapshot) {
    const snapshotJson = isObject(snapshot.snapshot_json)
      ? snapshot.snapshot_json
      : {};
    const schemaVersion =
      stringValue(snapshot.snapshot_schema_version) ??
      stringValue(snapshotJson.snapshot_schema) ??
      stringValue(snapshotJson.schema_version);
    if (
      schemaVersion === "gridex_contract_pricing_v6_selection" &&
      (
        !(
          stringValue(snapshot.price_option_reference) ??
          stringValue(snapshotJson.price_option_reference)
        ) ||
        !(
          stringValue(snapshot.invoice_delivery_method) ??
          stringValue(snapshotJson.invoice_delivery_method)
        ) ||
        (stringValue(snapshotJson.contract_type) === "fixed" &&
          !(
            stringValue(snapshot.area_price_reference) ??
            stringValue(snapshotJson.area_price_reference)
          )) ||
        !Array.isArray(snapshot.base_price_components_snapshot) ||
        !Array.isArray(snapshot.price_components_snapshot)
      )
    ) {
      throw new Error(
        "contract_pricing_v6_selection_identity_incomplete",
      );
    }
    return {
      ...underlaySnapshot,
      ...snapshotJson,
      contract_price_snapshot_id: stringValue(snapshot.id),
      pricing_model:
        stringValue(snapshot.pricing_model) ??
        stringValue(snapshotJson.pricing_model),
      base_price_components: Array.isArray(
        snapshot.base_price_components_snapshot,
      )
        ? snapshot.base_price_components_snapshot
        : [],
      price_components: Array.isArray(snapshot.price_components_snapshot)
        ? snapshot.price_components_snapshot
        : [],
      vat_rate:
        numberValue(snapshotJson.vat_rate) ??
        numberValue(underlaySnapshot.vat_rate),
    };
  }

  if (Object.keys(underlaySnapshot).length === 0) return null;
  return underlaySnapshot;
}

function underlayToInput(
  companyId: string,
  underlay: Record<string, unknown>,
  contract: Record<string, unknown> | null,
  snapshot: Record<string, unknown> | null,
): BillingUnderlayInput & { periodStartInstant: string; periodEndInstant: string } {
  const period = dateFromUnderlayMonth(
    underlay.underlay_year,
    underlay.underlay_month,
  );
  const payload =
    underlay.payload &&
    typeof underlay.payload === "object" &&
    !Array.isArray(underlay.payload)
      ? (underlay.payload as Record<string, unknown>)
      : {};
  const priceAreaRaw =
    stringValue(underlay.price_area) ?? stringValue(payload.price_area);
  const priceArea = isPriceArea(priceAreaRaw) ? priceAreaRaw : null;

  if (!period) throw new Error("Fakturaperiod saknas på underlaget.");
  const intervalPeriod = underlayIntervalPeriod(underlay, period);
  const periodStart =
    stringValue(underlay.billing_period_start) ?? period.startDate;
  const contractStart = resolveContractStartDate(contract, "pricing");
  const firstContractPeriod =
    Boolean(contractStart) &&
    contractStart!.slice(0, 7) === periodStart.slice(0, 7);
  const anniversaryMonth =
    Boolean(contractStart) &&
    contractStart!.slice(5, 7) === periodStart.slice(5, 7);

  return {
    companyId,
    preliminary: Boolean(payload.estimate),
    reconciliationOf: stringValue(payload.reconciliation_of),
    billingUnderlayId: stringValue(underlay.id),
    customerId: stringValue(underlay.customer_id),
    customerSiteId:
      stringValue(underlay.customer_site_id) ?? stringValue(underlay.site_id),
    meteringPointId: stringValue(underlay.metering_point_id),
    contractId: stringValue(contract?.id) ?? stringValue(underlay.contract_id),
    pricePlanId:
      stringValue(underlay.price_plan_id) ??
      stringValue(normalizePricingSnapshot(underlay, snapshot)?.price_plan_id),
    pricePlanVersionId:
      stringValue(underlay.price_plan_version_id) ??
      stringValue(
        normalizePricingSnapshot(underlay, snapshot)?.price_plan_version_id,
      ),
    campaignId: stringValue(underlay.campaign_id),
    priceArea,
    quantityKwh: numberValue(underlay.total_kwh),
    exactQuantityKwh: isCanonicalUtiltsDecimal(underlay.total_kwh) ? underlay.total_kwh : undefined,
    energyDirection: (() => {
      const value = stringValue(underlay.energy_direction);
      if (value === "production" || value === "consumption_correction")
        return value;
      return "consumption";
    })(),
    settlementType: (() => {
      const value = stringValue(underlay.settlement_type);
      return value === "credit_invoice" || value === "self_billing"
        ? value
        : "invoice";
    })(),
    periodStart,
    periodEnd: stringValue(underlay.billing_period_end) ?? period.endDate,
    periodStartInstant: intervalPeriod.start,
    periodEndInstant: intervalPeriod.end,
    activeFrom: contractStart,
    activeTo: stringValue(contract?.ends_at),
    siteCount: 1,
    invoiceCreated: true,
    isFirstContractPeriod: firstContractPeriod,
    isFirstSitePeriod: firstContractPeriod,
    annualChargeDue: anniversaryMonth,
    contractEvent: stringValue(payload.contract_event),
    pricingSnapshot: normalizePricingSnapshot(underlay, snapshot),
  };
}

async function persistPricingRun(
  companyId: string,
  result: PricingPreviewResult,
  underlay: BillingUnderlayInput,
  storedPricingSnapshot: unknown,
  intervalEvidence: IntervalPriceEvidence[] = [],
  intervalInputSnapshot?: IntervalInputSnapshot,
) {
  if (!underlay.billingUnderlayId)
    throw new Error("Faktureringsunderlagets ID saknas.");
  const binding = await supabaseService.rpc(
    "gridex_read_billing_underlay_source_basis_v1",
    { p_company_id: companyId, p_underlay_ids: [underlay.billingUnderlayId] },
  );
  if (binding.error) throw binding.error;
  const basis = Array.isArray(binding.data) && binding.data.length === 1 && isObject(binding.data[0])
    ? binding.data[0]
    : null;
  if (!basis || basis.id !== underlay.billingUnderlayId
    || typeof basis.qualified !== "boolean" || typeof basis.correctionRequired !== "boolean")
    throw new Error("pricing_source_basis_unavailable");
  const sourceCurrent = basis.qualified && !basis.correctionRequired;
  const unbound = basis.sourceBasisHash === null && !basis.qualified && !basis.correctionRequired;
  const bound = typeof basis.sourceBasisHash === "string" && /^[a-f0-9]{64}$/.test(basis.sourceBasisHash)
    && storedPricingSnapshot !== undefined;
  const diagnostics = result.status === "failed" || result.status === "needs_review";
  if (!unbound && (!bound || (!sourceCurrent && !diagnostics)))
    throw new Error("pricing_source_basis_unavailable");

  // The basis projection also reports qualified=false for retention denials.
  // Confirm bytes are available before saving legacy data or retained diagnostics.
  if (!sourceCurrent) {
    const availability = await supabaseService.rpc(
      "ediel_require_invoice_source_copies_available_v1",
      {
        p_company_id: companyId,
        p_underlay_id: underlay.billingUnderlayId,
        p_invoice_id: null,
        p_export_item_id: null,
      },
    );
    if (availability.error) throw availability.error;
  }

  const payload = {
    status: result.status,
    ...(result.status === "success" && result.roundingPolicy
      ? { rounding_policy: result.roundingPolicy } : {}),
    total_ex_vat: result.totalExVat,
    vat_amount: result.vatAmount,
    total_inc_vat: result.totalIncVat,
    warnings: result.warnings,
    errors: result.errors,
    lines: result.lines.map((line) => ({
      line_type: line.lineType,
      description: line.description,
      quantity: line.quantity,
      unit: line.unit,
      unit_price_ex_vat: line.unitPriceExVat,
      amount_ex_vat: line.amountExVat,
      vat_rate: line.vatRate,
      vat_amount: line.vatAmount,
      amount_inc_vat: line.amountIncVat,
      sort_order: line.sortOrder,
      metadata: line.metadata ?? {},
    })),
    interval_evidence: intervalEvidence,
    ...(intervalInputSnapshot ? { interval_input_snapshot: intervalInputSnapshot } : {}),
  };
  const { data, error } = await supabaseService.rpc(
    "gridex_persist_pricing_run",
    {
      p_company_id: companyId,
      p_billing_underlay_id: underlay.billingUnderlayId,
      p_result: payload,
      p_pricing_snapshot: bound ? storedPricingSnapshot : (underlay.pricingSnapshot ?? {}),
    },
  );
  if (error) throw error;
  const runId = stringValue(data);
  if (!runId) throw new Error("Databasen returnerade inget pricing_run-id.");
  return runId;
}

export async function calculatePricingPreviewForUnderlay(input: {
  companyId: string;
  billingUnderlayId: string;
  persist?: boolean;
}): Promise<PricingPreviewResult & { pricingRunId?: string | null }> {
  const underlayRow = await loadBillingUnderlay(
    input.companyId,
    input.billingUnderlayId,
  );
  if (underlayRow.billing_block_reason === "mixed_e66_multisource_pricing_unqualified") {
    throw new Error("Fakturaunderlaget har flera E66-källor och inväntar verifierad prissättning.");
  }
  const underlayPeriod = dateFromUnderlayMonth(
    underlayRow.underlay_year,
    underlayRow.underlay_month,
  );
  if (input.persist !== false && underlayPeriod?.billingMonth) {
    await assertBillingPeriodOpen({
      companyId: input.companyId,
      billingMonth: underlayPeriod.billingMonth,
    });
  }
  const contract = await loadContract(input.companyId, underlayRow);
  const snapshot = await loadContractPriceSnapshot(
    input.companyId,
    underlayRow,
  );
  const underlay = underlayToInput(
    input.companyId,
    underlayRow,
    contract,
    snapshot,
  );
  const persistPreview = (
    result: PricingPreviewResult,
    intervalEvidence?: IntervalPriceEvidence[],
    intervalInputSnapshot?: IntervalInputSnapshot,
  ) => input.persist
    ? persistPricingRun(
        input.companyId,
        result,
        underlay,
        underlayRow.pricing_snapshot,
        intervalEvidence,
        intervalInputSnapshot,
      )
    : null;

  const errors: string[] = [];
  const warnings: string[] = [];

  if (!underlay.customerId) errors.push("Kund saknas på fakturaunderlaget.");
  if (!underlay.meteringPointId)
    errors.push("Mätpunkt saknas på fakturaunderlaget.");
  if (!underlay.priceArea) errors.push("Elområde saknas på fakturaunderlaget.");
  if (!contract) errors.push("Aktivt kundavtal saknas för fakturaperioden.");
  if (underlay.quantityKwh === null)
    errors.push("Mätförbrukning saknas på fakturaunderlaget.");
  // 0 kWh consumption may still carry contracted fixed fees; it is decided
  // after component pricing below. Negative or non-consumption 0 still fails.
  const zeroEnergyMessage = "Energimängden är noll för fakturaperioden.";
  const zeroEnergy =
    underlay.quantityKwh === 0 &&
    (underlay.energyDirection ?? "consumption") === "consumption";
  if (underlay.quantityKwh !== null && underlay.quantityKwh <= 0 && !zeroEnergy)
    errors.push(zeroEnergyMessage);
  if (!underlay.pricingSnapshot)
    errors.push("Exakt låst prissnapshot saknas på fakturaunderlaget.");

  if (errors.length > 0 || !underlay.priceArea) {
    const failed = finalizePricingPreview({
      billingUnderlayId: input.billingUnderlayId,
      lines: [],
      warnings,
      errors,
    });
    await persistPreview(failed);
    return { ...failed, pricingRunId: null };
  }

  const billingMonth =
    underlayPeriod?.billingMonth ?? normalizeBillingMonth(underlay.periodStart);
  // Prices follow the period being billed. For a reconciliation run in a later
  // month that is the original preliminary period, not the run's month.
  const priceMonth = /^\d{4}-\d{2}-\d{2}$/.test(underlay.periodStart)
    ? underlay.periodStart.slice(0, 7)
    : billingMonth;
  const reconciliationRole = isObject(underlayRow.payload)
    ? stringValue(underlayRow.payload.reconciliation_role)
    : null;
  // FK-12 P7: the preliminary credit is the issued invoice's stored lines.
  if (underlay.reconciliationOf && reconciliationRole === "credit_preliminary") {
    const credit = await storedPreliminaryCredit(input.companyId, underlayRow, underlay, priceMonth);
    const pricingRunId = await persistPreview(credit);
    return { ...credit, pricingRunId };
  }
  // The final invoice of a credited preliminary period is a full invoice: the
  // credit took every preliminary line, fixed fees and capped discounts too.
  const chargeFinal = Boolean(underlay.reconciliationOf) && reconciliationRole === "charge_final";
  // Fixed monthly/invoice fees were charged on the preliminary invoice.
  const energyComponentsOnly =
    underlay.energyDirection === "consumption_correction" ||
    (Boolean(underlay.reconciliationOf) && !chargeFinal);

  if (underlay.energyDirection === "production") {
    let productionResult: PricingPreviewResult;
    try {
      const settlement = buildProductionSettlement({
        quantityKwh: underlay.quantityKwh ?? 0,
        pricingSnapshot: underlay.pricingSnapshot,
      });
      if (underlay.settlementType !== settlement.settlementType) {
        errors.push(
          "Fakturaunderlagets avräkningstyp matchar inte det låsta produktionsavtalet.",
        );
      }
      productionResult = finalizePricingPreview({
        billingUnderlayId: input.billingUnderlayId,
        lines: [settlement.line],
        warnings,
        errors,
        vatRate: settlement.vatRate,
      });
    } catch (error) {
      errors.push(
        error instanceof Error
          ? error.message
          : "Produktionsavräkningen kunde inte beräknas.",
      );
      productionResult = finalizePricingPreview({
        billingUnderlayId: input.billingUnderlayId,
        lines: [],
        warnings,
        errors,
        vatRate: 0,
      });
    }
    const pricingRunId = await persistPreview(productionResult);
    return { ...productionResult, pricingRunId };
  }

  if (
    underlay.energyDirection === "consumption_correction" &&
    underlay.settlementType !== "credit_invoice"
  ) {
    errors.push(
      "Negativ konsumtionskorrigering måste avräknas som kreditfaktura.",
    );
  }

  // OPS-1811C-08: the tag only binds the SQL money receipt (consumption invoices).
  // The amounts use one exact calculation for every run, credits included.
  const rounding = underlay.energyDirection === "consumption" && underlay.settlementType === "invoice"
    ? "invoice_decimal_v1" as const
    : undefined;
  const exactMoney = "invoice_decimal_v1" as const;
  const fixedSource = contract?.fixed_price_ore_per_kwh;
  const fixedOre = numberValue(fixedSource);
  const config = await resolvePricingConfiguration({
    companyId: input.companyId,
    underlay,
    contract,
    rounding: exactMoney,
  });
  warnings.push(...config.warnings);

  // With 0 kWh every energy amount is 0, so no base/spot price is needed.
  const spotWeighted = config.baseComponents.some(
    (component) =>
      component.sourceType === "spot" && component.weightPercent > 0,
  );
  const requiresSpotPrice = !zeroEnergy && spotWeighted;
  if (requiresSpotPrice) {
    const spotImport = await ensureSpotPricesForBillingMonth({
      billingMonth: priceMonth,
      priceAreas: [underlay.priceArea as PriceArea],
      reason: "billing_underlay",
    });
    if (spotImport.imported)
      warnings.push(
        "Spotprisunderlag saknades och importerades för verifiering. Perioden måste fortfarande låsas uttryckligen innan fakturering.",
      );
  }

  const sourceValues = await resolveBasePriceSourceValues({
    companyId: input.companyId,
    priceArea: underlay.priceArea as PriceArea,
    billingMonth: priceMonth,
    pricePlanVersionId: underlay.pricePlanVersionId ?? null,
    fixedSekPerKwh: fixedOre !== null ? fixedOre / 100 : null,
    rounding: exactMoney,
  });
  if (fixedOre !== null) {
    sourceValues.exactFixedSekPerKwh = divideInvoiceDecimals(invoiceSourceDecimal(fixedSource, fixedOre), invoiceDecimal(100));
  }

  const pricingSnapshot = underlay.pricingSnapshot ?? {};
  // FK-12 P6: an older hourly_spot contract is priced per hour; a resolution
  // that cannot be priced stops a spot run instead of using the monthly mean.
  // Without a spot share the resolution is not used (fixed snapshots may say
  // interval_resolution "fixed").
  const resolvedResolution = spotIntervalResolution({
    contractType: stringValue(contract?.contract_type),
    pricingSnapshot,
  });
  if (spotWeighted && !resolvedResolution)
    errors.push(
      "Avtalets prisupplösning för spotpris kan inte läsas. Ange tim-, kvarts- eller månadspris i avtalets prisversion.",
    );
  const intervalResolution = resolvedResolution ?? "monthly";
  let intervalEvidence: IntervalPriceEvidence[] = [];
  let intervalInputSnapshot: IntervalInputSnapshot | undefined;
  if (
    // At 0 kWh the interval read still runs: its sum must match the underlay,
    // so metered consumption can never be billed silently as 0 kr.
    spotWeighted &&
    (intervalResolution === "hourly" || intervalResolution === "quarterly")
  ) {
    const spotWeight = config.baseComponents
      .filter((component) => component.sourceType === "spot")
      .reduce((sum, component) => sum + component.weightPercent, 0);
    const intervalPricing = await resolveIntervalSpotPricing({
      companyId: input.companyId,
      billingUnderlayId: input.billingUnderlayId,
      priceArea: underlay.priceArea as PriceArea,
      periodStart: underlay.periodStartInstant,
      periodEnd: underlay.periodEndInstant,
      requiredResolution: intervalResolution,
      spotWeightPercent: spotWeight,
      expectedQuantityKwh: underlay.quantityKwh,
      expectedUnderlay: underlayRow,
      rounding: exactMoney,
    });
    errors.push(...intervalPricing.errors);
    intervalEvidence = intervalPricing.evidence;
    intervalInputSnapshot = intervalPricing.inputSnapshot;
    if (!zeroEnergy) {
      sourceValues.spotSekPerKwh = intervalPricing.weightedAverageSekPerKwh;
      sourceValues.exactSpotSekPerKwh = intervalPricing.exactWeightedAverageSekPerKwh;
      // OPS-1811C-01: price, evidence and line explanation share one source.
      sourceValues.spotSource = {
        price_basis: "interval_weighted",
        interval_resolution: intervalResolution,
        interval_count: intervalPricing.evidence.length,
        price_area: underlay.priceArea,
        period_start: underlay.periodStartInstant,
        period_end: underlay.periodEndInstant,
        input_fingerprint: intervalPricing.inputSnapshot?.fingerprint ?? null,
      };
    }
  }

  const base = zeroEnergy
    ? { lines: [], warnings: [], errors: [] }
    : calculateBasePrice({
        underlay,
        components: config.baseComponents,
        sourceValues,
        rounding: exactMoney,
      });
  warnings.push(...base.warnings);
  errors.push(...base.errors);

  const spotLines = base.lines.filter((line) => line.metadata?.source_type === "spot");
  const portfolioLines = base.lines.filter((line) => line.metadata?.source_type === "portfolio");
  const sumNet = (lines: UnfinalizedPricingLine[]) =>
    lines.reduce((sum, line) => sum + line.amountExVat, 0);
  const sumExactNet = (lines: UnfinalizedPricingLine[]) =>
    lines.reduce((sum, line) => addInvoiceDecimals(
      sum, line.unroundedAmountExVat ?? invoiceDecimal(line.amountExVat),
    ), invoiceDecimal(0));

  const component = calculatePriceComponents({
    // A final invoice caps its own discounts again (priceComponentCalculator
    // skips the cap for runs that mirror earlier lines).
    underlay: chargeFinal ? { ...underlay, reconciliationOf: null } : underlay,
    components: energyComponentsOnly
      ? config.priceComponents.filter(isConsumptionCorrectionVariableComponent)
      : config.priceComponents,
    baseAmountExVat: sumNet(base.lines),
    spotAmountExVat: zeroEnergy || spotLines.length ? sumNet(spotLines) : null,
    portfolioAmountExVat: zeroEnergy || portfolioLines.length ? sumNet(portfolioLines) : null,
    exactBaseAmounts: {
      total: sumExactNet(base.lines),
      spot: zeroEnergy || spotLines.length ? sumExactNet(spotLines) : undefined,
      portfolio: zeroEnergy || portfolioLines.length ? sumExactNet(portfolioLines) : undefined,
    },
    rounding: exactMoney,
    vatRate: config.vatRate,
    startSortOrder: 100,
  });
  warnings.push(...component.warnings);
  errors.push(...component.errors);

  // Invoice wording: preliminary periods and their later settlement are explicit.
  const periodLabel = priceMonth;
  const labelledLines = [...base.lines, ...component.lines].map((line) => ({
    ...line,
    description: underlay.reconciliationOf
      ? `Avräkning ${periodLabel} (${underlay.energyDirection === "consumption_correction" ? "preliminär förbrukning krediteras" : "faktisk förbrukning"}) – ${line.description}`
      : underlay.preliminary
        ? `Preliminär – uppskattad förbrukning ${periodLabel} – ${line.description}`
        : line.description,
  }));
  const calculatedLines = labelledLines;
  let result = finalizePricingPreview({
    billingUnderlayId: input.billingUnderlayId,
    lines:
      underlay.energyDirection === "consumption_correction"
        ? buildConsumptionCorrectionLines(calculatedLines)
        : [
            ...calculatedLines,
            ...(underlay.settlementType === "invoice"
              ? productionInformationLines(underlayRow, config.vatRate) : []),
          ],
    warnings,
    errors,
    vatRate: config.vatRate,
    rounding,
  });
  if (zeroEnergy && !result.lines.some((line) => line.amountExVat !== 0)) {
    result = { ...result, status: "failed", errors: [...result.errors, zeroEnergyMessage] };
  }

  const pricingRunId = await persistPreview(result, intervalEvidence, intervalInputSnapshot);
  return { ...result, pricingRunId };
}

export async function calculatePricingPreviewForBillingMonth(input: {
  companyId: string;
  billingMonth: string;
  persist?: boolean;
}): Promise<{
  billingMonth: string;
  underlays: number;
  priced: number;
  failed: number;
  results: Array<{
    billingUnderlayId: string;
    status: string;
    totalExVat: number;
    totalIncVat: number;
    pricingRunId?: string | null;
    errors: string[];
    warnings: string[];
  }>;
  errors: string[];
}> {
  const billingMonth = normalizeBillingMonth(input.billingMonth);
  if (input.persist !== false) {
    await assertBillingPeriodOpen({ companyId: input.companyId, billingMonth });
  }
  const [yearRaw, monthRaw] = billingMonth.split("-");
  const underlayYear = Number(yearRaw);
  const underlayMonth = Number(monthRaw);

  const { data, error } = await supabaseService
    .from("billing_underlays")
    .select("id,status,readiness_status,total_kwh")
    .eq("company_id", input.companyId)
    .eq("underlay_year", underlayYear)
    .eq("underlay_month", underlayMonth)
    .order("created_at", { ascending: true });

  if (error) throw error;
  const underlays = (data ?? []) as Record<string, unknown>[];
  if (underlays.length === 0) {
    return {
      billingMonth,
      underlays: 0,
      priced: 0,
      failed: 0,
      results: [],
      errors: [
        "Inget faktureringsunderlag finns för perioden. Skapa billing underlay innan prispreview körs.",
      ],
    };
  }

  const results = [];
  for (const row of underlays) {
    const billingUnderlayId = stringValue(row.id);
    if (!billingUnderlayId) continue;
    try {
      const result = await calculatePricingPreviewForUnderlay({
        companyId: input.companyId,
        billingUnderlayId,
        persist: input.persist,
      });
      results.push({
        billingUnderlayId,
        status: result.status,
        totalExVat: result.totalExVat,
        totalIncVat: result.totalIncVat,
        pricingRunId: result.pricingRunId ?? null,
        errors: result.errors,
        warnings: result.warnings,
      });
    } catch (error) {
      results.push({
        billingUnderlayId,
        status: "failed",
        totalExVat: 0,
        totalIncVat: 0,
        pricingRunId: null,
        errors: [
          error instanceof Error ? error.message : "Prispreview misslyckades.",
        ],
        warnings: [],
      });
    }
  }

  return {
    billingMonth,
    underlays: underlays.length,
    priced: results.filter((row) => row.status === "success").length,
    failed: results.filter((row) => row.status !== "success").length,
    results,
    errors: results.flatMap((row) => row.errors),
  };
}

export async function lockPricingPreview(input: {
  companyId: string;
  pricingRunId: string;
  actorUserId?: string | null;
}) {
  const { data, error } = await supabaseService.rpc("gridex_lock_pricing_run", {
    p_company_id: input.companyId,
    p_pricing_run_id: input.pricingRunId,
    p_actor_user_id: input.actorUserId ?? null,
  });
  if (error) throw error;
  return data;
}
