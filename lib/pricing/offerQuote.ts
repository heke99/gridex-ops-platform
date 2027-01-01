import type { IntegrationApiClient } from "@/lib/integrations/apiAuth";
import { normalizeExternalCustomerType } from "@/lib/customers/externalCustomerType";
import { persistWebsiteQuote } from "@/lib/pricing/websiteQuotes";
import { componentRunsInPeriod, withoutLastSaleDay } from "@/lib/pricing/componentPeriods";
import { normalizePriceComponent } from "@/lib/pricing/snapshotComponents";
import { calculateBasePrice } from "@/lib/pricing/basePriceCalculator";
import { assessCanonicalInvoiceFee } from "@/lib/pricing/canonicalInvoiceFee";
import { buildCanonicalContractSnapshot } from "@/lib/pricing/contractSnapshot";
import { finalizePricingPreview } from "@/lib/pricing/pricePreviewBuilder";
import { invoiceDecimal, scaleInvoiceMoney } from "@/lib/pricing/exactInvoiceDecimal";
import { calculatePriceComponents } from "@/lib/pricing/priceComponentCalculator";
import {
  MarketPriceResolutionError,
  resolveBasePriceSourceValues,
  resolvePricingConfiguration,
} from "@/lib/pricing/priceSourceResolver";
import {
  isPriceArea,
  type BasePriceSourceValues,
  type BillingUnderlayInput,
  type PriceArea,
  type PriceComponent,
} from "@/lib/pricing/types";
import {
  resolvePublicContractOffer,
  type PublicContractOffer,
} from "@/lib/website/publicContracts";
import { OFFER_INVOICE_FEE_REFUSED_MESSAGE, invoiceFeeRefused } from "@/lib/customer-contracts/invoiceFeeRule";
import { fixedPriceOreForArea } from "@/lib/pricing/fixedAreaPricing";
import { resolveQuotePublicContractOffer } from "@/lib/website/quotePublicOfferRead";
import { websiteSettlementForContract } from "@/lib/pricing/websiteSettlement";
import {
  EnergyResolutionBindingError,
  loadQuoteEnergyResolution,
  resolutionSnapshot,
  type BoundEnergyResolution,
} from "@/lib/energy/resolutionBinding";
import {
  CommercialSelectionError,
  CONTRACT_TYPES,
  commercialModelFromSnapshot,
  mergeFrozenPriceComponentsWithCommercialSelection,
  resolveCommercialSelection,
  type ContractPriceOption,
  type InvoiceDeliveryMethod,
} from "@/lib/pricing/commercialModel";


function textValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function canonicalSnapshotSchema(snapshot: Record<string, unknown>): string {
  return textValue(snapshot.snapshot_schema) ?? textValue(snapshot.schema_version) ?? "gridex_contract_pricing_v5";
}

/**
 * Converts the public API representation back to the strict internal v6
 * selection shape used by the quote engine. Public-only display fields are
 * preserved in metadata instead of being spread into the strict schema.
 */
export function internalPriceOptionForQuote(
  option: NonNullable<PublicContractOffer["price_options"]>[number],
  index: number,
): ContractPriceOption {
  return {
    price_option_reference: option.price_option_reference,
    option_code: option.option_code,
    customer_name: option.customer_name,
    internal_description: null,
    contract_type: option.contract_type,
    customer_type: option.customer_type,
    binding_months: option.binding_months,
    notice_months: option.notice_months,
    ...(option.notice_days == null ? {} : { notice_days: option.notice_days }),
    auto_renew_enabled: option.auto_renew_enabled,
    renewal_term_months: option.renewal_term_months,
    default: option.is_default,
    selection_required: option.selection_required,
    valid_from: option.valid_from,
    valid_to: option.valid_to,
    earliest_start_date: option.earliest_start_date,
    latest_start_date: option.latest_start_date,
    status: "active",
    sort_order: index,
    version_number: 1,
    area_prices: option.area_prices.map((area) => ({
      price_row_reference: area.area_price_reference,
      price_area: area.price_area,
      amount: area.energy_price_ore_per_kwh,
      unit: area.unit,
      vat_treatment: "standard",
      valid_from: area.valid_from,
      valid_to: area.valid_to,
      metadata: {},
    })),
    metadata: {
      public_price_type: option.price_type,
      public_resolution: option.resolution,
      public_currency: option.currency,
      public_unit: option.unit,
      public_fixed_price: option.fixed_price,
      public_markup: option.markup,
      public_monthly_fee: option.monthly_fee,
      is_default: option.is_default,
      selection_required: option.selection_required,
    },
  };
}


function baseComponentSourceType(component: Record<string, unknown>): string {
  return String(component.source_type ?? component.sourceType ?? "")
    .trim()
    .toLowerCase();
}

function baseComponentPriceArea(component: Record<string, unknown>): string | null {
  const value = component.price_area ?? component.priceArea;
  return typeof value === "string" && value.trim()
    ? value.trim().toUpperCase()
    : null;
}

/**
 * A fixed-price quote must freeze exactly one 100% fixed base component for
 * the customer's verified price area. The published catalogue can contain one
 * fixed row per SE area; rewriting every row to the selected area would turn
 * SE1-SE4 into four identical 100% rows and make the calculator report 400%.
 */
export function fixedBaseComponentsForQuote(input: {
  catalogBaseComponents: unknown[];
  canonicalPriceArea: PriceArea;
  selectedFixedPriceOrePerKwh: number;
  priceOptionReference: string;
  priceRowReference: string;
}): Array<Record<string, unknown>> {
  const fixedRows = input.catalogBaseComponents
    .filter(
      (value): value is Record<string, unknown> =>
        Boolean(value) && typeof value === "object" && !Array.isArray(value),
    )
    .filter((component) => baseComponentSourceType(component) === "fixed");

  const selectedTemplate =
    fixedRows.find(
      (component) =>
        baseComponentPriceArea(component) === input.canonicalPriceArea,
    ) ??
    fixedRows.find((component) => baseComponentPriceArea(component) === null) ??
    fixedRows[0] ??
    {};

  const fixedPriceSekPerKwh = input.selectedFixedPriceOrePerKwh / 100;

  return [
    {
      ...selectedTemplate,
      source_type: "fixed",
      sourceType: "fixed",
      label:
        typeof selectedTemplate.label === "string" &&
        selectedTemplate.label.trim()
          ? selectedTemplate.label
          : "Fast pris",
      weight_percent: 100,
      weightPercent: 100,
      fixed_price_sek_per_kwh: fixedPriceSekPerKwh,
      fixedPriceSekPerKwh,
      price_area: input.canonicalPriceArea,
      priceArea: input.canonicalPriceArea,
      price_option_reference: input.priceOptionReference,
      price_row_reference: input.priceRowReference,
    },
  ];
}

/** En mix behåller sina andelar. Bara den fasta delen byts till det valda prisalternativets pris för elområdet. */
export function mixedBaseComponentsForQuote(
  input: Parameters<typeof fixedBaseComponentsForQuote>[0],
): Array<Record<string, unknown>> {
  const rows = input.catalogBaseComponents.filter(
    (value): value is Record<string, unknown> =>
      Boolean(value) && typeof value === "object" && !Array.isArray(value),
  );
  const isFixed = (row: Record<string, unknown>) => baseComponentSourceType(row) === "fixed";
  const fixedRows = rows.filter(isFixed);
  const template =
    fixedRows.find((row) => baseComponentPriceArea(row) === input.canonicalPriceArea) ??
    fixedRows.find((row) => baseComponentPriceArea(row) === null);
  // Utan en fast del för elområdet finns inget att byta. Då avgör prismotorn, som tidigare.
  if (!template) return rows;
  const weight = template.weight_percent ?? template.weightPercent;
  return rows.flatMap((row) =>
    !isFixed(row)
      ? [row]
      : row === template
        ? fixedBaseComponentsForQuote({ ...input, catalogBaseComponents: [template] })
            .map((selected) => ({ ...selected, weight_percent: weight, weightPercent: weight }))
        : [],
  );
}

function quotePricingInterval(contractType: string, snapshot: Record<string, unknown>): "monthly" | "hourly" | "quarterly" | "fixed" | "portfolio" | "mixed" {
  const explicit = textValue(snapshot.interval_resolution)?.toLowerCase();
  if (explicit === "quarterly" || explicit === "quarter_hour") return "quarterly";
  if (explicit === "hourly" || explicit === "hour") return "hourly";
  const normalized = contractType.toLowerCase();
  if (normalized.includes("quarter")) return "quarterly";
  if (normalized.includes("hour")) return "hourly";
  if (normalized.includes("fixed")) return "fixed";
  if (normalized.includes("portfolio")) return "portfolio";
  if (normalized.includes("mixed") || normalized.includes("hybrid")) return "mixed";
  return "monthly";
}

export class OfferQuoteError extends Error {
  readonly code: string;
  readonly status: number;
  readonly field?: string;
  readonly details?: Record<string, unknown>;

  constructor(message: string, code: string, status = 422, field?: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "OfferQuoteError";
    this.code = code;
    this.status = status;
    this.field = field;
    this.details = details;
  }
}

function dateOnly(value: string | null | undefined): string {
  const candidate = value?.trim() ?? "";
  const [year, month, day] = candidate.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(candidate) ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new OfferQuoteError(
      "Startdatum måste anges som YYYY-MM-DD.",
      "invalid_start_date",
      400,
      "start_date",
    );
  }
  return candidate;
}

/** Rader som bara har livscykeln i metadata, till exempel "one_time", tas också ut en enda gång. */
const isOneTimeCharge = (component: PriceComponent): boolean =>
  ["once_per_contract", "once_per_site", "one_time", "annual"].includes(String(component.lifecycle ?? component.metadata?.lifecycle ?? ""));

function monthPeriod(startDate: string) {
  const billingMonth = startDate.slice(0, 7);
  const [year, month] = billingMonth.split("-").map(Number);
  const periodStart = `${billingMonth}-01`;
  const periodEnd = new Date(Date.UTC(year, month, 1))
    .toISOString()
    .slice(0, 10);
  return { billingMonth, periodStart, periodEnd };
}

function positiveNumber(value: unknown, field: string): number {
  const parsed =
    typeof value === "number"
      ? value
      : Number(String(value ?? "").replace(",", "."));
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new OfferQuoteError(
      `${field === "annual_consumption_kwh" ? "Årsförbrukning" : field} måste vara större än 0.`,
      "invalid_quote_input",
      400,
      field,
    );
  }
  return parsed;
}

export async function calculateOfferQuote(input: {
  client: IntegrationApiClient;
  offerReference: string;
  priceArea?: string | null;
  resolutionId?: string | null;
  resolutionBindingRequired?: boolean;
  annualConsumptionKwh: number;
  startDate?: string | null;
  customerType?: string | null;
  gridAreaCode?: string | null;
  postalCode?: string | null;
  priceOptionReference?: string | null;
  invoiceDeliveryMethod?: InvoiceDeliveryMethod | null;
  selectedComponentReferences?: string[];
  adminSelectedComponentReferences?: string[];
  siteCount?: number;
  /** Publication/sales channel. Defaults to `website`; Partner API passes `api`. */
  channel?: "website" | "api";
  /** Only the public website quote endpoint opts into pending-read sharing. */
  sharePublicOfferRead?: boolean;
}) {
  const channel = input.channel ?? "website";
  const offerReference = input.offerReference.trim();
  if (!offerReference)
    throw new OfferQuoteError(
      "offer_reference saknas.",
      "offer_reference_missing",
      400,
      "offer_reference",
    );
  let boundResolution: BoundEnergyResolution | null = null;
  if (input.resolutionId?.trim()) {
    try {
      boundResolution = await loadQuoteEnergyResolution({
        client: input.client,
        resolutionId: input.resolutionId,
      });
    } catch (error) {
      if (error instanceof EnergyResolutionBindingError) {
        throw new OfferQuoteError(error.message, error.code, error.status, error.field);
      }
      throw error;
    }
  } else if (input.resolutionBindingRequired) {
    throw new OfferQuoteError(
      "resolution_id saknas. Lös kundens elområde genom OPS innan quote skapas.",
      "resolution_not_found",
      400,
      "resolution_id",
    );
  }

  const clientPriceArea = input.priceArea?.trim().toUpperCase() || null;
  if (clientPriceArea && !isPriceArea(clientPriceArea)) {
    throw new OfferQuoteError(
      "price_area måste vara SE1, SE2, SE3 eller SE4.",
      "invalid_price_area",
      400,
      "price_area",
    );
  }
  if (boundResolution && clientPriceArea && clientPriceArea !== boundResolution.priceArea) {
    throw new OfferQuoteError(
      "Inskickat price_area motsäger OPS-resolutionen.",
      "price_area_mismatch",
      409,
      "price_area",
    );
  }
  if (
    boundResolution &&
    boundResolution.gridAreaCode &&
    input.gridAreaCode?.trim() &&
    input.gridAreaCode.trim().toUpperCase() !== boundResolution.gridAreaCode.toUpperCase()
  ) {
    throw new OfferQuoteError(
      "Inskickad grid_area_code motsäger OPS-resolutionen.",
      "quote_resolution_mismatch",
      409,
      "grid_area_code",
    );
  }
  const canonicalPriceArea = boundResolution?.priceArea ?? clientPriceArea;
  if (!canonicalPriceArea || !isPriceArea(canonicalPriceArea)) {
    throw new OfferQuoteError(
      "price_area saknas och kunde inte hämtas från resolution_id.",
      "energy_area_unresolved",
      422,
      "resolution_id",
    );
  }
  const canonicalGridAreaCode = boundResolution?.gridAreaCode ?? input.gridAreaCode?.trim() ?? null;
  const annualConsumptionKwh = positiveNumber(
    input.annualConsumptionKwh,
    "annual_consumption_kwh",
  );
  const startDate = dateOnly(input.startDate);

  // The external HTTP route requires customer_type. The calculator keeps the
  // historical private-customer default for internal callers and unit tests.
  const normalizedCustomerType = normalizeExternalCustomerType(input.customerType);
  if (!normalizedCustomerType.ok) {
    throw new OfferQuoteError(
      "customer_type måste vara private eller business. company accepteras tillfälligt som deprecated alias för business.",
      "invalid_customer_type",
      400,
      "customer_type",
    );
  }
  const customerType = normalizedCustomerType.value ?? "private";
  const { billingMonth, periodStart, periodEnd } = monthPeriod(startDate);
  const resolveOffer = input.sharePublicOfferRead === true
    ? resolveQuotePublicContractOffer
    : resolvePublicContractOffer;
  const offer = await resolveOffer({
    client: input.client,
    offerReference,
    customerType,
    channel,
  });
  if (!offer)
    throw new OfferQuoteError(
      "Avtalet hittades inte eller är inte publicerat för denna tenant.",
      "offer_not_found",
      404,
      "offer_reference",
    );
  const offerPricingSnapshot = offer.pricing_snapshot ?? {};
  const canonicalPriceOptions = offer.price_options?.map(
    internalPriceOptionForQuote,
  );
  const commercialModel = commercialModelFromSnapshot(
    canonicalPriceOptions?.length
      ? { ...offerPricingSnapshot, price_options: canonicalPriceOptions }
      : offerPricingSnapshot,
  );
  if (
    canonicalSnapshotSchema(offerPricingSnapshot) ===
      "gridex_contract_pricing_v6_selection" &&
    !commercialModel
  ) {
    throw new OfferQuoteError(
      "Den publicerade avtalsversionens kommersiella modell är ofullständig.",
      "commercial_model_invalid",
      422,
      "offer_reference",
    );
  }
  const invoiceDeliveryMethod =
    input.invoiceDeliveryMethod ??
    commercialModel?.invoice_delivery_methods[0] ??
    "email";
  if (
    commercialModel &&
    !commercialModel.invoice_delivery_methods.includes(invoiceDeliveryMethod)
  ) {
    throw new OfferQuoteError(
      "Valt faktureringssätt erbjuds inte för avtalet.",
      "invoice_delivery_method_not_available",
      422,
      "invoice_delivery_method",
    );
  }
  const siteCount = input.siteCount ?? 1;
  if (!Number.isSafeInteger(siteCount) || siteCount < 1) {
    throw new OfferQuoteError(
      "site_count måste vara ett heltal större än 0.",
      "invalid_site_count",
      400,
      "site_count",
    );
  }
  let commercialSelection: ReturnType<
    typeof resolveCommercialSelection
  > | null = null;
  if (commercialModel) {
    if (
      !CONTRACT_TYPES.includes(
        offer.contract_type as (typeof CONTRACT_TYPES)[number],
      )
    ) {
      throw new OfferQuoteError(
        "Avtalstypen stöds inte av den kommersiella modellen.",
        "commercial_contract_type_invalid",
        422,
        "offer_reference",
      );
    }
    try {
      commercialSelection = resolveCommercialSelection({
        model: commercialModel,
        contractType:
          offer.contract_type as (typeof CONTRACT_TYPES)[number],
        priceOptionReference: input.priceOptionReference ?? null,
        priceArea: canonicalPriceArea,
        customerType,
        invoiceDeliveryMethod,
        selectedComponentReferences:
          input.selectedComponentReferences ?? [],
        adminSelectedComponentReferences:
          input.adminSelectedComponentReferences ?? [],
        annualConsumptionKwh,
        siteCount,
        startDate,
        salesChannel: channel,
      });
    } catch (error) {
      if (error instanceof CommercialSelectionError) {
        throw new OfferQuoteError(
          error.message,
          error.code,
          422,
          error.field,
        );
      }
      throw error;
    }
  }
  const allowedPriceAreas = new Set((offer.price_areas ?? []).map((area) => area.toUpperCase()));
  if (allowedPriceAreas.size > 0 && !allowedPriceAreas.has(canonicalPriceArea)) {
    throw new OfferQuoteError(
      `Avtalet är inte publicerat för ${canonicalPriceArea}.`,
      "offer_price_area_not_available",
      422,
      "price_area",
    );
  }
  const selectedFixedPriceOrePerKwh =
    commercialSelection?.areaPrice?.unit === "sek_per_kwh"
      ? commercialSelection.areaPrice.amount * 100
      : commercialSelection?.areaPrice?.amount ??
        fixedPriceOreForArea(
          offer.pricing_snapshot,
          canonicalPriceArea,
          offer.fixed_price_ore_per_kwh,
          offer.price_areas ?? [],
        );
  if (offer.contract_type === "fixed" && selectedFixedPriceOrePerKwh === null) {
    throw new OfferQuoteError(
      `Fastpris saknas för ${canonicalPriceArea} i den publicerade avtalsversionen.`,
      "fixed_area_price_missing",
      422,
      "price_area",
    );
  }

  const invoiceFeeReadiness = assessCanonicalInvoiceFee({
    rowAmount: offer.invoice_fee_sek,
    snapshot: offer.pricing_snapshot,
  });
  if (invoiceFeeReadiness.status === "blocked") {
    const messages = {
      invoice_fee_missing:
        "Avtalet saknar en publicerad fakturaavgift. Ange 0 kr om avtalet är avgiftsfritt.",
      invoice_fee_conflict:
        "Fakturaavgiften skiljer sig mellan avtalsraden och den låsta prisversionen.",
      invoice_fee_ambiguous:
        "Den låsta prisversionen innehåller flera fakturaavgifter.",
    } as const;
    throw new OfferQuoteError(
      messages[invoiceFeeReadiness.code],
      invoiceFeeReadiness.code,
      422,
      "offer_reference",
    );
  }
  if (invoiceFeeRefused({ energyDirection: offer.energy_direction, invoiceFeeSek: invoiceFeeReadiness.amount })) {
    throw new OfferQuoteError(
      OFFER_INVOICE_FEE_REFUSED_MESSAGE,
      "invoice_fee_not_allowed",
      422,
      "offer_reference",
    );
  }

  const canonical = buildCanonicalContractSnapshot({
    contractType: offer.contract_type,
    billingModel: offer.billing_model,
    productCode: offer.product_code,
    monthlyFeeSek: offer.monthly_fee_sek,
    invoiceFeeSek: invoiceFeeReadiness.amount,
    markupOrePerKwh: offer.markup_ore_per_kwh,
    spotMarkupOrePerKwh: offer.spot_markup_ore_per_kwh,
    variableFeeOrePerKwh: offer.variable_fee_ore_per_kwh,
    fixedPriceOrePerKwh:
      selectedFixedPriceOrePerKwh ?? offer.fixed_price_ore_per_kwh,
    greenFeeMode: offer.green_fee_mode,
    greenFeeValue: offer.green_fee_value,
    spotWeightPercent: offer.spot_weight_percent,
    portfolioWeightPercent: offer.portfolio_weight_percent,
    fixedWeightPercent: offer.fixed_weight_percent,
    validFrom: startDate,
    validTo: offer.valid_to,
  });

  const monthlyConsumptionKwh = annualConsumptionKwh / 12;
  const exactSnapshot = offer.pricing_snapshot ?? {};
  const catalogBaseComponents = Array.isArray(exactSnapshot.base_components)
    ? exactSnapshot.base_components
    : Array.isArray(exactSnapshot.base_price_components_snapshot)
      ? exactSnapshot.base_price_components_snapshot
      : canonical.basePriceComponents;
  const selectedAreaPrice = commercialSelection?.areaPrice ?? null;
  const exactBaseComponents =
    (offer.contract_type === "fixed" || offer.contract_type === "mixed") &&
    commercialSelection &&
    selectedAreaPrice &&
    selectedFixedPriceOrePerKwh !== null
      ? (offer.contract_type === "fixed" ? fixedBaseComponentsForQuote : mixedBaseComponentsForQuote)({
          catalogBaseComponents,
          canonicalPriceArea: canonicalPriceArea as PriceArea,
          selectedFixedPriceOrePerKwh,
          priceOptionReference:
            commercialSelection.priceOption.price_option_reference,
          priceRowReference: selectedAreaPrice.price_row_reference,
        })
      : catalogBaseComponents;
  const frozenPriceComponents = Array.isArray(exactSnapshot.price_components)
    ? exactSnapshot.price_components
    : Array.isArray(exactSnapshot.price_components_snapshot)
      ? exactSnapshot.price_components_snapshot
      : canonical.priceComponents;
  const exactPriceComponents =
    commercialSelection && commercialModel
      ? mergeFrozenPriceComponentsWithCommercialSelection({
          frozenComponents: frozenPriceComponents,
          model: commercialModel,
          selectedComponents: commercialSelection.components,
        })
      : frozenPriceComponents;
  // Mallens egna tillägg har kvar villkoren, till exempel att avgiften bara gäller faktura på papper.
  const templateAdditions = commercialModel?.components ?? exactSnapshot.commercial_components;
  if (invoiceFeeRefused({ energyDirection: offer.energy_direction, invoiceFeeSek: null, components: [...exactPriceComponents, ...(Array.isArray(templateAdditions) ? templateAdditions : [])] })) {
    throw new OfferQuoteError(OFFER_INVOICE_FEE_REFUSED_MESSAGE, "invoice_fee_not_allowed", 422, "offer_reference");
  }
  const snapshotSchema = canonicalSnapshotSchema(exactSnapshot);
  const pricingInterval = quotePricingInterval(offer.contract_type, exactSnapshot);
  const settlement = websiteSettlementForContract({
    contractType: offer.contract_type,
    pricingInterval,
  });
  const pricingSnapshot = {
    ...exactSnapshot,
    snapshot_schema: snapshotSchema,
    pricing_model: exactSnapshot.pricing_model ?? canonical.pricingModel,
    vat_rate: exactSnapshot.vat_rate ?? canonical.vatRate,
    price_plan_id: offer.price_plan_id,
    price_plan_version_id: offer.price_plan_version_id,
    base_price_components_snapshot: exactBaseComponents,
    price_components_snapshot: exactPriceComponents,
  };
  const underlay: BillingUnderlayInput = {
    companyId: input.client.company_id,
    customerId: null,
    meteringPointId: null,
    pricePlanId: offer.price_plan_id,
    pricePlanVersionId: offer.price_plan_version_id,
    priceArea: canonicalPriceArea as PriceArea,
    quantityKwh: monthlyConsumptionKwh,
    periodStart,
    periodEnd,
    activeFrom: startDate,
    offerLastSaleDay: offer.valid_to,
    siteCount,
    invoiceCreated: true,
    pricingSnapshot,
  };

  const config = await resolvePricingConfiguration({
    companyId: input.client.company_id,
    underlay,
    contract: null,
  }).catch((error: unknown): never => {
    if (error instanceof Error && error.name === "PricePeriodBoundaryError")
      throw new OfferQuoteError(error.message, "quote_calculation_failed", 422);
    throw error;
  });
  const requiredBaseSources = new Set(config.baseComponents
    .filter((component) => component.weightPercent > 0)
    .map((component) => component.sourceType));
  const needsMarketSources = requiredBaseSources.has("spot") || requiredBaseSources.has("portfolio");
  const fixedOrePerKwh = selectedFixedPriceOrePerKwh ?? offer.fixed_price_ore_per_kwh;
  const fixedSekPerKwh = fixedOrePerKwh === null ? null : fixedOrePerKwh / 100;
  let sourceValues: BasePriceSourceValues = { fixedSekPerKwh };
  if (needsMarketSources) {
    try {
      sourceValues = await resolveBasePriceSourceValues({
        companyId: input.client.company_id,
        priceArea: canonicalPriceArea as PriceArea,
        billingMonth,
        pricePlanVersionId: offer.price_plan_version_id,
        fixedSekPerKwh,
        purpose: "quote_preview",
        unusedSources: (["spot", "portfolio"] as const).filter((source) => !requiredBaseSources.has(source)),
        requiredResolution:
          pricingInterval === "hourly" || pricingInterval === "quarterly"
            ? pricingInterval
            : "monthly",
      });
    } catch (error) {
      if (error instanceof MarketPriceResolutionError) {
        throw new OfferQuoteError(error.message, error.code, error.status, "resolution_id", error.details);
      }
      throw error;
    }
  }
  if (requiredBaseSources.has("spot") && sourceValues.spotSource?.is_stale === true) {
    throw new OfferQuoteError(
      `Marknadsreferensen för ${canonicalPriceArea} är stale och får inte användas för en ny quote.`,
      "market_price_stale",
      409,
      "resolution_id",
    );
  }
  if (requiredBaseSources.has("spot") && sourceValues.spotSekPerKwh === null) {
    throw new OfferQuoteError(
      `Marknadspris saknas eller uppfyller inte tenantens policy för ${canonicalPriceArea}, ${billingMonth} och upplösningen ${pricingInterval}.`,
      "market_price_unavailable",
      422,
      "price_area",
    );
  }
  if (requiredBaseSources.has("portfolio") && sourceValues.portfolioSekPerKwh === null) {
    throw new OfferQuoteError(
      `Portföljpris saknas för ${canonicalPriceArea} och ${billingMonth}. Avtalet kan inte beräknas enligt tenantens portfolio-policy.`,
      "portfolio_price_missing",
      422,
      "offer_reference",
    );
  }
  const base = calculateBasePrice({
    underlay,
    components: config.baseComponents,
    sourceValues,
  });
  const spotAmountExVat = base.lines
    .filter((line) => line.metadata?.source_type === "spot")
    .reduce((sum, line) => sum + line.amountExVat, 0);
  const portfolioAmountExVat = base.lines
    .filter((line) => line.metadata?.source_type === "portfolio")
    .reduce((sum, line) => sum + line.amountExVat, 0);
  const monthPrice = (month: BillingUnderlayInput, priceComponents: PriceComponent[]) => calculatePriceComponents({
    underlay: month,
    components: priceComponents,
    baseAmountExVat: base.lines.reduce(
      (sum, line) => sum + line.amountExVat,
      0,
    ),
    spotAmountExVat: base.lines.some(
      (line) => line.metadata?.source_type === "spot",
    )
      ? spotAmountExVat
      : null,
    portfolioAmountExVat: base.lines.some(
      (line) => line.metadata?.source_type === "portfolio",
    )
      ? portfolioAmountExVat
      : null,
    vatRate: config.vatRate,
  });
  const components = monthPrice(underlay, config.priceComponents);
  const preview = finalizePricingPreview({
    lines: [...base.lines, ...components.lines],
    warnings: [...config.warnings, ...base.warnings, ...components.warnings],
    errors: [...base.errors, ...components.errors],
    vatRate: config.vatRate,
  });

  if (preview.status === "failed") {
    const missingPortfolio = preview.errors.some((message) =>
      message.includes("Portföljpris saknas"),
    );
    throw new OfferQuoteError(
      missingPortfolio
        ? `Portföljpris saknas för ${canonicalPriceArea} och ${billingMonth}. Avtalet kan inte beräknas innan tenantens pris är bekräftat.`
        : preview.errors.join(" "),
      missingPortfolio ? "portfolio_price_missing" : "quote_calculation_failed",
      422,
    );
  }

  // Årskostnaden räknas månad för månad med samma prismotor som fakturan: en startavgift ingår en gång, en
  // tidsbegränsad rabatt bara så länge den gäller och ett procentpåslag på det belopp som månaden faktiskt har.
  const comingComponents = exactPriceComponents
    .map((row) => normalizePriceComponent({ ...row }))
    .filter((component): component is PriceComponent => Boolean(component?.validFrom && Date.parse(component.validFrom) >= Date.parse(periodEnd)));
  // Mallens sista säljdag är inte prisets slutdatum. Prismotorn läser fakturan likadant.
  const [startYear, startMonth] = billingMonth.split("-").map(Number);
  const yearEnd = new Date(Date.UTC(startYear, startMonth + 11, 1)).toISOString().slice(0, 10);
  const yearComponents = [...config.priceComponents, ...withoutLastSaleDay(comingComponents, offer.valid_to, yearEnd).rows];
  const lastSaleDayWarning = withoutLastSaleDay(
    [...exactBaseComponents, ...exactPriceComponents].map((row) => ({ validTo: textValue(row.valid_to) ?? textValue(row.validTo), selectionPolicy: textValue(row.selection_policy) ?? textValue(row.selectionPolicy) })),
    offer.valid_to, yearEnd).warning;
  const quoteWarnings = [...new Set([...preview.warnings, ...(lastSaleDayWarning ? [lastSaleDayWarning] : [])])];
  const yearMonths = [preview, ...Array.from({ length: 11 }, (_, index) => {
    const period = monthPeriod(new Date(Date.UTC(startYear, startMonth + index, 1)).toISOString().slice(0, 10));
    const month: BillingUnderlayInput = {
      ...underlay, periodStart: period.periodStart, periodEnd: period.periodEnd,
      isFirstContractPeriod: false, isFirstSitePeriod: false, annualChargeDue: false,
    };
    const priced = monthPrice(month, yearComponents.filter((component) => !isOneTimeCharge(component) && componentRunsInPeriod(component, month)));
    return finalizePricingPreview({ lines: [...base.lines, ...priced.lines], vatRate: config.vatRate });
  })];
  const annual = (amount: (month: typeof preview) => number) =>
    scaleInvoiceMoney(yearMonths.reduce((sum, month) => sum + amount(month), 0), invoiceDecimal(1));
  const usedSpotFallback = sourceValues.spotSource?.is_indicative === true;
  const usedPortfolioEstimate = sourceValues.portfolioSource?.non_binding === true;
  const priceAssumptions = needsMarketSources ? [
    pricingInterval === "hourly" || pricingInterval === "quarterly"
      ? "Tim- och kvartspris visas som en icke-bindande månadsindikation; slutpriset beror på verklig förbrukningsprofil per intervall."
      : "Rörligt spot- och portföljpris hämtas för valt elområde och startmånad.",
    usedSpotFallback
      ? "Spotpriset är den senaste tillåtna indikationen enligt tenantens fallback- och freshness-policy."
      : "Spotpriset kommer från exakt efterfrågad period när spot ingår i avtalet.",
    usedPortfolioEstimate
      ? "Portföljpriset är en uttryckligen icke-bindande uppskattning tills låst periodpris finns."
      : "Portföljpris används endast från låst avräkning när portfolio ingår i avtalet.",
  ] : ["Förhandskalkylen utgår från prisbasen i den publicerade avtalsversionen."];
  const assumptions = [
    "Årsförbrukningen fördelas jämnt över 12 månader i förhandskalkylen.",
    ...priceAssumptions,
    "Slutlig faktura använder verkliga mätvärden och prisperiodens låsta underlag.",
  ];
  const marketSources = [
    sourceValues.spotSource ? { type: "spot", ...sourceValues.spotSource } : null,
    sourceValues.portfolioSource ? { type: "portfolio", ...sourceValues.portfolioSource } : null,
  ].filter(Boolean) as Array<Record<string, unknown>>;
  const marketDataTimestamp =
    textValue(sourceValues.spotSource?.market_data_timestamp) ??
    textValue(sourceValues.portfolioSource?.locked_at) ??
    textValue(sourceValues.portfolioSource?.estimate_generated_at) ?? null;
  const quotePayload = {
    offer: {
      id: offerReference,
      offer_reference: offerReference,
      public_name: offer.public_name,
      product_code: offer.product_code,
      contract_type: offer.contract_type,
      energy_direction: offer.energy_direction,
      pricing_model: canonical.pricingModel,
      selected_area_price: selectedFixedPriceOrePerKwh === null
        ? null
        : {
            price_area: canonicalPriceArea,
            energy_price_ore_per_kwh: selectedFixedPriceOrePerKwh,
            unit: "ore_per_kwh",
            price_option_reference:
              commercialSelection?.priceOption.price_option_reference ?? null,
            area_price_reference:
              commercialSelection?.areaPrice?.price_row_reference ?? null,
          },
    },
    selected_area_price: selectedFixedPriceOrePerKwh === null
      ? null
      : {
          price_area: canonicalPriceArea,
          energy_price_ore_per_kwh: selectedFixedPriceOrePerKwh,
          unit: "ore_per_kwh",
          price_option_reference:
            commercialSelection?.priceOption.price_option_reference ?? null,
          area_price_reference:
            commercialSelection?.areaPrice?.price_row_reference ?? null,
        },
    input: {
      resolution_id: boundResolution?.id ?? null,
      price_area: canonicalPriceArea,
      grid_area_code: canonicalGridAreaCode,
      postal_code: input.postalCode ?? null,
      annual_consumption_kwh: annualConsumptionKwh,
      estimated_monthly_consumption_kwh: monthlyConsumptionKwh,
      start_date: startDate,
      billing_month: billingMonth,
      site_count: siteCount,
      price_option_reference:
        commercialSelection?.priceOption.price_option_reference ?? null,
      invoice_delivery_method: invoiceDeliveryMethod,
      selected_component_references:
        commercialSelection?.selectedComponentReferences ?? [],
    },
    resolution: boundResolution ? resolutionSnapshot(boundResolution) : null,
    market_reference: sourceValues.spotSource ?? null,
    estimate: {
      monthly_ex_vat: preview.totalExVat,
      monthly_vat: preview.vatAmount,
      monthly_inc_vat: preview.totalIncVat,
      annual_ex_vat: annual((month) => month.totalExVat),
      annual_vat: annual((month) => month.vatAmount),
      annual_inc_vat: annual((month) => month.totalIncVat),
    },
    lines: preview.lines.map((line) => ({
      component_code:
        typeof line.metadata?.component_code === "string"
          ? line.metadata.component_code
          : typeof line.metadata?.component_type === "string"
            ? line.metadata.component_type
            : line.lineType,
      name: line.description,
      quantity: line.quantity,
      unit:
        typeof line.metadata?.input_unit === "string"
          ? line.metadata.input_unit
          : line.unit,
      calculation_type:
        typeof line.metadata?.calculation_type === "string"
          ? line.metadata.calculation_type
          : null,
      unit_price_ex_vat: line.unitPriceExVat,
      amount_ex_vat: line.amountExVat,
      vat_rate: line.vatRate,
      vat_amount: line.vatAmount,
      amount_inc_vat: line.amountIncVat,
      metadata: line.metadata ?? {},
    })),
    energy_direction: offer.energy_direction,
    production_pricing: offer.energy_direction === "production"
      ? ((offer.pricing_snapshot?.production as Record<string, unknown> | undefined) ?? null)
      : null,
    pricing_interval: pricingInterval,
    settlement,
    estimate_method: usedSpotFallback || usedPortfolioEstimate
      ? "latest_available_market_indication"
      : pricingInterval === "hourly" || pricingInterval === "quarterly"
        ? "even_monthly_consumption_with_period_average"
        : "canonical_monthly_preview",
    source_period: billingMonth,
    source_window: { start: periodStart, end: periodEnd },
    market_data_timestamp: marketDataTimestamp,
    is_binding: settlement.energy_price_locked_at_signup,
    market_sources: marketSources,
    warnings: quoteWarnings,
    assumptions,
    pricing_snapshot_schema_version: snapshotSchema,
    snapshot_schema: snapshotSchema,
    price_option_reference:
      commercialSelection?.priceOption.price_option_reference ?? null,
    area_price_reference:
      commercialSelection?.areaPrice?.price_row_reference ?? null,
    invoice_delivery_method: invoiceDeliveryMethod,
    selected_component_references:
      commercialSelection?.selectedComponentReferences ?? [],
    mandatory_component_references:
      commercialSelection?.mandatoryComponentReferences ?? [],
    conditional_component_references:
      commercialSelection?.conditionalComponentReferences ?? [],
    site_count: siteCount,
    pricing: pricingSnapshot,
    resolved_base_components: exactBaseComponents,
    resolved_price_components: exactPriceComponents,
    pricing_snapshot: {
      ...pricingSnapshot,
      price_option_reference:
        commercialSelection?.priceOption.price_option_reference ?? null,
      area_price_reference:
        commercialSelection?.areaPrice?.price_row_reference ?? null,
      invoice_delivery_method: invoiceDeliveryMethod,
      selected_component_references:
        commercialSelection?.selectedComponentReferences ?? [],
      base_price_components_snapshot: exactBaseComponents,
      price_components_snapshot: exactPriceComponents,
    },
  };

  const persisted = await persistWebsiteQuote({
    client: input.client,
    offer,
    offerReference,
    customerType,
    priceArea: canonicalPriceArea,
    gridAreaCode: canonicalGridAreaCode,
    postalCode: input.postalCode ?? null,
    annualConsumptionKwh,
    startDate,
    marketDataTimestamp,
    marketSources,
    assumptions,
    pricingSnapshotSchemaVersion: snapshotSchema,
    resolutionId: boundResolution?.id ?? null,
    resolutionSnapshot: boundResolution ? resolutionSnapshot(boundResolution) : {},
    resolverVersion: boundResolution?.resolverVersion ?? null,
    geodataVersion: boundResolution?.geodataVersion ?? null,
    marketReference: sourceValues.spotSource ?? {},
    resolutionBindingStatus: boundResolution ? "verified" : "legacy_unverified",
    quoteSnapshot: quotePayload,
    priceOptionReference:
      commercialSelection?.priceOption.price_option_reference ?? null,
    areaPriceReference:
      commercialSelection?.areaPrice?.price_row_reference ?? null,
    invoiceDeliveryMethod,
    selectedComponentReferences:
      commercialSelection?.selectedComponentReferences ?? [],
    mandatoryComponentReferences:
      commercialSelection?.mandatoryComponentReferences ?? [],
    conditionalComponentReferences:
      commercialSelection?.conditionalComponentReferences ?? [],
    resolvedBaseComponents: exactBaseComponents,
    resolvedPriceComponents: exactPriceComponents,
    siteCount,
  });

  return {
    ...quotePayload,
    offer_reference: offerReference,
    quote_reference: persisted.quoteReference,
    valid_until: persisted.validUntil,
  };
}
