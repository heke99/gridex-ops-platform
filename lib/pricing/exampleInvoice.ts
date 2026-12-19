import {
  commercialComponentAsPriceComponent,
  type CanonicalContractType,
  type CommercialPriceComponent,
} from "@/lib/pricing/commercialModel";
import { calculatePriceComponents } from "@/lib/pricing/priceComponentCalculator";
import { finalizePricingPreview } from "@/lib/pricing/pricePreviewBuilder";
import type {
  BillingUnderlayInput,
  PricingPreviewResult,
  UnfinalizedPricingLine,
} from "@/lib/pricing/types";

/**
 * An example first invoice month for the contract editor, computed with the
 * same calculator and rounding as real billing. It shows the energy at an
 * assumed price plus the custom rows that are on by default; conditions such
 * as delivery method or customer type are not applied, and event rows are
 * left out because no event happens in the example.
 */
export function exampleInvoiceForRows(input: {
  components: CommercialPriceComponent[];
  quantityKwh: number;
  energyPriceOrePerKwh: number;
  /** The contract's own monthly and invoice fee fields, when filled in. */
  standardFees?: { monthlyFeeSek: number | null; invoiceFeeSek: number | null };
  /** Which shares of the energy price exist, as real billing has them. */
  contractType?: CanonicalContractType;
  /**
   * The mix contract's spot and portfolio shares in percent, when known. A
   * share of 0 % does not exist in billing, and a share below 100 % carries
   * only its part of the energy.
   */
  shares?: { spotWeightPercent: number | null; portfolioWeightPercent: number | null };
  vatRate?: number;
}): PricingPreviewResult {
  const vatRate = input.vatRate ?? 0.25;
  const quantityKwh = Math.max(0, input.quantityKwh);
  const energyExVat =
    Math.round(quantityKwh * Math.max(0, input.energyPriceOrePerKwh)) / 100;

  const underlay: BillingUnderlayInput = {
    companyId: "example",
    customerId: null,
    meteringPointId: null,
    priceArea: "SE3",
    quantityKwh,
    periodStart: "2027-01-01",
    periodEnd: "2027-02-01",
    activeFrom: "2027-01-01",
    invoiceCreated: true,
    isFirstContractPeriod: true,
    isFirstSitePeriod: true,
    annualChargeDue: true,
    siteCount: 1,
  };

  const standardRows = [
    standardFeeRow("monthly_fee", "Månadsavgift", input.standardFees?.monthlyFeeSek, "sek_month"),
    standardFeeRow("invoice_fee", "Fakturaavgift", input.standardFees?.invoiceFeeSek, "sek_invoice"),
  ].filter((row): row is CommercialPriceComponent => row !== null);

  const components = [...standardRows, ...input.components]
    .filter(
      (component) =>
        component.lifecycle !== "event_only" &&
        !component.informational_only &&
        (component.selection_policy === "mandatory" ||
          component.default_selected),
    )
    .map((component) =>
      commercialComponentAsPriceComponent(component, {
        selected: true,
        selectionSource:
          component.selection_policy === "mandatory" ? "mandatory" : "default",
        eligible: true,
        siteCount: 1,
        invoiceDeliveryMethod: "email",
      }),
    );

  const energyLine: UnfinalizedPricingLine = {
    lineType: "energy",
    description: "Elenergi (exempelpris)",
    quantity: quantityKwh,
    unit: "kWh",
    unitPriceExVat: input.energyPriceOrePerKwh / 100,
    amountExVat: energyExVat,
    vatRate,
    vatAmount: 0,
    amountIncVat: energyExVat,
    sortOrder: 0,
  };

  const calculated = calculatePriceComponents({
    underlay,
    components,
    baseAmountExVat: energyExVat,
    // Real billing has no spot or portfolio amount without that share, and a
    // percent row on a missing base is an error there; show the same.
    spotAmountExVat: shareAmount(
      energyExVat,
      hasSpotShare(input.contractType),
      input.contractType,
      input.shares?.spotWeightPercent,
    ),
    portfolioAmountExVat: shareAmount(
      energyExVat,
      hasPortfolioShare(input.contractType),
      input.contractType,
      input.shares?.portfolioWeightPercent,
    ),
    vatRate,
    rounding: "invoice_decimal_v1",
  });

  return finalizePricingPreview({
    lines: [energyLine, ...calculated.lines],
    warnings: calculated.warnings,
    errors: calculated.errors,
    vatRate,
    rounding: "invoice_decimal_v1",
  });
}

function standardFeeRow(
  code: "monthly_fee" | "invoice_fee",
  name: string,
  amount: number | null | undefined,
  unit: "sek_month" | "sek_invoice",
): CommercialPriceComponent | null {
  if (amount === null || amount === undefined || !Number.isFinite(amount) || amount <= 0)
    return null;
  return {
    component_reference: `example_${code}`,
    component_code: code,
    internal_name: name,
    customer_name: name,
    internal_description: null,
    customer_description: null,
    component_type: code,
    amount,
    unit,
    calculation_type: unit === "sek_month" ? "per_month" : "per_invoice",
    calculation_base: null,
    vat_treatment: "standard",
    selection_policy: "mandatory",
    default_selected: true,
    customer_can_deselect: false,
    admin_must_select: false,
    informational_only: false,
    lifecycle: unit === "sek_month" ? "recurring" : "per_invoice",
    periodization_rule: "full_month",
    invoice_line_name: name,
    accounting_classification: "electricity_revenue",
    sort_order: code === "monthly_fee" ? 100 : 110,
    valid_from: null,
    valid_to: null,
    conditions: {
      contract_types: [],
      price_option_references: [],
      price_areas: [],
      customer_types: [],
      invoice_delivery_methods: [],
      sales_channels: [],
      minimum_site_count: null,
      maximum_site_count: null,
      minimum_annual_consumption_kwh: null,
      maximum_annual_consumption_kwh: null,
      valid_from: null,
      valid_to: null,
    },
    website_published: true,
    metadata: {},
  };
}

function hasSpotShare(contractType: CanonicalContractType | undefined): boolean {
  return contractType === undefined || contractType.startsWith("variable_") || contractType === "mixed";
}

function hasPortfolioShare(contractType: CanonicalContractType | undefined): boolean {
  return contractType === undefined || contractType === "portfolio" || contractType === "mixed";
}

/** The energy amount of one share, or null when billing has no such share. */
function shareAmount(
  energyExVat: number,
  typeHasShare: boolean,
  contractType: CanonicalContractType | undefined,
  weightPercent: number | null | undefined,
): number | null {
  if (!typeHasShare) return null;
  if (
    contractType !== "mixed" ||
    weightPercent === null ||
    weightPercent === undefined ||
    !Number.isFinite(weightPercent)
  )
    return energyExVat;
  if (weightPercent <= 0) return null;
  return Math.round(energyExVat * Math.min(weightPercent, 100)) / 100;
}
