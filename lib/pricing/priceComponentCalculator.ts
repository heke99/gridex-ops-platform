import type {
  BillingUnderlayInput,
  PriceComponent,
  UnfinalizedPricingLine,
} from "@/lib/pricing/types";
import {
  addInvoiceDecimals, divideInvoiceDecimals, invoiceDecimal, invoiceDecimalToNumber,
  multiplyInvoiceDecimals, negateInvoiceDecimal, roundConfiguredWholeKrona, subtractInvoiceDecimals,
  roundInvoiceMoney, type ExactInvoiceDecimal,
} from "@/lib/pricing/exactInvoiceDecimal";
import {
  displayPricingUnit,
  normalizePricingUnitForComponent,
  pricingUnitProblem,
  sekPerKwhFromComponent,
} from "@/lib/pricing/unitConversion";
import { isElectricityInvoiceFeeRow, separateInvoiceFeeProblem } from "@/lib/pricing/electricityInvoiceFee";
import { MarkupBasisError, markupSharePercent } from "@/lib/pricing/markupBasis";
import { stockholmMonthBounds } from "@/lib/time/stockholm";

function roundMoney(value: number): number {
  return roundInvoiceMoney(value);
}

function roundKwh(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function daysBetween(start: string, end: string): number {
  const startMs = new Date(start).getTime();
  const endMs = new Date(end).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs)
    return 0;
  return Math.ceil((endMs - startMs) / 86_400_000);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function calendarDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = value.slice(0, 10);
  return ISO_DATE.test(date) ? date : null;
}

function nextCalendarDate(date: string): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

function periodizationFactor(
  underlay: BillingUnderlayInput,
  component: PriceComponent,
): { days: number; total: number } {
  if (
    component.periodizationMode !== "active_days" &&
    component.periodizationMode !== "prorated_by_days"
  )
    return { days: 1, total: 1 };
  const periodStart = calendarDate(underlay.periodStart);
  const periodEnd = calendarDate(underlay.periodEnd);
  if (periodStart && periodEnd) {
    // Rule (owner decision H3d part 1): fixed monthly fee factor =
    // delivered days / days of the Europe/Stockholm calendar month.
    // Denominator: calendar days of the Stockholm billing month the period
    // belongs to (the underlay period is already clipped to delivery).
    // Numerator: active delivery days within that month. Contract ends_at is
    // an inclusive calendar date; the underlay period end is exclusive.
    const month = stockholmMonthBounds(periodStart.slice(0, 7));
    const monthDays = Math.max(
      daysBetween(month.startDate, month.endDateExclusive),
      1,
    );
    const activeFrom = calendarDate(underlay.activeFrom);
    const activeTo = calendarDate(underlay.activeTo);
    const starts = [month.startDate, periodStart, activeFrom].filter(
      (value): value is string => Boolean(value),
    );
    const ends = [
      month.endDateExclusive,
      periodEnd,
      activeTo ? nextCalendarDate(activeTo) : null,
    ].filter((value): value is string => Boolean(value));
    const activeStart = starts.reduce((a, b) => (b > a ? b : a));
    const activeEnd = ends.reduce((a, b) => (b < a ? b : a));
    const activeDays = Math.min(
      Math.max(daysBetween(activeStart, activeEnd), 0),
      monthDays,
    );
    return { days: activeDays, total: monthDays };
  }
  const totalDays = Math.max(
    daysBetween(underlay.periodStart, underlay.periodEnd),
    1,
  );
  const activeStart =
    underlay.activeFrom && underlay.activeFrom > underlay.periodStart
      ? underlay.activeFrom
      : underlay.periodStart;
  const activeEnd =
    underlay.activeTo && underlay.activeTo < underlay.periodEnd
      ? underlay.activeTo
      : underlay.periodEnd;
  const activeDays = Math.min(
    Math.max(daysBetween(activeStart, activeEnd), 0),
    totalDays,
  );
  return { days: activeDays, total: totalDays };
}

function metadataString(
  metadata: Record<string, unknown> | undefined,
  key: string,
): string | null {
  const value = metadata?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function metadataBoolean(
  metadata: Record<string, unknown> | undefined,
  key: string,
): boolean {
  return metadata?.[key] === true;
}

export function explicitMonthlyProrationEnabled(component: PriceComponent): boolean {
  // A monthly fee is a full-period customer fee by default. Legacy rows can contain
  // periodization_mode = prorated_by_days/active_days even when the business rule is
  // still full month. Only prorate when the price component explicitly carries a
  // proration policy in metadata, so normal monthly fees never become quantity 0.
  if (component.periodizationMode !== "prorated_by_days") return false;

  const policy =
    metadataString(component.metadata, "billing_policy") ??
    metadataString(component.metadata, "proration_policy") ??
    metadataString(component.metadata, "monthly_fee_policy");

  return (
    policy === "prorated_by_days" ||
    metadataBoolean(component.metadata, "proration_enabled") ||
    metadataBoolean(component.metadata, "explicit_proration")
  );
}

function isPercentOfSpot(component: PriceComponent): boolean {
  const raw =
    `${component.calculationType ?? ""} ${component.unit ?? ""}`.toLowerCase();
  return raw.includes("percent_of_spot");
}

function normalizedCalculationType(component: PriceComponent): string {
  if (isPercentOfSpot(component)) return "percent_of_spot";

  const unit = normalizePricingUnitForComponent({
    unit: component.unit,
    calculationType: component.calculationType,
    componentType: component.componentType,
  });

  if (component.calculationType === "discount_per_kwh")
    return "discount_per_kwh";
  if (component.calculationType === "discount_fixed") return "discount_fixed";
  if (component.calculationType === "rounding") return "rounding";
  if (unit === "ore_per_kwh" || unit === "sek_per_kwh") return "per_kwh";
  if (unit === "sek_month" || component.unit === "sek_site_month")
    return "fixed_monthly";
  if (component.unit === "sek_year") return "fixed_once";
  if (component.unit === "sek_event") return "event_only";
  if (unit === "sek_invoice" || unit === "sek_once") return "fixed_once";
  if (unit === "percentage") return "percentage";
  return component.calculationType;
}

// A discount stops at 0 kr, so it can never make a later percentage fee on the
// subtotal negative. The base falls no lower than 0 or than it would be
// without the discounts.
function withoutDiscountDeficit(base: number, discounts: number): number {
  if (base >= 0 || discounts >= 0) return base;
  return Math.min(0, base - discounts);
}

function exactWithoutDiscountDeficit(
  base: ExactInvoiceDecimal,
  discounts: ExactInvoiceDecimal | undefined,
): ExactInvoiceDecimal {
  const zero = BigInt(0);
  if (!discounts || base.numerator >= zero || discounts.numerator >= zero) return base;
  const without = subtractInvoiceDecimals(base, discounts);
  return without.numerator < zero ? without : invoiceDecimal(0);
}

function isDiscountComponent(component: PriceComponent, type: string): boolean {
  return (
    type === "discount_per_kwh" ||
    type === "discount_fixed" ||
    String(component.componentType ?? "").toLowerCase().includes("discount")
  );
}

export function calculatePriceComponents(input: {
  underlay: BillingUnderlayInput;
  components: PriceComponent[];
  baseAmountExVat: number;
  /**
   * The spot-sourced portion of the base amount (SEK ex VAT). Required for
   * percent_of_spot components; when null/undefined those components are
   * blocked with an explicit error instead of being silently skipped.
   */
  spotAmountExVat?: number | null;
  portfolioAmountExVat?: number | null;
  vatRate: number;
  startSortOrder?: number;
  rounding?: "invoice_decimal_v1";
  exactBaseAmounts?: { total: ExactInvoiceDecimal; spot?: ExactInvoiceDecimal; portfolio?: ExactInvoiceDecimal };
}): { lines: UnfinalizedPricingLine[]; warnings: string[]; errors: string[] } {
  const lines: UnfinalizedPricingLine[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  const quantityKwh = input.underlay.quantityKwh;
  let sortOrder = input.startSortOrder ?? 100;
  let runningSubtotalExVat = input.baseAmountExVat;
  let monthlyFixedAmountExVat = 0;
  // Every site has its own contract and invoice row (contract template: the
  // monthly fee is charged in full per site), so a quote for several sites
  // counts each amount in kronor once per site. An invoice is always one site.
  const siteMultiplier = Math.max(input.underlay.siteCount ?? 1, 1);
  const exact = input.rounding === "invoice_decimal_v1";
  const exactBase = exact ? input.exactBaseAmounts?.total ?? invoiceDecimal(input.baseAmountExVat) : undefined;
  let exactSubtotal = exactBase;
  let exactMonthlyFixed = exact ? invoiceDecimal(0) : undefined;
  const exactQuantity = exact && quantityKwh !== null && Number.isFinite(quantityKwh)
    ? invoiceDecimal(input.underlay.exactQuantityKwh ?? quantityKwh) : undefined;
  const hundred = invoiceDecimal(100);
  const exactSpot = exact && input.spotAmountExVat != null && Number.isFinite(input.spotAmountExVat)
    ? input.exactBaseAmounts?.spot ?? invoiceDecimal(input.spotAmountExVat) : undefined;
  const exactPortfolio = exact && input.portfolioAmountExVat != null && Number.isFinite(input.portfolioAmountExVat)
    ? input.exactBaseAmounts?.portfolio ?? invoiceDecimal(input.portfolioAmountExVat) : undefined;

  // Discounts stop at 0 kr. The calculator marks them; finalizePricingPreview
  // caps them on the rounded invoice amounts. Correction and reconciliation
  // runs price energy only and must mirror the original lines, so they are
  // not marked.
  const capDiscounts =
    input.underlay.energyDirection !== "consumption_correction" &&
    !input.underlay.reconciliationOf;
  let discountsSoFarExVat = 0;
  let exactDiscountsSoFar = exact ? invoiceDecimal(0) : undefined;
  const activeComponents = [...input.components].sort(
    (a, b) => (a.priority ?? 100) - (b.priority ?? 100),
  );
  for (const component of activeComponents) {
    if (
      component.calculationInclusion === "excluded" ||
      component.selected === false ||
      component.eligible === false
    ) {
      continue;
    }
    if (
      component.lifecycle === "per_invoice" &&
      input.underlay.invoiceCreated === false
    ) {
      continue;
    }
    if (
      component.lifecycle === "once_per_contract" &&
      input.underlay.isFirstContractPeriod === false
    ) {
      continue;
    }
    if (
      component.unit === "sek_once" &&
      component.lifecycle === undefined &&
      input.underlay.isFirstContractPeriod === false
    ) {
      // Older frozen one-time discounts were marked as a campaign. "sek_once"
      // still means once, so they are never repeated after the first period.
      continue;
    }
    if (
      component.lifecycle === "once_per_site" &&
      input.underlay.isFirstSitePeriod === false
    ) {
      continue;
    }
    if (
      component.lifecycle === "annual" &&
      input.underlay.annualChargeDue === false
    ) {
      continue;
    }
    if (
      component.lifecycle === "event_only" &&
      (!input.underlay.contractEvent ||
        input.underlay.contractEvent !==
          metadataString(component.metadata, "event"))
    ) {
      continue;
    }
    // AVT-059: the final check for every channel. A separate charge for the
    // electricity invoice never becomes a row; the run fails instead.
    const invoiceFeeProblem = separateInvoiceFeeProblem({
      componentCode: component.componentCode,
      componentType: component.componentType,
      unit: component.unit,
      lifecycle: component.lifecycle ?? metadataString(component.metadata, "lifecycle"),
      calculationType: component.calculationType,
      amount: component.amount,
    });
    if (invoiceFeeProblem) {
      errors.push(`${component.name}: ${invoiceFeeProblem}`);
      continue;
    }
    // Owner decision 2026-12-19: the invoice fee is removed. The 0 kr marker
    // the database keeps for publication never becomes an invoice row.
    if (isElectricityInvoiceFeeRow(component)) continue;
    const unitProblem = component.amount === 0 ? null : pricingUnitProblem(component);
    if (unitProblem) {
      errors.push(`${component.name}: ${unitProblem}`);
      continue;
    }
    const type = normalizedCalculationType(component);
    let quantity: number | null = 1;
    let unit = component.unit ?? "st";
    let unitPriceExVat: number | null = component.amount;
    let amountExVat = 0;
    let unroundedAmountExVat: ExactInvoiceDecimal | undefined;
    const exactComponent = exact ? component.exactAmount ?? invoiceDecimal(component.amount) : undefined;
    const exactPerKwh = () => exactComponent && (
      type === "per_kwh_ore" || normalizePricingUnitForComponent(component) === "ore_per_kwh"
        ? divideInvoiceDecimals(exactComponent, hundred) : exactComponent
    );
    const exactPercentage = (base: ExactInvoiceDecimal | undefined) => base && exactComponent
      ? divideInvoiceDecimals(multiplyInvoiceDecimals(base, exactComponent), hundred) : undefined;

    if (type === "per_kwh" || type === "per_kwh_ore") {
      if (quantityKwh === null || !Number.isFinite(quantityKwh)) {
        errors.push(`${component.name} kräver kWh för perioden.`);
        continue;
      }
      let share: number;
      try {
        share = markupSharePercent(component);
      } catch (error) {
        if (!(error instanceof MarkupBasisError)) throw error;
        errors.push(error.message);
        continue;
      }
      quantity = share === 100 ? quantityKwh : roundKwh(quantityKwh * (share / 100));
      unit = "kWh";
      const sekPerKwh =
        type === "per_kwh_ore"
          ? component.amount / 100
          : sekPerKwhFromComponent(component);
      unitPriceExVat = sekPerKwh;
      amountExVat = quantityKwh * (share / 100) * sekPerKwh;
      const exactUnit = exactPerKwh();
      if (exactQuantity && exactUnit) {
        const exactShare = share === 100 ? exactQuantity
          : divideInvoiceDecimals(multiplyInvoiceDecimals(exactQuantity, invoiceDecimal(share)), hundred);
        unroundedAmountExVat = multiplyInvoiceDecimals(exactShare, exactUnit);
      }
    } else if (type === "fixed_monthly") {
      // Fixed monthly fees are charged once per billing period by default. The unit
      // conversion layer may normalize legacy `sek` rows to `sek_month`, but the
      // monetary rule is still: one monthly charge per invoice period.
      const period = explicitMonthlyProrationEnabled(component)
        ? periodizationFactor(input.underlay, component) : { days: 1, total: 1 };
      const monthlyQuantity = period.days / period.total * siteMultiplier;
      quantity = monthlyQuantity;
      unit =
        component.unit === "sek_site_month" || siteMultiplier > 1
          ? "anläggningsmånad"
          : "månad";
      unitPriceExVat = component.amount;
      amountExVat = component.amount * monthlyQuantity;
      if (exactComponent) {
        const daysRatio = divideInvoiceDecimals(invoiceDecimal(period.days), invoiceDecimal(period.total));
        unroundedAmountExVat = multiplyInvoiceDecimals(
          multiplyInvoiceDecimals(exactComponent, daysRatio), invoiceDecimal(siteMultiplier),
        );
      }
    } else if (type === "fixed_once" || type === "event_only") {
      quantity = siteMultiplier;
      amountExVat = component.amount * siteMultiplier;
      if (exactComponent) unroundedAmountExVat = multiplyInvoiceDecimals(exactComponent, invoiceDecimal(siteMultiplier));
      unit =
        component.lifecycle === "once_per_site" || siteMultiplier > 1 ? "anläggning" : "st";
    } else if (type === "percentage") {
      const calculationBase =
        component.calculationBase ??
        metadataString(component.metadata, "calculation_base") ??
        "energy_cost_ex_vat";
      let baseValue: number | null;
      if (calculationBase === "spot_cost") {
        baseValue = input.spotAmountExVat ?? null;
      } else if (calculationBase === "portfolio_cost") {
        baseValue = input.portfolioAmountExVat ?? null;
      } else if (calculationBase === "energy_cost_inc_vat") {
        // The row itself carries VAT, so X % of the ex-VAT cost already gives
        // X % of the VAT-inclusive cost. Only a VAT-exempt row needs the gross.
        baseValue = component.vatApplicable === false
          ? input.baseAmountExVat * (1 + input.vatRate)
          : input.baseAmountExVat;
      } else if (calculationBase === "total_variable_cost") {
        baseValue = withoutDiscountDeficit(
          runningSubtotalExVat - monthlyFixedAmountExVat,
          discountsSoFarExVat,
        );
      } else if (calculationBase === "invoice_subtotal") {
        baseValue = withoutDiscountDeficit(runningSubtotalExVat, discountsSoFarExVat);
      } else if (calculationBase === "monthly_fixed_amount") {
        baseValue = monthlyFixedAmountExVat;
      } else {
        baseValue = input.baseAmountExVat;
      }
      if (baseValue === null || !Number.isFinite(baseValue)) {
        errors.push(
          `${component.name}: beräkningsbasen ${calculationBase} saknas för perioden.`,
        );
        continue;
      }
      amountExVat = baseValue * (component.amount / 100);
      if (exactBase && exactSubtotal && exactMonthlyFixed) {
        const exactBases: Record<string, ExactInvoiceDecimal | undefined> = {
          spot_cost: exactSpot,
          portfolio_cost: exactPortfolio,
          energy_cost_inc_vat: component.vatApplicable === false
            ? multiplyInvoiceDecimals(exactBase, addInvoiceDecimals(invoiceDecimal(1), invoiceDecimal(input.vatRate)))
            : exactBase,
          total_variable_cost: exactWithoutDiscountDeficit(
            subtractInvoiceDecimals(exactSubtotal, exactMonthlyFixed), exactDiscountsSoFar),
          invoice_subtotal: exactWithoutDiscountDeficit(exactSubtotal, exactDiscountsSoFar),
          monthly_fixed_amount: exactMonthlyFixed,
        };
        unroundedAmountExVat = exactPercentage(Object.hasOwn(exactBases, calculationBase) ? exactBases[calculationBase] : exactBase);
      }
      unit = "%";
      quantity = component.amount;
      unitPriceExVat = baseValue;
    } else if (type === "percent_of_spot") {
      const spotAmount = input.spotAmountExVat;
      if (
        spotAmount === null ||
        spotAmount === undefined ||
        !Number.isFinite(spotAmount)
      ) {
        errors.push(
          `${component.name}: procent av spot kräver spotprisbas för perioden och elområdet.`,
        );
        continue;
      }
      amountExVat = spotAmount * (component.amount / 100);
      unroundedAmountExVat = exactPercentage(exactSpot);
      unit = "% av spot";
    } else if (type === "discount_per_kwh") {
      if (quantityKwh === null || !Number.isFinite(quantityKwh)) {
        errors.push(`${component.name} kräver kWh för perioden.`);
        continue;
      }
      quantity = quantityKwh;
      unit = "kWh";
      const sekPerKwh = Math.abs(sekPerKwhFromComponent(component));
      unitPriceExVat = -sekPerKwh;
      amountExVat = quantityKwh * unitPriceExVat;
      const exactUnit = exactPerKwh();
      if (exactQuantity && exactUnit) {
        unroundedAmountExVat = multiplyInvoiceDecimals(exactQuantity, exactUnit.numerator > BigInt(0)
          ? negateInvoiceDecimal(exactUnit) : exactUnit);
      }
    } else if (type === "discount_fixed") {
      unitPriceExVat = -Math.abs(component.amount);
      if (siteMultiplier > 1) quantity = siteMultiplier;
      amountExVat = unitPriceExVat * siteMultiplier;
      if (exactComponent) unroundedAmountExVat = multiplyInvoiceDecimals(exactComponent.numerator > BigInt(0)
        ? negateInvoiceDecimal(exactComponent) : exactComponent, invoiceDecimal(siteMultiplier));
    } else if (type === "rounding") {
      const roundedBase = Math.round(input.baseAmountExVat);
      amountExVat = roundedBase - input.baseAmountExVat;
      unitPriceExVat = amountExVat;
      if (exactBase) unroundedAmountExVat = subtractInvoiceDecimals(roundConfiguredWholeKrona(exactBase), exactBase);
    } else {
      warnings.push(
        `Okänd beräkningstyp för ${component.name}: ${component.calculationType}`,
      );
      continue;
    }

    if (
      [
        "discount_ore_per_kwh",
        "discount_fixed_amount",
        "campaign_discount",
      ].includes(component.componentType) &&
      (unroundedAmountExVat ? unroundedAmountExVat.numerator > BigInt(0) : amountExVat > 0)
    ) {
      amountExVat = -Math.abs(amountExVat);
      if (unitPriceExVat !== null) unitPriceExVat = -Math.abs(unitPriceExVat);
      if (unroundedAmountExVat) unroundedAmountExVat = negateInvoiceDecimal(unroundedAmountExVat);
    }

    const vatRate = component.vatApplicable === false ? 0 : input.vatRate;
    const rowNet = unroundedAmountExVat ? invoiceDecimalToNumber(unroundedAmountExVat) : roundMoney(amountExVat);
    const vatAmount = exact ? 0 : roundMoney(rowNet * vatRate);
    runningSubtotalExVat += rowNet;
    if (type === "fixed_monthly") monthlyFixedAmountExVat += rowNet;
    if (unroundedAmountExVat && exactSubtotal && exactMonthlyFixed) {
      exactSubtotal = addInvoiceDecimals(exactSubtotal, unroundedAmountExVat);
      if (type === "fixed_monthly") exactMonthlyFixed = addInvoiceDecimals(exactMonthlyFixed, unroundedAmountExVat);
    }
    const capDiscount =
      capDiscounts && isDiscountComponent(component, type) && rowNet < 0;
    if (capDiscount) {
      discountsSoFarExVat += rowNet;
      if (unroundedAmountExVat && exactDiscountsSoFar)
        exactDiscountsSoFar = addInvoiceDecimals(exactDiscountsSoFar, unroundedAmountExVat);
    }
    lines.push({
      lineType: component.componentType,
      description: component.name,
      quantity,
      unit,
      unitPriceExVat,
      amountExVat: rowNet,
      vatRate,
      vatAmount,
      amountIncVat: exact ? rowNet : roundMoney(rowNet + vatAmount),
      ...(unroundedAmountExVat ? { unroundedAmountExVat } : {}),
      sortOrder,
      metadata: {
        ...(component.metadata ?? {}),
        component_reference: component.componentReference ?? null,
        component_code: component.componentCode ?? null,
        component_type: component.componentType,
        calculation_type: component.calculationType,
        calculation_base:
          component.calculationBase ??
          metadataString(component.metadata, "calculation_base"),
        input_amount: component.amount,
        input_unit: component.unit ?? component.calculationType ?? null,
        normalized_pricing_unit: normalizePricingUnitForComponent({
          unit: component.unit,
          calculationType: component.calculationType,
          componentType: component.componentType,
        }),
        display_pricing_unit: displayPricingUnit(
          normalizePricingUnitForComponent({
            unit: component.unit,
            calculationType: component.calculationType,
            componentType: component.componentType,
          }),
        ),
        vat_rate_explicit: true,
        ...(capDiscount ? { discount_line: true } : {}),
        selection_policy: component.selectionPolicy ?? null,
        calculation_inclusion:
          component.calculationInclusion ?? "included",
        selected: component.selected ?? true,
        selection_source: component.selectionSource ?? null,
        // Ineligible components are filtered above and can never become rows.
        eligibility: "eligible",
        lifecycle:
          component.lifecycle ??
          metadataString(component.metadata, "lifecycle"),
        periodization_rule: component.periodizationRule ?? null,
        invoice_delivery_method:
          component.invoiceDeliveryMethod ?? null,
      },
    });
    sortOrder += 10;
  }

  return { lines, warnings, errors };
}
