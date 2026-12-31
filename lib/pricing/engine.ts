import { estimateCorrectionLines, readEstimateCorrections } from "@/lib/pricing/estimateCorrectionLines";
import { underlayIntervalPeriod } from "@/lib/billing/underlayIntervals";
import { isReplacedUnderlay } from "@/lib/billing/underlayPeriodOverlap";
import { isCanonicalUtiltsDecimal } from "@/lib/ediel/utilts/exactDecimal";
import { resolveContractStartDate } from "@/lib/customer-contracts/operationalDates";
import { supabaseService } from "@/lib/supabase/service";
import { tenantSelect } from "@/lib/supabase/tenantQuery";
import {
  isPriceArea,
  normalizeBillingMonth,
  type BillingUnderlayInput,
  type PriceArea,
  type PricingPreviewResult,
  type UnfinalizedPricingLine,
} from "@/lib/pricing/types";
import { calculateBasePrice } from "@/lib/pricing/basePriceCalculator";
import { LOCKED_PRICE_MESSAGE, manualPricingError } from "@/lib/pricing/manualPricingError";
import { calculatePriceComponents } from "@/lib/pricing/priceComponentCalculator";
import { finalizePricingPreview } from "@/lib/pricing/pricePreviewBuilder";
import {
  addInvoiceDecimals, divideInvoiceDecimals, invoiceDecimal, invoiceSourceDecimal,
} from "@/lib/pricing/exactInvoiceDecimal";
import {
  resolveBasePriceSourceValues,
  PricePeriodBoundaryError,
  resolvePricingConfiguration,
} from "@/lib/pricing/priceSourceResolver";
import { hasInvoiceFeeComponent, INVOICE_FEE_WAIVED_NOTICE, isInvoiceFeeComponent } from "@/lib/customer-contracts/invoiceFeeRule";
import { DUPLICATE_ONCE_FEE_LOCK_MESSAGE, duplicateOnceFeeErrors, ESTIMATE_CORRECTION_ALREADY_APPLIED_MESSAGE, ONCE_FEE_ALREADY_CHARGED_MESSAGE, PricingLockRefusedError } from "@/lib/pricing/lockRefusal";
import { ensureSpotPricesForBillingMonth } from "@/lib/pricing/spot/spotImportScheduler";
import { assertBillingPeriodOpen } from "@/lib/billing/invoiceReadiness";
import {
  stockholmMonthBounds,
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

/** Bara ett avtal från webben sparar erbjudandets sista säljdag här. För andra avtal är samma fält avtalets eget slutdatum. */
function offerLastSaleDay(snapshot: Record<string, unknown> | null): string | null {
  const stored = isObject(snapshot?.snapshot_json) ? snapshot.snapshot_json : {};
  if (![snapshot?.source, stored.source].includes("website_customer_applications")) return null;
  return stringValue(snapshot?.valid_to) ?? stringValue(stored.valid_to);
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
    estimate: payload.estimate && typeof payload.estimate === "object" ? payload.estimate as Record<string, unknown> : null,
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
    offerLastSaleDay: offerLastSaleDay(snapshot),
    siteCount: 1,
    invoiceCreated: true,
    isFirstContractPeriod: firstContractPeriod,
    isFirstSitePeriod: firstContractPeriod,
    annualChargeDue: anniversaryMonth,
    contractEvent: stringValue(payload.contract_event),
    pricingSnapshot: normalizePricingSnapshot(underlay, snapshot),
  };
}

export const ESTIMATED_CONSUMPTION_NOTICE =
  "Uppskattad förbrukning: nätägarens mätvärden saknades helt eller delvis när fakturan skapades. När mätvärdena har kommit rättas skillnaden på en senare faktura.";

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
  onceCharges?: Set<string>;
  /** Räkna perioden på riktiga mätvärden i stället för underlagets uppskattning. Sparas aldrig. */
  actual?: { totalKwh: string; items: Record<string, unknown>[] };
}): Promise<PricingPreviewResult & { pricingRunId?: string | null }> {
  if (input.actual && input.persist !== false) throw new Error("pricing_actual_values_preview_only");
  const storedUnderlay = await loadBillingUnderlay(
    input.companyId,
    input.billingUnderlayId,
  );
  const underlayRow = input.actual ? { ...storedUnderlay, total_kwh: input.actual.totalKwh } : storedUnderlay;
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
  // Fixed monthly/invoice fees were charged on the preliminary invoice.
  const energyComponentsOnly =
    underlay.energyDirection === "consumption_correction" ||
    Boolean(underlay.reconciliationOf);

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
  let config: Awaited<ReturnType<typeof resolvePricingConfiguration>>;
  try {
    config = await resolvePricingConfiguration({
      companyId: input.companyId,
      underlay,
      contract,
      rounding: exactMoney,
      onceCharges: input.onceCharges,
    });
  } catch (error) {
    // Ett känt fel i avtalets pris sparas på beräkningen. Fakturaraden blockeras och får ett ärende med texten.
    if (!(error instanceof PricePeriodBoundaryError)) throw error;
    const failed = finalizePricingPreview({ billingUnderlayId: input.billingUnderlayId, lines: [], warnings, errors: [...errors, error.message] });
    await persistPreview(failed);
    return { ...failed, pricingRunId: null };
  }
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
  const nestedPricing = isObject(pricingSnapshot.pricing)
    ? pricingSnapshot.pricing
    : {};
  const intervalResolution =
    stringValue(pricingSnapshot.interval_resolution) ??
    stringValue(nestedPricing.interval_resolution) ??
    (stringValue(contract?.contract_type) === "variable_quarterly"
      ? "quarterly"
      : stringValue(contract?.contract_type) === "variable_hourly"
        ? "hourly"
        : "monthly");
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
      expectedUnderlay: storedUnderlay,
      actualItems: input.actual?.items,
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

  // Elmarknadslagen 12 kap. 28 §: ingen fakturarad för faktura- eller pappersfakturaavgift. Avtalet ändras inte.
  // En rad med minus är en rabatt eller kredit och tas aldrig bort.
  const billableComponents = config.priceComponents.filter((priced) => priced.amount < 0 || !isInvoiceFeeComponent(priced));
  const feeWaived = !energyComponentsOnly && hasInvoiceFeeComponent(config.priceComponents);
  if (feeWaived) warnings.push(INVOICE_FEE_WAIVED_NOTICE);

  const component = calculatePriceComponents({
    underlay,
    components: energyComponentsOnly
      ? billableComponents.filter(isConsumptionCorrectionVariableComponent)
      : billableComponents,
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
  errors.push(...component.errors, ...duplicateOnceFeeErrors(component.lines));

  // Invoice wording: preliminary periods and their later settlement are explicit.
  const periodLabel = priceMonth;
  const labelledLines = [...base.lines, ...component.lines].map((line) => ({
    ...line,
    description: underlay.reconciliationOf
      ? `Avräkning ${periodLabel} (${underlay.energyDirection === "consumption_correction" ? "preliminär förbrukning krediteras" : "faktisk förbrukning"}) – ${line.description}`
      : underlay.preliminary
        ? `Uppskattad förbrukning ${periodLabel} – ${line.description}`
        : line.description,
  }));
  // 0 kWh där den avgift som inte tas ut var den enda kostnaden är en faktura på 0 kr, inget fel. Priset behöver minst en rad.
  const calculatedLines = zeroEnergy && feeWaived && labelledLines.length === 0
    ? [{ lineType: "base_price", description: "Elförbrukning", quantity: 0, unit: "kWh", unitPriceExVat: 0, amountExVat: 0, vatRate: 0, vatAmount: 0, amountIncVat: 0, sortOrder: 0, metadata: {} }]
    : labelledLines;
  // Raden följer med till faktura, PDF, fakturafil och Mina sidor. Metod, källa och version fryses med fakturans rader.
  if (underlay.preliminary && calculatedLines.length) {
    calculatedLines.push({ lineType: "estimate_notice", description: ESTIMATED_CONSUMPTION_NOTICE, quantity: 1, unit: "st", unitPriceExVat: 0, amountExVat: 0, vatRate: 0, vatAmount: 0, amountIncVat: 0, sortOrder: 9_000, metadata: { estimate_notice: true, ...(underlay.estimate ? { consumption_estimate: underlay.estimate } : {}) } });
  }
  const finalize = (extra: UnfinalizedPricingLine[] = []) => finalizePricingPreview({
    billingUnderlayId: input.billingUnderlayId,
    lines: [
      ...(underlay.energyDirection === "consumption_correction"
        ? buildConsumptionCorrectionLines(calculatedLines)
        : calculatedLines),
      ...extra,
    ],
    warnings,
    errors,
    vatRate: config.vatRate,
    rounding,
  });
  let result = finalize();
  if (zeroEnergy && !feeWaived && !result.lines.some((line) => line.amountExVat !== 0)) {
    result = { ...result, status: "failed", errors: [...result.errors, zeroEnergyMessage] };
  }

  // Tidigare månader som fakturerats på uppskattad förbrukning rättas som egna rader på den här fakturan.
  if (result.status === "success" && rounding && !underlay.reconciliationOf && !input.actual) {
    const corrections = estimateCorrectionLines(
      await readEstimateCorrections(input.companyId, input.billingUnderlayId), result.totalIncVat,
    );
    if (corrections.length) result = finalize(corrections);
  }

  const pricingRunId = await persistPreview(result, intervalEvidence, intervalInputSnapshot);
  return { ...result, pricingRunId };
}

/** Ett låst pris ändras aldrig av en omräkning, så månaden visar det som det är. */
async function loadLockedPrices(companyId: string, underlayIds: string[]) {
  const locked = new Map<string, Record<string, unknown>>();
  for (let offset = 0; offset < underlayIds.length; offset += 200) {
    const { data, error } = await tenantSelect(companyId, "pricing_runs", "id,billing_underlay_id,total_ex_vat,total_inc_vat")
      .eq("status", "locked")
      .in("billing_underlay_id", underlayIds.slice(offset, offset + 200));
    if (error) throw error;
    for (const row of (data ?? []) as Record<string, unknown>[]) locked.set(String(row.billing_underlay_id), row);
  }
  return locked;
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
    .select("id,status,readiness_status,total_kwh,billing_block_reason")
    .eq("company_id", input.companyId)
    .eq("underlay_year", underlayYear)
    .eq("underlay_month", underlayMonth)
    .order("created_at", { ascending: true });

  if (error) throw error;
  const underlays = ((data ?? []) as Record<string, unknown>[]).filter((row) => !isReplacedUnderlay(row));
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

  const lockedPrices = input.persist === false ? new Map<string, Record<string, unknown>>()
    : await loadLockedPrices(input.companyId, underlays.map((row) => String(row.id)));
  const results = [];
  for (const row of underlays) {
    const billingUnderlayId = stringValue(row.id);
    if (!billingUnderlayId) continue;
    const lockedPrice = lockedPrices.get(billingUnderlayId);
    if (lockedPrice) {
      results.push({
        billingUnderlayId,
        status: "success",
        totalExVat: numberValue(lockedPrice.total_ex_vat) ?? 0,
        totalIncVat: numberValue(lockedPrice.total_inc_vat) ?? 0,
        pricingRunId: stringValue(lockedPrice.id),
        errors: [],
        warnings: [LOCKED_PRICE_MESSAGE],
      });
      continue;
    }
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
          manualPricingError(error)?.message ??
            (error instanceof Error ? error.message : "Priset kunde inte räknas. Försök igen."),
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
  if (error?.message?.includes("once_fee_already_charged")) throw new PricingLockRefusedError(ONCE_FEE_ALREADY_CHARGED_MESSAGE);
  if (error?.message?.includes("once_fee_duplicate_key")) throw new PricingLockRefusedError(DUPLICATE_ONCE_FEE_LOCK_MESSAGE);
  if (error?.message?.includes("estimate_correction_already_applied")) throw new PricingLockRefusedError(ESTIMATE_CORRECTION_ALREADY_APPLIED_MESSAGE);
  if (error) throw error;
  return data;
}
