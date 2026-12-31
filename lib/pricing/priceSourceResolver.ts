import { divideInvoiceDecimals, invoiceDecimal, invoiceSourceDecimal } from "@/lib/pricing/exactInvoiceDecimal";
import { isReservedStandardComponentCode } from "@/lib/pricing/commercialModel";
import { componentRunsInPeriod, midPeriodBoundary, periodOverlaps, withoutLastSaleDay } from "@/lib/pricing/componentPeriods";
import { isDiscountRow, normalizePriceComponent } from "@/lib/pricing/snapshotComponents";
import { additionReviewMessage, withTemplateConditions } from "@/lib/pricing/templateConditions";
import { supabaseService } from "@/lib/supabase/service";
import { tenantSelect } from "@/lib/supabase/tenantQuery";
import { mapWithConcurrency } from "@/lib/performance/mapWithConcurrency";
import { loadMarketPriceSourcePolicies, policySupports, selectMarketPricePreviewRow, selectMarketPriceRow, type MarketPriceSourcePolicy } from "@/lib/pricing/marketPriceSources";
import {
  canonicalSwedishPriceArea,
  type BasePriceComponent,
  type BasePriceSourceValues,
  type BillingUnderlayInput,
  type PriceComponent,
  type PriceArea,
} from "@/lib/pricing/types";

export class MarketPriceResolutionError extends Error {
  readonly code: "market_price_unavailable" | "market_price_stale" | "market_reference_window_incomplete"
  readonly status: number
  readonly details: Record<string, unknown>

  constructor(input: {
    message: string
    code: MarketPriceResolutionError["code"]
    status?: number
    details?: Record<string, unknown>
  }) {
    super(input.message)
    this.name = "MarketPriceResolutionError"
    this.code = input.code
    this.status = input.status ?? 422
    this.details = input.details ?? {}
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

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

function readBaseComponentPriceArea(value: unknown): PriceArea | null {
  if (value == null || (typeof value === "string" && !value.trim())) return null;
  const priceArea = canonicalSwedishPriceArea(value);
  if (!priceArea) {
    throw new Error("Prissnapshotets baskomponent har ett ogiltigt elområde.");
  }
  return priceArea;
}

function normalizeBaseComponent(
  row: Record<string, unknown>,
  underlay: BillingUnderlayInput,
  exact = false,
): BasePriceComponent | null {
  const metadata = isObject(row.metadata) ? row.metadata : {};
  const sourceType =
    stringValue(row.source_type) ?? stringValue(row.sourceType);
  if (
    sourceType !== "spot" &&
    sourceType !== "fixed" &&
    sourceType !== "portfolio" &&
    sourceType !== "manual"
  )
    return null;
  const weightSource = numberValue(row.weight_percent) === null ? row.weightPercent : row.weight_percent;
  const weight = numberValue(weightSource);
  const fixedSource = numberValue(row.fixed_price_sek_per_kwh) === null
    ? row.fixedPriceSekPerKwh : row.fixed_price_sek_per_kwh;
  const fixed = numberValue(fixedSource);
  const validFrom = stringValue(row.valid_from) ?? stringValue(row.validFrom);
  const validTo = stringValue(row.valid_to) ?? stringValue(row.validTo);
  const priceArea = periodOverlaps(validFrom, validTo, underlay.periodStart, underlay.periodEnd)
    ? readBaseComponentPriceArea(row.price_area) ?? readBaseComponentPriceArea(row.priceArea)
    : null;
  return {
    sourceType,
    weightPercent: weight ?? 100,
    fixedPriceSekPerKwh: fixed,
    ...(exact && weight !== null ? { exactWeightPercent: invoiceSourceDecimal(weightSource, weight) } : {}),
    ...(exact && fixed !== null ? { exactFixedPriceSekPerKwh: invoiceSourceDecimal(fixedSource, fixed) } : {}),
    label: stringValue(row.label),
    priceArea,
    validFrom,
    validTo,
    metadata,
  };
}

function baseComponentsFromLegacySnapshot(
  snapshot: Record<string, unknown>,
  exact = false,
): BasePriceComponent[] {
  const hasSnapshotEvidence = [
    snapshot.pricing_model,
    snapshot.billing_model,
    snapshot.contract_type,
    snapshot.public_offer,
    snapshot.mix,
    snapshot.snapshot_schema,
  ].some((value) => value !== null && value !== undefined);
  if (!hasSnapshotEvidence) return [];
  const contractType =
    `${stringValue(snapshot.pricing_model) ?? ""} ${stringValue(snapshot.billing_model) ?? ""} ${stringValue(snapshot.contract_type) ?? ""}`.toLowerCase();
  const mix = isObject(snapshot.mix) ? snapshot.mix : {};
  const spotWeight =
    numberValue(mix.spot_weight_percent) ??
    numberValue(snapshot.spot_weight_percent) ??
    0;
  const portfolioWeight =
    numberValue(mix.portfolio_weight_percent) ??
    numberValue(snapshot.portfolio_weight_percent) ??
    0;
  const fixedWeight =
    numberValue(mix.fixed_weight_percent) ??
    numberValue(snapshot.fixed_weight_percent) ??
    0;
  const publicOffer = isObject(snapshot.public_offer)
    ? snapshot.public_offer
    : {};
  const fixedOreSource = numberValue(snapshot.fixed_price_ore_per_kwh) === null
    ? publicOffer.fixed_price_ore_per_kwh : snapshot.fixed_price_ore_per_kwh;
  const fixedOre = numberValue(fixedOreSource);
  const exactFixed = exact && fixedOre !== null
    ? { exactFixedPriceSekPerKwh: divideInvoiceDecimals(invoiceSourceDecimal(fixedOreSource, fixedOre), invoiceDecimal(100)) }
    : {};

  if (/mixed|mix|hybrid/.test(contractType)) {
    const rows: BasePriceComponent[] = [];
    if (spotWeight > 0)
      rows.push({
        sourceType: "spot",
        weightPercent: spotWeight,
        label: "Rörlig spotandel",
      });
    if (portfolioWeight > 0)
      rows.push({
        sourceType: "portfolio",
        weightPercent: portfolioWeight,
        label: "Portföljandel",
      });
    if (fixedWeight > 0)
      rows.push({
        sourceType: "fixed",
        weightPercent: fixedWeight,
        fixedPriceSekPerKwh: fixedOre !== null ? fixedOre / 100 : null,
        ...exactFixed,
        label: "Fastprisandel",
      });
    return rows;
  }
  if (/portfolio|portfölj/.test(contractType))
    return [
      { sourceType: "portfolio", weightPercent: 100, label: "Portföljpris" },
    ];
  if (/fixed|fast/.test(contractType))
    return [
      {
        sourceType: "fixed",
        weightPercent: 100,
        fixedPriceSekPerKwh: fixedOre !== null ? fixedOre / 100 : null,
        ...exactFixed,
        label: "Fastpris",
      },
    ];
  return [{ sourceType: "spot", weightPercent: 100, label: "Spotpris" }];
}

function normalizedVatRate(value: unknown, fallback = 0.25): number {
  const parsed = numberValue(value);
  if (parsed === null) return fallback;
  return parsed > 1 ? parsed / 100 : parsed;
}

function componentKey(component: PriceComponent): string {
  const explicit =
    component.componentReference ??
    component.componentCode ??
    stringValue(component.metadata?.component_reference) ??
    stringValue(component.metadata?.component_key);
  return (
    explicit ??
    `${component.componentType}:${component.name.trim().toLowerCase()}:${component.unit ?? component.calculationType}`
  );
}

/** Priset kan inte räknas ut för perioden. Beräkningen misslyckas med den här texten och raden får ett ärende. */
export class PricePeriodBoundaryError extends Error {
  override name = "PricePeriodBoundaryError";
}

function assertNoMidPeriodBoundaries(
  rows: Array<{ validFrom?: string | null; validTo?: string | null; name?: string; label?: string | null }>,
  underlay: BillingUnderlayInput,
  label: string,
): void {
  for (const row of rows) {
    const boundary = midPeriodBoundary(row, underlay);
    if (!boundary) continue;
    const named = row.name ?? row.label;
    throw new PricePeriodBoundaryError(
      boundary === "start"
        ? `${label}${named ? ` ${named}` : ""} börjar mitt i fakturaperioden (${row.validFrom}). Pris- och avtalsversioner måste börja vid nästa månadsgräns.`
        : `${label}${named ? ` ${named}` : ""} slutar mitt i fakturaperioden (${row.validTo}). Pris- och avtalsversioner måste avslutas vid en månadsgräns.`,
    );
  }
}

/**
 * Ett tillägg från mallen som börjar eller slutar inne i perioden. Det tas inte ut den månaden, och en person får
 * kontrollera fakturan. En rabatt ges för hela månaden. Vanliga avgifter och elpris har ingen valpolicy och räknas inte hit.
 */
const isPartialAddition = (component: PriceComponent, underlay: BillingUnderlayInput): boolean =>
  component.selectionPolicy !== undefined && !isReservedStandardComponentCode(component.componentCode)
  && !isDiscountRow(component.amount, component.componentType, component.calculationType) && midPeriodBoundary(component, underlay) !== null;
const partialMonthMessage = (components: PriceComponent[]): string =>
  `Kontrollera fakturan. Tillägget börjar eller slutar mitt i månaden och tas därför inte ut den här månaden: ${components.map((component) => `${component.name} (${component.validFrom ?? "utan startdatum"} till ${component.validTo ?? "tills vidare"})`).join(", ")}.`;

function billingEvents(underlay: BillingUnderlayInput): Set<string> {
  const snapshot = isObject(underlay.pricingSnapshot)
    ? underlay.pricingSnapshot
    : {};
  const result = new Set<string>();
  const candidates = [
    snapshot.billing_event,
    snapshot.billing_events,
    snapshot.events,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim())
      result.add(candidate.trim());
    if (Array.isArray(candidate)) {
      for (const entry of candidate) {
        if (typeof entry === "string" && entry.trim()) result.add(entry.trim());
        else if (isObject(entry)) {
          const key =
            stringValue(entry.event_key) ??
            stringValue(entry.type) ??
            stringValue(entry.event);
          if (key) result.add(key);
        }
      }
    }
  }
  return result;
}

/** Avgifter som kvitteras i contract_charge_ledger: en gång per avtal, eller en gång per händelse. */
const isOnceComponent = (component: PriceComponent): boolean =>
  ["once_per_contract", "one_time", "event_only"].includes(stringValue(component.metadata?.lifecycle) ?? "");
/** Samma nyckel som gridex_lock_pricing_run skriver. */
const chargeKey = (key: string, event: string) => JSON.stringify([key, event]);
const componentChargeKey = (component: PriceComponent) => chargeKey(componentKey(component), component.metadata?.lifecycle === "event_only"
  ? stringValue(component.metadata.billing_event_id) ?? stringValue(component.metadata.event) ?? "event" : "contract");

/**
 * Prisberäkningar som inte längre står fast: priset är släppt, eller så är fakturan krediterad och underlaget ersatt.
 * En engångsavgift från en sådan beräkning tas ut igen på ersättningsfakturan. gridex_lock_pricing_run har samma regel.
 */
async function releasedPricingRuns(companyId: string, runIds: string[]): Promise<Set<string>> {
  if (runIds.length === 0) return new Set();
  const { data: runs, error } = await tenantSelect(companyId, "pricing_runs", "id,status,billing_underlay_id")
    .in("id", [...new Set(runIds)]);
  if (error) throw error;
  const rows = (runs ?? []) as unknown as Array<{ id: string; status: string | null; billing_underlay_id: string | null }>;
  const underlayIds = [...new Set(rows.flatMap((row) => row.billing_underlay_id ? [row.billing_underlay_id] : []))];
  const replaced = new Set<string>();
  if (underlayIds.length > 0) {
    const { data: underlays, error: underlayError } = await tenantSelect(companyId, "billing_underlays", "id,billing_block_reason")
      .in("id", underlayIds);
    if (underlayError) throw underlayError;
    for (const row of (underlays ?? []) as unknown as Array<{ id: string; billing_block_reason: string | null }>)
      if (row.billing_block_reason === "billing_underlay_replaced") replaced.add(row.id);
  }
  return new Set(rows.filter((row) => row.status !== "locked" || (row.billing_underlay_id && replaced.has(row.billing_underlay_id))).map((row) => row.id));
}

/** Engångsavgiften kvitteras med samma nyckel som den söks med (gridex_lock_pricing_run läser metadata.component_key). */
const withChargeKeys = (components: PriceComponent[]): PriceComponent[] => components.map((component) =>
  isOnceComponent(component) && component.metadata?.component_key !== componentKey(component)
    ? { ...component, metadata: { ...component.metadata, component_key: componentKey(component) } }
    : component);

async function filterComponentsForBillingLifecycle(input: {
  companyId: string;
  underlay: BillingUnderlayInput;
  components: PriceComponent[];
  /** Engångsavgifter i samma omgång som ännu inte är journalförda. Funktionen lägger till dem som tas ut här. */
  onceCharges?: Set<string>;
}): Promise<PriceComponent[]> {
  const events = billingEvents(input.underlay);
  const onceComponents = input.components.filter(isOnceComponent);
  const alreadyCharged = new Set<string>(input.onceCharges);
  if (input.underlay.contractId && onceComponents.length > 0) {
    const keys = Array.from(new Set(onceComponents.map(componentKey)));
    const { data, error } = await supabaseService
      .from("contract_charge_ledger")
      .select("component_key,event_key,pricing_run_id")
      .eq("company_id", input.companyId)
      .eq("customer_contract_id", input.underlay.contractId)
      .in("component_key", keys);
    if (error && !databaseShapeError(error)) throw error;
    const charges = (data ?? []) as Array<{ component_key?: string | null; event_key?: string | null; pricing_run_id?: string | null }>;
    const released = await releasedPricingRuns(input.companyId, charges.flatMap((row) => row.pricing_run_id ? [row.pricing_run_id] : []));
    for (const row of charges) {
      if (row.component_key && !(row.pricing_run_id && released.has(row.pricing_run_id))) alreadyCharged.add(chargeKey(row.component_key, row.event_key ?? "contract"));
    }
  }

  const billable = input.components.filter((component) => {
    if (!componentRunsInPeriod(component, input.underlay)) return false;
    const lifecycle = stringValue(component.metadata?.lifecycle);
    if (isOnceComponent(component) && alreadyCharged.has(componentChargeKey(component))) return false;
    // En avgift på 0 kr har ingen kvittens. Raden visas bara i avtalets första period.
    if (isOnceComponent(component) && component.amount === 0 && input.underlay.isFirstContractPeriod === false) return false;
    if (lifecycle === "event_only") {
      const event = stringValue(component.metadata?.event);
      return Boolean(event && events.has(event));
    }
    return true;
  });
  for (const component of billable) {
    if (isOnceComponent(component)) input.onceCharges?.add(componentChargeKey(component));
  }
  return billable;
}

function dedupeBaseComponents(
  components: BasePriceComponent[],
): BasePriceComponent[] {
  const seen = new Set<string>();
  return components.filter((component) => {
    // Legacy snapshots could contain the same spot/portfolio leg once for
    // every price area, while an older publication serializer omitted the
    // area marker. Treat byte-equivalent commercial legs as one leg; distinct
    // weights, fixed prices or validity windows remain separate.
    const key = JSON.stringify([
      component.sourceType,
      component.weightPercent,
      component.fixedPriceSekPerKwh ?? null,
      component.validFrom ?? null,
      component.validTo ?? null,
    ]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function filterBaseComponentsForUnderlay(
  components: BasePriceComponent[],
  underlay: BillingUnderlayInput,
): BasePriceComponent[] {
  const periodRows = components.filter((component) =>
    periodOverlaps(
      component.validFrom,
      component.validTo,
      underlay.periodStart,
      underlay.periodEnd,
    ),
  );
  const areaRows = periodRows.map((component) => ({
    component,
    priceArea: readBaseComponentPriceArea(component.priceArea),
  }));
  if (!areaRows.some((row) => row.priceArea)) return dedupeBaseComponents(periodRows);
  if (!underlay.priceArea) return [];
  const underlayPriceArea = canonicalSwedishPriceArea(underlay.priceArea);
  if (!underlayPriceArea) return [];
  return dedupeBaseComponents(
    areaRows
      .filter(({ priceArea }) => !priceArea || priceArea === underlayPriceArea)
      .map(({ component }) => component),
  );
}

function databaseShapeError(error: unknown): boolean {
  const candidate = error as { code?: string; message?: string } | null;
  return Boolean(
    candidate &&
    (["42703", "42P01", "PGRST204", "PGRST205"].includes(
      String(candidate.code ?? ""),
    ) ||
      /does not exist|schema cache|column .* not found/i.test(
        candidate.message ?? "",
      )),
  );
}

async function loadPortfolioMonthlyPrice(input: {
  companyId: string;
  priceArea: PriceArea;
  billingMonth: string;
  pricePlanVersionId?: string | null;
  policy: "require_locked_period_price" | "indicative_until_locked" | "disabled";
}): Promise<{ data: Record<string, unknown> | null; error: { code?: string; message?: string } | null; isEstimate: boolean }> {
  if (!input.pricePlanVersionId || input.policy === "disabled") {
    return { data: null, error: null, isEstimate: false };
  }
  const version = await supabaseService
    .from("price_plan_versions")
    .select("snapshot_json")
    .eq("company_id", input.companyId)
    .eq("id", input.pricePlanVersionId)
    .maybeSingle();
  if (version.error) return { data: null, error: version.error, isEstimate: false };
  const snapshot = isObject(version.data?.snapshot_json)
    ? version.data.snapshot_json
    : {};
  const portfolioMethod = isObject(snapshot.portfolio_method)
    ? snapshot.portfolio_method
    : {};
  const portfolioId = stringValue(portfolioMethod.portfolio_id);
  if (!portfolioId) return { data: null, error: null, isEstimate: false };

  const settlement = await supabaseService
    .from("portfolio_monthly_settlements")
    .select(
      "id,portfolio_id,price_plan_version_id,portfolio_price_ore_per_kwh,status,revision_no,delivery_month,price_area_code,source,locked_at,calculation_snapshot_sha256,management_fee_ore_per_kwh",
    )
    .eq("company_id", input.companyId)
    .eq("portfolio_id", portfolioId)
    .eq("price_area_code", input.priceArea)
    .eq("delivery_month", `${input.billingMonth}-01`)
    .eq("price_plan_version_id", input.pricePlanVersionId)
    .eq("status", "locked")
    .eq("is_current", true)
    .order("revision_no", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (settlement.error && settlement.error.code !== "PGRST116") {
    return { data: null, error: settlement.error, isEstimate: false };
  }
  if (settlement.data) {
    return { data: settlement.data as Record<string, unknown>, error: null, isEstimate: false };
  }
  if (input.policy !== "indicative_until_locked") {
    return { data: null, error: null, isEstimate: false };
  }

  const estimate = await supabaseService
    .from("portfolio_price_estimates")
    .select("id,portfolio_id,price_plan_version_id,estimate_price_ore_per_kwh,estimate_month,price_area_code,estimate_source,confidence,non_binding,reason,expires_at,estimate_generated_at")
    .eq("company_id", input.companyId)
    .eq("portfolio_id", portfolioId)
    .eq("price_area_code", input.priceArea)
    .eq("estimate_month", `${input.billingMonth}-01`)
    .eq("price_plan_version_id", input.pricePlanVersionId)
    .eq("is_current", true)
    .eq("non_binding", true)
    .order("estimate_generated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (estimate.error && estimate.error.code !== "PGRST116") {
    return { data: null, error: estimate.error, isEstimate: true };
  }
  if (!estimate.data) return { data: null, error: null, isEstimate: true };
  const expiresAt = stringValue(estimate.data.expires_at);
  if (expiresAt && Date.parse(expiresAt) <= Date.now()) {
    return { data: null, error: null, isEstimate: true };
  }
  return {
    data: {
      ...estimate.data,
      portfolio_price_ore_per_kwh: estimate.data.estimate_price_ore_per_kwh,
      delivery_month: estimate.data.estimate_month,
      source: estimate.data.estimate_source,
      status: "indicative",
      locked_at: null,
    } as Record<string, unknown>,
    error: null,
    isEstimate: true,
  };
}

async function loadDailyQuoteFallback(input: {
  policy: MarketPriceSourcePolicy;
  priceArea: PriceArea;
  requiredResolution: "monthly" | "hourly" | "quarterly";
  generatedAt: string;
}) {
  const requestedDays = 30;
  const query = supabaseService
    .from("spot_price_daily_summaries")
    .select("id,price_date,average_sek_per_kwh,verified_at,locked_at,provider_fetched_at,updated_at,source_checksum,covered_duration_minutes,expected_duration_minutes,resolution")
    .eq("source", input.policy.sourceKey)
    .eq("price_area", input.priceArea)
    .in("status", ["verified", "locked"]);
  if (input.requiredResolution !== "monthly") {
    query.eq("resolution", input.requiredResolution === "hourly" ? "hourly" : "quarter_hour");
  }
  const { data, error } = await query.order("price_date", { ascending: false }).limit(requestedDays);
  if (error && !databaseShapeError(error)) throw error;

  // The daily source index makes each date unique within this provider and area.
  const rows = ((data ?? []) as Record<string, unknown>[]).flatMap(row => {
    const price = numberValue(row.average_sek_per_kwh);
    const date = stringValue(row.price_date);
    if (price === null || !date) return [];
    const minutes = Math.max(0, numberValue(row.covered_duration_minutes) ?? numberValue(row.expected_duration_minutes) ?? 1440);
    return [{ row, price, date, minutes }];
  });
  if (rows.length === 0) return null;

  const totalMinutes = rows.reduce((sum, day) => sum + day.minutes, 0);
  const average = totalMinutes > 0
    ? rows.reduce((sum, day) => sum + day.price * day.minutes, 0) / totalMinutes
    : rows.reduce((sum, day) => sum + day.price, 0) / rows.length;
  const newest = rows[0].row;
  const sourceAsOf = stringValue(newest.provider_fetched_at) ?? stringValue(newest.verified_at) ?? stringValue(newest.locked_at) ?? stringValue(newest.updated_at);
  const sourceAsOfMs = sourceAsOf ? Date.parse(sourceAsOf) : Number.NaN;
  const effectiveStaleAt = Number.isFinite(sourceAsOfMs)
    ? new Date(sourceAsOfMs + Math.max(1, input.policy.maxAgeMinutes) * 60_000).toISOString()
    : null;
  return {
    id: null,
    source: input.policy.sourceKey,
    provider: input.policy.sourceKey,
    price_area: input.priceArea,
    price_sek_per_kwh: average,
    average_sek_per_kwh: average,
    status: "active",
    reference_type: "preview",
    reference_period: "rolling_30_days",
    period_start: rows[rows.length - 1].date,
    period_end: rows[0].date,
    as_of: sourceAsOf,
    source_as_of: sourceAsOf,
    generated_at: input.generatedAt,
    stale_after: effectiveStaleAt,
    effective_stale_at: effectiveStaleAt,
    market_data_timestamp: sourceAsOf,
    source_currency: "SEK",
    unit: "sek_per_kwh",
    source_resolution: Array.from(new Set(rows.map(({ row }) => stringValue(row.resolution)).filter(Boolean))).join(",") || "daily",
    includes_vat: false,
    includes_supplier_fees: false,
    includes_grid_fees: false,
    requested_days: requestedDays,
    included_days: rows.length,
    is_indicative: true,
    fallback_used: true,
    fallback_reason: "preview_cache_missing",
    source_summary_ids: rows.map(({ row }) => row.id).filter(Boolean),
    source_checksum: rows.map(({ row }) => stringValue(row.source_checksum)).filter(Boolean).join(":"),
    metadata: {
      requested_days: requestedDays,
      included_days: rows.length,
      source_as_of: sourceAsOf,
      generated_at: input.generatedAt,
      fallback_reason: "preview_cache_missing",
    },
  };
}

export async function resolveBasePriceSourceValues(input: {
  companyId: string;
  priceArea: PriceArea;
  billingMonth: string;
  pricePlanVersionId?: string | null;
  fixedSekPerKwh?: number | null;
  manualSekPerKwh?: number | null;
  requiredResolution?: "monthly" | "hourly" | "quarterly";
  purpose?: "quote_preview" | "settlement";
  rounding?: "invoice_decimal_v1";
  /** Källor med noll vikt i en offert. De visas om de går att läsa, men får inte stoppa offerten. */
  unusedSources?: ReadonlyArray<"spot" | "portfolio">;
}): Promise<BasePriceSourceValues> {
  const spotUnused = input.unusedSources?.includes("spot") === true;
  const portfolioUnused = input.unusedSources?.includes("portfolio") === true;
  const policies = await loadMarketPriceSourcePolicies(input.companyId);
  const requiredResolution = input.requiredResolution ?? "monthly";
  const purpose = input.purpose ?? "settlement";
  const matchingPolicies = policies.filter((policy) =>
    policySupports({ policy, priceArea: input.priceArea, resolution: requiredResolution }),
  );
  const portfolioPolicy = matchingPolicies[0]?.portfolioPolicy ?? "require_locked_period_price";
  let spotRow: Record<string, unknown> | null = null;

  if (matchingPolicies.length > 0 && purpose === "settlement") {
    const lockedSpot = await supabaseService
      .from("spot_price_monthly_summaries")
      .select("id,source,price_area,billing_month,period_start,period_end,average_sek_per_kwh,status,locked_at,locked_by,lock_reason,verified_at,provider_fetched_at,updated_at,interval_count,expected_interval_count,covered_duration_minutes,expected_duration_minutes,quality_issues,source_checksum")
      .in("source", matchingPolicies.map((policy) => policy.sourceKey))
      .eq("price_area", input.priceArea)
      .eq("billing_month", input.billingMonth)
      .eq("status", "locked")
      .not("locked_at", "is", null);
    if (lockedSpot.error) throw lockedSpot.error;
    spotRow = selectMarketPriceRow(
      (lockedSpot.data ?? []) as Array<Record<string, unknown>>,
      matchingPolicies,
      {
        requiredResolution,
        priceArea: input.priceArea,
        enforceFreshness: false,
        dataKind: "settlement",
      },
    );
  }

  if (matchingPolicies.length > 0 && purpose === "quote_preview") {
    const previewResult = await supabaseService
      .from("market_price_previews")
      .select("id,provider,price_area,reference_period,period_start,period_end,as_of,source_as_of,generated_at,price_sek_per_kwh,source_currency,unit,includes_vat,includes_supplier_fees,includes_grid_fees,is_indicative,fallback_used,fallback_reason,stale_after,requested_days,included_days,source_resolution,status,source_checksum,metadata,updated_at")
      .in("provider", matchingPolicies.map((policy) => policy.sourceKey))
      .eq("price_area", input.priceArea)
      .eq("status", "active")
      .order("as_of", { ascending: false })
      .limit(20);

    if (previewResult.error && !spotUnused && !databaseShapeError(previewResult.error)) throw previewResult.error;
    const candidates = ((previewResult.data ?? []) as Array<Record<string, unknown>>)
      .filter((row) => numberValue(row.price_sek_per_kwh) !== null);
    const selected = selectMarketPricePreviewRow(candidates, matchingPolicies, {
      requiredResolution,
      priceArea: input.priceArea,
      referencePeriods: ["rolling_30_days", "rolling_7_days", "latest_complete_day"],
    });
    if (selected) {
      const selectedPreview = selected.row;
      spotRow = {
        ...selectedPreview,
        id: selectedPreview.id,
        source: selectedPreview.provider,
        average_sek_per_kwh: selectedPreview.price_sek_per_kwh,
        status: "preview",
        market_data_timestamp: selectedPreview.source_as_of ?? selectedPreview.as_of,
        is_indicative: true,
        is_stale: selected.isStale,
        effective_stale_at: selected.effectiveStaleAt,
        requested_days: selected.requestedDays,
        included_days: selected.includedDays,
        reference_type: "preview",
      };
    } else if (candidates.length > 0 && !spotUnused) {
      const now = Date.now();
      const staleCandidate = candidates.find((row) => {
        const source = String(row.provider ?? "");
        const policy = matchingPolicies.find((candidate) => candidate.sourceKey === source);
        if (!policy) return false;
        const globalStale = Date.parse(String(row.stale_after ?? ""));
        const sourceAsOf = Date.parse(String(row.source_as_of ?? row.as_of ?? ""));
        const tenantStale = Number.isFinite(sourceAsOf) ? sourceAsOf + policy.maxAgeMinutes * 60_000 : Number.NaN;
        const effective = Math.min(
          Number.isFinite(globalStale) ? globalStale : Number.POSITIVE_INFINITY,
          Number.isFinite(tenantStale) ? tenantStale : Number.POSITIVE_INFINITY,
        );
        return Number.isFinite(effective) && effective <= now;
      });
      if (staleCandidate) {
        throw new MarketPriceResolutionError({
          message: `Marknadsreferensen för ${input.priceArea} är stale enligt tenantens freshness-policy.`,
          code: "market_price_stale",
          status: 409,
          details: { price_area: input.priceArea, required_resolution: requiredResolution },
        });
      }
      const partial = candidates.find((row) => {
        const metadata = isObject(row.metadata) ? row.metadata : {};
        const requested = numberValue(row.requested_days) ?? numberValue(metadata.requested_days);
        const included = numberValue(row.included_days) ?? numberValue(metadata.included_days);
        return row.fallback_used === true || (requested !== null && included !== null && included < requested);
      });
      if (partial) {
        const metadata = isObject(partial.metadata) ? partial.metadata : {};
        throw new MarketPriceResolutionError({
          message: "En fullständig marknadsreferens saknas och tenantens policy tillåter inte partiell fallback.",
          code: "market_reference_window_incomplete",
          status: 409,
          details: {
            price_area: input.priceArea,
            requested_days: numberValue(partial.requested_days) ?? numberValue(metadata.requested_days),
            included_days: numberValue(partial.included_days) ?? numberValue(metadata.included_days),
            allow_indicative_latest: false,
          },
        });
      }
    }

    // Each preview candidate must use one provider's approved daily evidence.
    const fallbackPolicies = matchingPolicies.filter(policy => policy.allowIndicativeLatest);
    if (!spotRow && !spotUnused && fallbackPolicies.length > 0) {
      const now = new Date();
      const dailyCandidates = (await mapWithConcurrency(fallbackPolicies, 4, policy => loadDailyQuoteFallback({
        policy, priceArea: input.priceArea, requiredResolution, generatedAt: now.toISOString(),
      }))).filter(row => row !== null);
      const selectedFallback = selectMarketPricePreviewRow(dailyCandidates, fallbackPolicies, {
        requiredResolution,
        priceArea: input.priceArea,
        referencePeriods: ["rolling_30_days"],
        now,
      });
      // Preserve the quote's stale-data diagnostic if no provider is fresh.
      const fallback = selectedFallback?.row ?? dailyCandidates[0];
      if (fallback) spotRow = { ...fallback, status: "preview", is_stale: !selectedFallback };
    }
  }

  const portfolio = await loadPortfolioMonthlyPrice({
    ...input,
    policy: portfolioPolicy,
  });
  if (portfolio.error && !portfolioUnused && portfolio.error.code !== "PGRST116") throw portfolio.error;
  const portfolioRow = portfolio.data;

  const isPreview = purpose === "quote_preview";
  const spotPrice = numberValue(spotRow?.average_sek_per_kwh);
  const portfolioOre = numberValue(portfolioRow?.portfolio_price_ore_per_kwh);
  const exact = input.rounding === "invoice_decimal_v1";
  return {
    spotSekPerKwh: spotPrice,
    portfolioSekPerKwh: portfolioOre === null ? null : portfolioOre / 100,
    ...(exact && spotPrice !== null ? {
      exactSpotSekPerKwh: invoiceSourceDecimal(spotRow?.average_sek_per_kwh, spotPrice),
    } : {}),
    ...(exact && portfolioOre !== null ? {
      exactPortfolioSekPerKwh: divideInvoiceDecimals(
        invoiceSourceDecimal(portfolioRow?.portfolio_price_ore_per_kwh, portfolioOre), invoiceDecimal(100),
      ),
    } : {}),
    fixedSekPerKwh: input.fixedSekPerKwh ?? null,
    manualSekPerKwh: input.manualSekPerKwh ?? null,
    spotSource: spotRow
      ? {
          spot_price_summary_id: stringValue(spotRow.id),
          provider: stringValue(spotRow.provider) ?? stringValue(spotRow.source),
          source: stringValue(spotRow.source),
          price_area: stringValue(spotRow.price_area) ?? input.priceArea,
          reference_type: isPreview ? "preview" : "settlement",
          reference_period: stringValue(spotRow.reference_period) ?? (isPreview ? "latest_verified_days" : "billing_month"),
          period_start: stringValue(spotRow.period_start),
          period_end: stringValue(spotRow.period_end),
          delivery_month: stringValue(spotRow.billing_month),
          requested_delivery_month: input.billingMonth,
          status: stringValue(spotRow.status),
          verified_at: stringValue(spotRow.verified_at),
          locked_at: stringValue(spotRow.locked_at),
          as_of: stringValue(spotRow.as_of) ?? stringValue(spotRow.market_data_timestamp) ?? stringValue(spotRow.updated_at),
          market_data_timestamp: stringValue(spotRow.source_as_of) ?? stringValue(spotRow.as_of) ?? stringValue(spotRow.market_data_timestamp) ?? stringValue(spotRow.updated_at),
          price_sek_per_kwh: numberValue(spotRow.average_sek_per_kwh),
          price_ore_per_kwh: numberValue(spotRow.average_sek_per_kwh) === null ? null : Math.round(numberValue(spotRow.average_sek_per_kwh)! * 100 * 1e6) / 1e6,
          price_ex_vat_sek_per_kwh: numberValue(spotRow.average_sek_per_kwh),
          price_ex_vat_ore_per_kwh: numberValue(spotRow.average_sek_per_kwh) === null ? null : Math.round(numberValue(spotRow.average_sek_per_kwh)! * 100 * 1e6) / 1e6,
          requested_days: numberValue(spotRow.requested_days) ?? (isObject(spotRow.metadata) ? numberValue(spotRow.metadata.requested_days) : null),
          included_days: numberValue(spotRow.included_days) ?? (isObject(spotRow.metadata) ? numberValue(spotRow.metadata.included_days) : null),
          source_as_of: stringValue(spotRow.source_as_of) ?? stringValue(spotRow.as_of) ?? stringValue(spotRow.market_data_timestamp) ?? stringValue(spotRow.updated_at),
          generated_at: stringValue(spotRow.generated_at) ?? stringValue(spotRow.updated_at),
          stale_after: stringValue(spotRow.stale_after),
          effective_stale_at: stringValue(spotRow.effective_stale_at) ?? stringValue(spotRow.stale_after),
          source_resolution: stringValue(spotRow.source_resolution),
          source_currency: stringValue(spotRow.source_currency) ?? "SEK",
          unit: stringValue(spotRow.unit) ?? "sek_per_kwh",
          includes_vat: spotRow.includes_vat === true,
          includes_supplier_fees: spotRow.includes_supplier_fees === true,
          includes_grid_fees: spotRow.includes_grid_fees === true,
          interval_count: numberValue(spotRow.interval_count),
          expected_interval_count: numberValue(spotRow.expected_interval_count),
          is_indicative: isPreview,
          is_stale: spotRow.is_stale === true,
          fallback_used: spotRow.fallback_used === true,
          fallback_reason: stringValue(spotRow.fallback_reason),
          source_checksum: stringValue(spotRow.source_checksum),
        }
      : null,
    portfolioSource: portfolioRow
      ? {
          portfolio_monthly_settlement_id: portfolio.isEstimate ? null : stringValue(portfolioRow.id),
          portfolio_price_estimate_id: portfolio.isEstimate ? stringValue(portfolioRow.id) : null,
          portfolio_id: stringValue(portfolioRow.portfolio_id),
          price_plan_version_id: stringValue(portfolioRow.price_plan_version_id),
          delivery_month: stringValue(portfolioRow.delivery_month),
          price_area: stringValue(portfolioRow.price_area_code),
          status: stringValue(portfolioRow.status),
          revision_no: numberValue(portfolioRow.revision_no),
          source: stringValue(portfolioRow.source),
          locked_at: stringValue(portfolioRow.locked_at),
          estimate_generated_at: stringValue(portfolioRow.estimate_generated_at),
          expires_at: stringValue(portfolioRow.expires_at),
          non_binding: portfolio.isEstimate,
          confidence: stringValue(portfolioRow.confidence),
          reason: stringValue(portfolioRow.reason),
          calculation_snapshot_sha256: stringValue(portfolioRow.calculation_snapshot_sha256),
          management_fee_ore_per_kwh: numberValue(portfolioRow.management_fee_ore_per_kwh),
        }
      : null,
  };
}

export async function resolvePricingConfiguration(input: {
  companyId: string;
  underlay: BillingUnderlayInput;
  contract?: Record<string, unknown> | null;
  rounding?: "invoice_decimal_v1";
  onceCharges?: Set<string>;
}): Promise<{
  baseComponents: BasePriceComponent[];
  priceComponents: PriceComponent[];
  vatRate: number;
  warnings: string[];
}> {
  const warnings: string[] = [];
  const contractSnapshot = isObject(input.contract?.price_snapshot)
    ? (input.contract?.price_snapshot as Record<string, unknown>)
    : {};
  const underlaySnapshot = isObject(input.underlay.pricingSnapshot)
    ? input.underlay.pricingSnapshot
    : {};
  const snapshot =
    Object.keys(underlaySnapshot).length > 0
      ? underlaySnapshot
      : contractSnapshot;
  const snapshotBase = Array.isArray(snapshot.base_price_components_snapshot)
    ? snapshot.base_price_components_snapshot
    : Array.isArray(snapshot.base_price_components)
      ? snapshot.base_price_components
      : [];
  const snapshotComponents = Array.isArray(snapshot.price_components_snapshot)
    ? snapshot.price_components_snapshot
    : Array.isArray(snapshot.price_components)
      ? snapshot.price_components
      : [];

  const exact = input.rounding === "invoice_decimal_v1";
  const { offerLastSaleDay, periodEnd } = input.underlay;
  // Dagen tas bort före läsningen, eftersom elområdet bara läses på rader som gäller i perioden.
  const datedBase = withoutLastSaleDay(
    snapshotBase.filter(isObject).map((row) => ({ row, validTo: stringValue(row.valid_to) ?? stringValue(row.validTo) })), offerLastSaleDay, periodEnd);
  const normalizedSnapshotBase = datedBase.rows
    .map(({ row, validTo }) => normalizeBaseComponent(validTo === null ? { ...row, valid_to: null, validTo: null } : row, input.underlay, exact))
    .filter((row): row is BasePriceComponent => Boolean(row));
  assertNoMidPeriodBoundaries(
    normalizedSnapshotBase,
    input.underlay,
    "Baskomponenten",
  );
  const baseComponents = filterBaseComponentsForUnderlay(
    normalizedSnapshotBase.length > 0
      ? normalizedSnapshotBase
      : baseComponentsFromLegacySnapshot(snapshot, exact),
    input.underlay,
  );

  const datedComponents = withoutLastSaleDay(snapshotComponents
    .map((row) => {
      if (!isObject(row)) return null;
      const component = normalizePriceComponent(row);
      if (!exact || !component) return component;
      const rawAmount = numberValue(row.amount) === null ? row.value_amount : row.amount;
      return { ...component, exactAmount: invoiceSourceDecimal(rawAmount, component.amount) };
    })
    .filter((row): row is PriceComponent => Boolean(row)), offerLastSaleDay, periodEnd);
  const priceComponents = datedComponents.rows;
  const lastSaleDayWarning = datedBase.warning ?? datedComponents.warning;
  if (lastSaleDayWarning) warnings.push(lastSaleDayWarning);
  // Kunden såg aldrig de här tilläggen i priset eller avtalstexten, så de tas inte ut (se withStoredFields).
  const unseen = snapshotComponents.filter(isObject).filter((row) =>
    !normalizePriceComponent(row) && typeof row.componentType === "string" && row.selected === true && row.eligible !== false &&
    row.calculationInclusion !== "excluded" && (numberValue(row.amount) ?? 0) !== 0 && !isReservedStandardComponentCode(row.componentCode));
  if (unseen.length > 0)
    warnings.push(`Tillägget tas inte ut, eftersom det saknades i priset och avtalstexten som kunden godkände: ${unseen.map((row) => stringValue(row.name) ?? "tillägg utan namn").join(", ")}.`);
  const partial = priceComponents.filter((component) => isPartialAddition(component, input.underlay));
  const partialBilled = partial.filter((component) => component.selected !== false && component.eligible !== false && component.calculationInclusion !== "excluded");
  if (partialBilled.length > 0) warnings.push(partialMonthMessage(partialBilled));
  assertNoMidPeriodBoundaries(
    priceComponents.filter((component) => component.selectionPolicy === undefined || isReservedStandardComponentCode(component.componentCode)),
    input.underlay,
    "Priskomponenten",
  );
  const hasFrozenPriceSnapshot =
    baseComponents.length > 0 || priceComponents.length > 0;

  if (input.underlay.billingUnderlayId && !hasFrozenPriceSnapshot) {
    throw new Error(
      "Fakturering kräver ett exakt låst prissnapshot; legacy-fallback är blockerad.",
    );
  }
  if (input.underlay.billingUnderlayId && baseComponents.length === 0) {
    throw new Error(
      "Prissnapshotet saknar en giltig baskomponent för fakturaperioden och elområdet.",
    );
  }

  if (baseComponents.length === 0) {
    const contractType = stringValue(input.contract?.contract_type);
    const fixedOre = numberValue(input.contract?.fixed_price_ore_per_kwh);
    if (contractType === "fixed" && fixedOre !== null) {
      baseComponents.push({
        sourceType: "fixed",
        weightPercent: 100,
        fixedPriceSekPerKwh: fixedOre / 100,
        label: "Fastpris enligt avtal",
      });
    } else if (contractType === "portfolio") {
      baseComponents.push({
        sourceType: "portfolio",
        weightPercent: 100,
        label: "Portföljpris",
      });
    } else {
      baseComponents.push({
        sourceType: "spot",
        weightPercent: 100,
        label: "Spotpris",
      });
    }
  }

  const contractPriceComponents: PriceComponent[] = [];
  const spotMarkup = numberValue(input.contract?.spot_markup_ore_per_kwh);
  const variableFee = numberValue(input.contract?.variable_fee_ore_per_kwh);
  const monthlyFee = numberValue(input.contract?.monthly_fee_sek);
  const invoiceFee = numberValue(input.contract?.invoice_fee_sek);
  const greenFeeMode = stringValue(input.contract?.green_fee_mode);
  const greenFeeValue = numberValue(input.contract?.green_fee_value);

  if (spotMarkup !== null)
    contractPriceComponents.push({
      componentType: "markup_ore_per_kwh",
      name: "Spotpåslag enligt avtal",
      calculationType: "ore_per_kwh",
      amount: spotMarkup,
      unit: "ore_per_kwh",
      vatApplicable: true,
      periodizationMode: "none",
      priority: 100,
    });
  if (variableFee !== null)
    contractPriceComponents.push({
      componentType: "variable_fee",
      name: "Rörlig avgift enligt avtal",
      calculationType: "ore_per_kwh",
      amount: variableFee,
      unit: "ore_per_kwh",
      vatApplicable: true,
      periodizationMode: "none",
      priority: 110,
    });
  if (monthlyFee !== null)
    contractPriceComponents.push({
      componentType: "fixed_monthly_fee",
      name: "Fast månadsavgift enligt avtal",
      calculationType: "fixed_monthly",
      amount: monthlyFee,
      unit: "sek_month",
      vatApplicable: true,
      periodizationMode: "none",
      priority: 200,
    });
  if (invoiceFee !== null)
    contractPriceComponents.push({
      componentType: "invoice_fee",
      name: "Fakturaavgift enligt avtal",
      calculationType: "fixed_once",
      amount: invoiceFee,
      unit: "sek_invoice",
      vatApplicable: true,
      periodizationMode: "none",
      priority: 210,
      metadata: { lifecycle: "per_invoice", component_key: "invoice_fee" },
    });
  if (greenFeeValue !== null && greenFeeMode === "ore_per_kwh")
    contractPriceComponents.push({
      componentType: "green_energy_fee",
      name: "Grön el enligt avtal",
      calculationType: "ore_per_kwh",
      amount: greenFeeValue,
      unit: "ore_per_kwh",
      vatApplicable: true,
      periodizationMode: "none",
      priority: 300,
    });
  if (greenFeeValue !== null && greenFeeMode === "sek_per_kwh")
    contractPriceComponents.push({
      componentType: "green_energy_fee",
      name: "Grön el enligt avtal",
      calculationType: "per_kwh",
      amount: greenFeeValue,
      unit: "sek_per_kwh",
      vatApplicable: true,
      periodizationMode: "none",
      priority: 300,
    });
  if (greenFeeValue !== null && greenFeeMode === "sek_month")
    contractPriceComponents.push({
      componentType: "green_energy_fee",
      name: "Grön el enligt avtal",
      calculationType: "fixed_monthly",
      amount: greenFeeValue,
      unit: "sek_month",
      vatApplicable: true,
      periodizationMode: "none",
      priority: 300,
    });

  // Contract-level extras previously only handled by the legacy billing engine:
  // campaign discount, admin fee, start fee (first billing period only) and
  // free-form optional fee lines. These must keep billing output identical when
  // the export/billing paths run through the Pricing Core.
  const discountValue = numberValue(input.contract?.discount_value);
  const discountUnit =
    stringValue(input.contract?.discount_unit) ?? "sek_month";
  if (discountValue !== null) {
    if (discountUnit === "ore_per_kwh") {
      contractPriceComponents.push({
        componentType: "campaign_discount",
        name: "Kampanjrabatt",
        calculationType: "discount_per_kwh",
        amount: Math.abs(discountValue),
        unit: "ore_per_kwh",
        vatApplicable: true,
        periodizationMode: "none",
        priority: 400,
      });
    } else {
      contractPriceComponents.push({
        componentType: "campaign_discount",
        name: "Kampanjrabatt",
        calculationType: "discount_fixed",
        amount: Math.abs(discountValue),
        unit: discountUnit,
        vatApplicable: true,
        periodizationMode: "none",
        priority: 400,
      });
    }
  }

  const adminFee = numberValue(input.contract?.admin_fee_sek);
  if (adminFee !== null) {
    contractPriceComponents.push({
      componentType: "admin_fee",
      name: "Administrativ avgift",
      calculationType: "fixed_once",
      amount: adminFee,
      unit: "sek_once",
      vatApplicable: true,
      periodizationMode: "none",
      priority: 410,
      metadata: {
        lifecycle: "once_per_contract",
        component_key: "administration_fee",
      },
    });
  }

  const breakFee = numberValue(input.contract?.break_fee_sek);
  if (breakFee !== null) {
    contractPriceComponents.push({
      componentType: "break_fee",
      name: "Brytavgift",
      calculationType: "fixed_once",
      amount: breakFee,
      unit: "sek_event",
      vatApplicable: true,
      periodizationMode: "none",
      priority: 415,
      metadata: {
        lifecycle: "event_only",
        event: "early_termination",
        component_key: "break_fee",
      },
    });
  }

  const startFee = numberValue(input.contract?.start_fee_sek);
  const contractStart =
    stringValue(input.contract?.starts_at) ??
    stringValue(input.contract?.actual_start_at) ??
    stringValue(input.contract?.contract_start_date);
  const isFirstBillingPeriod = Boolean(
    contractStart &&
    contractStart >= input.underlay.periodStart &&
    contractStart < input.underlay.periodEnd,
  );
  if (startFee !== null && isFirstBillingPeriod) {
    contractPriceComponents.push({
      componentType: "start_fee",
      name: "Startavgift",
      calculationType: "fixed_once",
      amount: startFee,
      unit: "sek_once",
      vatApplicable: true,
      periodizationMode: "none",
      priority: 420,
      metadata: { lifecycle: "once_per_contract", component_key: "start_fee" },
    });
  }

  const optionalLines = Array.isArray(input.contract?.optional_fee_lines)
    ? (input.contract?.optional_fee_lines as unknown[])
    : [];
  for (const [index, rawLine] of optionalLines.entries()) {
    if (!isObject(rawLine)) continue;
    const label =
      stringValue(rawLine.name) ??
      stringValue(rawLine.label) ??
      `Övrig avgift ${index + 1}`;
    const amount = numberValue(rawLine.amount);
    if (amount === null) continue;
    const unit = stringValue(rawLine.unit) ?? "sek";
    contractPriceComponents.push({
      componentType: "custom_addon",
      name: label,
      calculationType:
        unit === "ore_per_kwh"
          ? "ore_per_kwh"
          : unit === "sek_invoice"
            ? "fixed_once"
            : unit === "sek_month"
              ? "fixed_monthly"
              : "fixed_once",
      amount,
      unit,
      vatApplicable: true,
      periodizationMode: "none",
      priority: 430 + index,
      metadata: {
        lifecycle:
          unit === "sek_invoice"
            ? "per_invoice"
            : unit === "sek_once" || unit === "sek_contract"
              ? "once_per_contract"
              : "recurring",
        component_key:
          stringValue(rawLine.component_code) ?? `optional_${index + 1}`,
      },
    });
  }

  if (hasFrozenPriceSnapshot) {
    const billed = await filterComponentsForBillingLifecycle({
      companyId: input.companyId,
      underlay: input.underlay,
      components: priceComponents.filter((component) => !partial.includes(component)),
      onceCharges: input.onceCharges,
    });
    const known = await withTemplateConditions({
      companyId: input.companyId,
      pricePlanVersionId: input.underlay.pricePlanVersionId,
      snapshot,
      components: billed,
    });
    if (known.unknown.length > 0)
      warnings.push(additionReviewMessage(known.unknown));
    return {
      baseComponents,
      priceComponents: withChargeKeys(known.components),
      vatRate: normalizedVatRate(
        snapshot.vat_rate,
        normalizedVatRate(input.contract?.vat_rate),
      ),
      warnings,
    };
  }

  const { data: componentRows, error } = await supabaseService
    .from("price_components")
    .select("*")
    .eq("company_id", input.companyId)
    .eq("status", "active")
    .order("priority", { ascending: true });

  if (error && error.code !== "42P01" && error.code !== "PGRST205") throw error;
  if (error)
    warnings.push(
      "Pris-komponenttabellen saknas i databasen. Kör senaste migrationen.",
    );

  const dbComponents = ((componentRows ?? []) as Record<string, unknown>[])
    .map(normalizePriceComponent)
    .filter((row): row is PriceComponent => Boolean(row));

  // Legacy tenant-level rules (pricing_component_rules) were previously only
  // applied by lib/billing/pricingEngine.ts. Merge active rules here so the
  // Pricing Core is the single calculation path; dedupe against modern
  // price_components on (componentType, name).
  const legacyRuleComponents = await loadLegacyPricingComponentRules(
    input.companyId,
    warnings,
  );
  const seenComponentKeys = new Set(
    [...contractPriceComponents, ...dbComponents, ...priceComponents].map(
      componentDedupeKey,
    ),
  );
  const mergedLegacyComponents = legacyRuleComponents.filter((component) => {
    const key = componentDedupeKey(component);
    if (seenComponentKeys.has(key)) return false;
    seenComponentKeys.add(key);
    return true;
  });

  const vatRate = normalizedVatRate(input.contract?.vat_rate);

  return {
    baseComponents,
    priceComponents: withChargeKeys(await filterComponentsForBillingLifecycle({
      companyId: input.companyId,
      underlay: input.underlay,
      components: [
        ...contractPriceComponents,
        ...dbComponents,
        ...mergedLegacyComponents,
        ...priceComponents,
      ],
      onceCharges: input.onceCharges,
    })),
    vatRate,
    warnings,
  };
}

function componentDedupeKey(component: PriceComponent): string {
  return [
    componentKey(component),
    component.calculationType,
    component.unit ?? "",
    component.validFrom ?? "",
    component.validTo ?? "",
  ].join(":");
}

async function loadLegacyPricingComponentRules(
  companyId: string,
  warnings: string[],
): Promise<PriceComponent[]> {
  try {
    const { data, error } = await supabaseService
      .from("pricing_component_rules")
      .select("*")
      .eq("company_id", companyId)
      .eq("is_active", true)
      .order("priority", { ascending: true })
      .limit(200);

    if (error) {
      if (["42P01", "42703", "PGRST204", "PGRST205"].includes(error.code ?? ""))
        return [];
      throw error;
    }

    return ((data ?? []) as Record<string, unknown>[])
      .filter((row) => {
        // Offer-scoped rules apply only via the offer/contract snapshot path.
        const scope = stringValue(row.contract_offer_id);
        return !scope;
      })
      .map(normalizePriceComponent)
      .filter((row): row is PriceComponent => Boolean(row));
  } catch {
    warnings.push(
      "Prisregler (pricing_component_rules) kunde inte läsas och ingick inte i beräkningen.",
    );
    return [];
  }
}
