import {
  commercialComponentAsPriceComponent,
  type CanonicalContractType,
  type CommercialPriceComponent,
} from "@/lib/pricing/commercialModel";
import {
  divideInvoiceDecimals, invoiceDecimal, invoiceDecimalToNumber, multiplyInvoiceDecimals, type ExactInvoiceDecimal,
} from "@/lib/pricing/exactInvoiceDecimal";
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
  /**
   * The contract's own monthly fee field, when filled in. The invoice fee is
   * removed (9 kap. 27 § ellagen); a value sent by older callers is ignored.
   */
  standardFees?: { monthlyFeeSek: number | null; invoiceFeeSek?: number | null };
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
  // Unrounded until the row is finalized, as on the invoice: percentage rows are taken from this amount.
  const exactEnergy = percentOf(
    multiplyInvoiceDecimals(invoiceDecimal(quantityKwh), invoiceDecimal(Math.max(0, input.energyPriceOrePerKwh))), 1);
  const energyExVat = invoiceDecimalToNumber(exactEnergy);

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
    standardFeeRow("monthly_fee", "Månadsavgift", input.standardFees?.monthlyFeeSek),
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
    unroundedAmountExVat: exactEnergy,
    sortOrder: 0,
  };

  // Real billing has no spot or portfolio amount without that share, and a
  // percent row on a missing base is an error there; show the same.
  const spot = shareAmount(
    exactEnergy, hasSpotShare(input.contractType), input.contractType, input.shares?.spotWeightPercent);
  const portfolio = shareAmount(
    exactEnergy, hasPortfolioShare(input.contractType), input.contractType, input.shares?.portfolioWeightPercent);
  const calculated = calculatePriceComponents({
    underlay,
    components,
    baseAmountExVat: energyExVat,
    spotAmountExVat: spot && invoiceDecimalToNumber(spot),
    portfolioAmountExVat: portfolio && invoiceDecimalToNumber(portfolio),
    exactBaseAmounts: { total: exactEnergy, spot: spot ?? undefined, portfolio: portfolio ?? undefined },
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
  code: "monthly_fee",
  name: string,
  amount: number | null | undefined,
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
    unit: "sek_month",
    calculation_type: "per_month",
    calculation_base: null,
    vat_treatment: "standard",
    selection_policy: "mandatory",
    default_selected: true,
    customer_can_deselect: false,
    admin_must_select: false,
    informational_only: false,
    lifecycle: "recurring",
    periodization_rule: "full_month",
    invoice_line_name: name,
    accounting_classification: "electricity_revenue",
    sort_order: 100,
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

function percentOf(amount: ExactInvoiceDecimal, percent: number): ExactInvoiceDecimal {
  return divideInvoiceDecimals(multiplyInvoiceDecimals(amount, invoiceDecimal(percent)), invoiceDecimal(100));
}

/** The energy amount of one share, or null when billing has no such share. */
function shareAmount(
  energy: ExactInvoiceDecimal,
  typeHasShare: boolean,
  contractType: CanonicalContractType | undefined,
  weightPercent: number | null | undefined,
): ExactInvoiceDecimal | null {
  if (!typeHasShare) return null;
  if (contractType !== "mixed" || weightPercent === undefined) return energy;
  // A blank share is saved as 50 % (normalizeContractPricing).
  if (weightPercent === null || !Number.isFinite(weightPercent))
    return percentOf(energy, 50);
  if (weightPercent <= 0) return null;
  return percentOf(energy, Math.min(weightPercent, 100));
}
