import type { ExactInvoiceDecimal } from "@/lib/pricing/exactInvoiceDecimal";

export type PriceArea = "SE1" | "SE2" | "SE3" | "SE4";

export const PRICE_AREAS: PriceArea[] = ["SE1", "SE2", "SE3", "SE4"];

export type PricingModel =
  "spot" | "fixed" | "portfolio" | "mixed" | "manual_override";

export type BasePriceSourceType = "spot" | "fixed" | "portfolio" | "manual";

export type PriceResolution = "hourly" | "quarter_hour" | "daily" | "monthly";

export type EnergyDirection =
  "consumption" | "production" | "consumption_correction";
export type SettlementType = "invoice" | "credit_invoice" | "self_billing";

export type SpotPriceInterval = {
  source: string;
  priceArea: PriceArea;
  timeStart: string;
  timeEnd: string;
  sekPerKwh: number;
  eurPerKwh: number | null;
  exchangeRate: number | null;
  resolution: "hourly" | "quarter_hour";
  sourcePayload?: Record<string, unknown>;
};

export type MonthlySpotSummary = {
  source: string;
  priceArea: PriceArea;
  billingMonth: string;
  averageSekPerKwh: number;
  minSekPerKwh: number;
  maxSekPerKwh: number;
  intervalCount: number;
  expectedIntervalCount: number;
  status: "incomplete" | "complete" | "locked";
};

export type PortfolioMonthlyPrice = {
  companyId: string;
  priceArea: PriceArea;
  billingMonth: string;
  priceExVatSekPerKwh: number;
  pricePlanId?: string | null;
  pricePlanVersionId?: string | null;
  status:
    "draft" | "confirmed" | "locked" | "published" | "corrected" | "archived";
  source: "manual" | "api" | "import" | "contract_price_version";
};

export type BasePriceComponent = {
  sourceType: BasePriceSourceType;
  weightPercent: number;
  fixedPriceSekPerKwh?: number | null;
  exactFixedPriceSekPerKwh?: ExactInvoiceDecimal;
  exactWeightPercent?: ExactInvoiceDecimal;
  label?: string | null;
  priceArea?: PriceArea | null;
  validFrom?: string | null;
  validTo?: string | null;
  metadata?: Record<string, unknown>;
};

export type PriceComponentType =
  | "markup_ore_per_kwh"
  | "fixed_monthly_fee"
  | "invoice_fee"
  | "elcertificate_fee"
  | "green_energy_fee"
  | "balancing_fee"
  | "admin_fee"
  | "environmental_fee"
  | "discount_ore_per_kwh"
  | "discount_fixed_amount"
  | "manual_adjustment"
  | "rounding"
  | "vat"
  | "spot_markup"
  | "fixed_markup"
  | "fixed_price"
  | "variable_fee"
  | "campaign_discount"
  | "custom_addon"
  | "start_fee"
  | "break_fee";

export type CalculationType =
  | "per_kwh"
  | "fixed_monthly"
  | "fixed_once"
  | "percentage"
  | "discount_per_kwh"
  | "discount_fixed"
  | "rounding"
  | "ore_per_kwh"
  | "sek_month"
  | "sek_once"
  | "per_invoice"
  | "event_only"
  | "percent_of_spot"
  | "percent_of_portfolio"
  | "percent_of_energy"
  | "percent_of_invoice_subtotal"
  | "percent_of_monthly_fixed";

export type PriceComponent = {
  componentReference?: string | null;
  componentCode?: string | null;
  componentType: PriceComponentType | string;
  name: string;
  description?: string | null;
  calculationType: CalculationType | string;
  calculationBase?: string | null;
  amount: number;
  exactAmount?: ExactInvoiceDecimal;
  unit?: string | null;
  vatApplicable?: boolean;
  invoiceLineVisible?: boolean;
  periodizationMode?: "none" | "active_days" | "full_month" | string | null;
  priority?: number | null;
  validFrom?: string | null;
  validTo?: string | null;
  selectionPolicy?:
    | "mandatory"
    | "customer_optional"
    | "admin_optional"
    | "conditional";
  calculationInclusion?: "included" | "excluded" | "conditional";
  selected?: boolean;
  selectionSource?:
    | "mandatory"
    | "customer"
    | "admin"
    | "condition"
    | "default";
  eligible?: boolean;
  lifecycle?:
    | "recurring"
    | "per_invoice"
    | "per_site"
    | "once_per_contract"
    | "once_per_site"
    | "annual"
    | "consumption_based"
    | "event_only";
  periodizationRule?:
    | "none"
    | "active_days"
    | "full_month"
    | "anniversary";
  invoiceDeliveryMethod?:
    | "email"
    | "e_invoice"
    | "paper"
    | "direct_debit";
  metadata?: Record<string, unknown>;
};

export type BillingPeriod = {
  start: string;
  end: string;
  billingMonth: string;
};

export type BillingUnderlayInput = {
  companyId: string;
  /** Preliminary period billed from estimated consumption. */
  preliminary?: boolean;
  /** Den sparade uppskattningen som underlaget bygger på: id, metod, källa och inställningsversion. */
  estimate?: Record<string, unknown> | null;
  /** Settles an earlier preliminary period (only energy-dependent components apply). */
  reconciliationOf?: string | null;
  billingUnderlayId?: string | null;
  customerId: string | null;
  customerSiteId?: string | null;
  meteringPointId: string | null;
  contractId?: string | null;
  pricePlanId?: string | null;
  pricePlanVersionId?: string | null;
  campaignId?: string | null;
  priceArea: PriceArea | null;
  quantityKwh: number | null;
  exactQuantityKwh?: string;
  energyDirection?: EnergyDirection;
  settlementType?: SettlementType;
  periodStart: string;
  periodEnd: string;
  activeFrom?: string | null;
  activeTo?: string | null;
  /** Erbjudandets sista säljdag. Den är inte prisets slutdatum (withoutLastSaleDay). */
  offerLastSaleDay?: string | null;
  siteCount?: number;
  invoiceCreated?: boolean;
  isFirstContractPeriod?: boolean;
  isFirstSitePeriod?: boolean;
  annualChargeDue?: boolean;
  contractEvent?: string | null;
  pricingSnapshot?: Record<string, unknown> | null;
};

export type BasePriceSourceValues = {
  spotSekPerKwh?: number | null;
  exactSpotSekPerKwh?: ExactInvoiceDecimal;
  exactPortfolioSekPerKwh?: ExactInvoiceDecimal;
  exactFixedSekPerKwh?: ExactInvoiceDecimal;
  portfolioSekPerKwh?: number | null;
  fixedSekPerKwh?: number | null;
  manualSekPerKwh?: number | null;
  spotSource?: Record<string, unknown> | null;
  portfolioSource?: Record<string, unknown> | null;
};

export type BasePriceResult = {
  status: "success" | "failed";
  baseSekPerKwh: number | null;
  lines: UnfinalizedPricingLine[];
  warnings: string[];
  errors: string[];
};

export type PricingPreviewLine = {
  lineType: string;
  description: string;
  quantity: number | null;
  unit: string;
  unitPriceExVat: number | null;
  amountExVat: number;
  vatRate: number;
  vatAmount: number;
  amountIncVat: number;
  sortOrder: number;
  metadata?: Record<string, unknown>;
};

export type UnfinalizedPricingLine = PricingPreviewLine & {
  unroundedAmountExVat?: ExactInvoiceDecimal;
};

export type PricingPreviewResult = {
  status: "success" | "failed" | "needs_review";
  billingUnderlayId?: string | null;
  roundingPolicy?: "invoice_decimal_v1";
  totalExVat: number;
  vatAmount: number;
  totalIncVat: number;
  lines: PricingPreviewLine[];
  warnings: string[];
  errors: string[];
};

export function isPriceArea(
  value: string | null | undefined,
): value is PriceArea {
  return (
    value === "SE1" || value === "SE2" || value === "SE3" || value === "SE4"
  );
}

/**
 * Normalize Swedish bidding-zone codes so mixed-case storage and input cannot
 * silently drop area-scoped pricing rows or match the wrong underlay.
 */
export function canonicalSwedishPriceArea(value: unknown): PriceArea | null {
  if (typeof value !== "string") return null;
  const area = value.trim().toUpperCase();
  return isPriceArea(area) ? area : null;
}

export function normalizeBillingMonth(value: string): string {
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}$/.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed.slice(0, 7);
  throw new Error("Fakturamånad måste anges som YYYY-MM.");
}
