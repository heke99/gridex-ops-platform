import {
  offerHasOutdatedMarkupRule,
  markupBasisMetadata,
  markupRowName,
  OUTDATED_MARKUP_RULE_CODE,
  OUTDATED_MARKUP_RULE_MESSAGE,
} from "@/lib/pricing/markupBasis";
import { priceNumber } from "@/lib/pricing/priceNumber";
import { contractCalendarDate } from "./operationalDates";
import { createHash, randomUUID } from "node:crypto";
import { supabaseService } from "@/lib/supabase/service";
import { tenantDb } from "@/lib/supabase/tenantDb";
import { manualContractDiscountComponent } from "@/lib/pricing/manualContractDiscount";
import type { ContractMixShares } from "./documentFields";
import {
  ELECTRICITY_INVOICE_FEE_SEK,
  removedElectricityInvoiceFee,
} from "@/lib/pricing/electricityInvoiceFee";
import type {
  ContractOfferRow,
  ContractType,
  CustomerContractEventRow,
  CustomerContractEventType,
  CustomerContractRow,
  GreenFeeMode,
  CustomerContractTerminationReason,
  ContractEnergyDirection,
} from "./types";
import {
  BINDING_START_BASIS_SUPPLY_START,
  contractBindingStartOn,
  effectiveAutomaticRenewal,
  MAX_NOTICE_DAYS,
  plannedEndAfterNotice,
  contractHasFixedShare,
  storedContractEndsAt,
} from "./contractTerm";
import { ensureGridTerminationNoticeTask, isGridTerminationNoticeEvent } from "./terminationGridNotice";

export class ContractReadModelError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.name = "ContractReadModelError";
    this.code = code;
  }
}

function requiredString(
  row: Record<string, unknown>,
  field: string,
): string {
  const value = row[field];
  if (typeof value !== "string" || !value.trim()) {
    throw new ContractReadModelError(
      `canonical_contract_offer_missing_${field}`,
    );
  }
  return value;
}

function requiredBoolean(
  row: Record<string, unknown>,
  field: string,
): boolean {
  const value = row[field];
  if (typeof value !== "boolean") {
    throw new ContractReadModelError(
      `canonical_contract_offer_missing_${field}`,
    );
  }
  return value;
}

function requiredNumber(
  row: Record<string, unknown>,
  field: string,
): number {
  const value = row[field];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ContractReadModelError(
      `canonical_contract_offer_missing_${field}`,
    );
  }
  return value;
}

function requiredNullableString(
  row: Record<string, unknown>,
  field: string,
): string | null {
  if (!Object.prototype.hasOwnProperty.call(row, field)) {
    throw new ContractReadModelError(
      `canonical_contract_offer_missing_${field}`,
    );
  }
  const value = row[field];
  if (value !== null && typeof value !== "string") {
    throw new ContractReadModelError(
      `canonical_contract_offer_invalid_${field}`,
    );
  }
  return value;
}

function requiredReadiness(
  row: Record<string, unknown>,
  field: "internal_readiness" | "website_readiness" | "api_readiness",
): ContractOfferRow[typeof field] {
  const value = row[field];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ContractReadModelError(
      `canonical_contract_offer_missing_${field}`,
    );
  }
  const readiness = value as Record<string, unknown>;
  if (
    typeof readiness.ready !== "boolean" ||
    !Array.isArray(readiness.blockers)
  ) {
    throw new ContractReadModelError(
      `canonical_contract_offer_invalid_${field}`,
    );
  }
  return {
    ready: readiness.ready,
    blockers: readiness.blockers.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new ContractReadModelError(
          `canonical_contract_offer_invalid_${field}_blocker`,
        );
      }
      const blocker = item as Record<string, unknown>;
      if (
        typeof blocker.code !== "string" ||
        typeof blocker.message !== "string"
      ) {
        throw new ContractReadModelError(
          `canonical_contract_offer_invalid_${field}_blocker`,
        );
      }
      return { code: blocker.code, message: blocker.message };
    }),
  };
}

export function mapCanonicalContractOfferRow(
  raw: unknown,
): ContractOfferRow {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ContractReadModelError("canonical_contract_offer_invalid_row");
  }
  const row = raw as Record<string, unknown>;
  const mandatoryStrings = [
    "id",
    "contract_offer_id",
    "company_id",
    "name",
    "slug",
    "status",
    "offer_status",
    "lifecycle_status",
    "assignment_status",
    "internal_channel_status",
    "website_channel_status",
    "api_channel_status",
  ] as const;
  for (const field of mandatoryStrings) requiredString(row, field);

  return withoutOutdatedMarkupSale({
    ...(row as ContractOfferRow),
    id: requiredString(row, "id"),
    contract_offer_id: requiredString(row, "contract_offer_id"),
    company_id: requiredString(row, "company_id"),
    assignment_id: requiredNullableString(row, "assignment_id"),
    internal_channel_valid_from: requiredNullableString(
      row,
      "internal_channel_valid_from",
    ),
    internal_channel_valid_to: requiredNullableString(
      row,
      "internal_channel_valid_to",
    ),
    website_channel_valid_from: requiredNullableString(
      row,
      "website_channel_valid_from",
    ),
    website_channel_valid_to: requiredNullableString(
      row,
      "website_channel_valid_to",
    ),
    api_channel_valid_from: requiredNullableString(
      row,
      "api_channel_valid_from",
    ),
    api_channel_valid_to: requiredNullableString(
      row,
      "api_channel_valid_to",
    ),
    internal_sales_allowed: requiredBoolean(row, "internal_sales_allowed"),
    website_publication_allowed: requiredBoolean(
      row,
      "website_publication_allowed",
    ),
    api_publication_allowed: requiredBoolean(row, "api_publication_allowed"),
    currently_sellable: requiredBoolean(row, "currently_sellable"),
    internally_sellable_now: requiredBoolean(
      row,
      "internally_sellable_now",
    ),
    website_available_now: requiredBoolean(row, "website_available_now"),
    api_available_now: requiredBoolean(row, "api_available_now"),
    active_publication_version_count: requiredNumber(
      row,
      "active_publication_version_count",
    ),
    internal_readiness: requiredReadiness(row, "internal_readiness"),
    website_readiness: requiredReadiness(row, "website_readiness"),
    api_readiness: requiredReadiness(row, "api_readiness"),
  });
}

/** AVT-013: an offer with the older mix markup rule is shown but not sellable. */
function withoutOutdatedMarkupSale(offer: ContractOfferRow): ContractOfferRow {
  if (!offerHasOutdatedMarkupRule(offer)) return offer;
  const blocker = { code: OUTDATED_MARKUP_RULE_CODE, message: OUTDATED_MARKUP_RULE_MESSAGE };
  const blocked = (readiness: ContractOfferRow["internal_readiness"]) => ({
    ready: false,
    blockers: [...readiness.blockers, blocker],
  });
  return {
    ...offer,
    currently_sellable: false,
    internally_sellable_now: false,
    website_available_now: false,
    api_available_now: false,
    internal_readiness: blocked(offer.internal_readiness),
    website_readiness: blocked(offer.website_readiness),
    api_readiness: blocked(offer.api_readiness),
  };
}

export type LatestCustomerContractSummary = {
  contract_name: string;
  status: CustomerContractRow["status"];
  contract_type: CustomerContractRow["contract_type"];
  monthly_fee_sek: number | null;
  invoice_fee_sek: number | null;
  starts_at: string | null;
  ends_at: string | null;
  auto_renew_enabled: boolean;
  auto_renew_term_months: number | null;
  termination_notice_date: string | null;
  termination_reason: CustomerContractTerminationReason | null;
} | null;

export type LatestContractBucketFilter =
  "all" | "none" | "pending_signature" | "signed" | "active" | "closed";

export type LatestContractBucketCounts = {
  all: number;
  none: number;
  pending_signature: number;
  signed: number;
  active: number;
  closed: number;
};

type CanonicalContractBinding = {
  contract_offer_id: string;
  contract_product_id: string;
  contract_product_version_id: string;
  contract_publication_version_id: string;
  price_plan_id: string;
  price_plan_version_id: string;
  price_book_id: string | null;
  legal_bundle_version_id: string;
  offer_reference: string;
  commercial_snapshot: Record<string, unknown>;
  legal_snapshot: Record<string, unknown>;
  energy_direction: ContractEnergyDirection;
};

type ManualBindingInput = {
  /** Contract that will own the one-off offer; only it may bind the offer. */
  intendedContractId: string;
  companyId: string;
  siteId?: string | null;
  meteringPointId?: string | null;
  contractName: string;
  contractType: ContractType;
  energyDirection?: ContractEnergyDirection | null;
  campaignName?: string | null;
  campaignCode?: string | null;
  campaignVersion?: string | null;
  termsVersion?: string | null;
  fixedPriceOrePerKwh?: number | null;
  spotMarkupOrePerKwh?: number | null;
  variableFeeOrePerKwh?: number | null;
  monthlyFeeSek?: number | null;
  invoiceFeeSek?: number | null;
  startFeeSek?: number | null;
  adminFeeSek?: number | null;
  breakFeeSek?: number | null;
  vatRate?: number | null;
  discountValue?: number | null;
  discountUnit?: string | null;
  /** Whole months the discount lasts; required when a discount is set. */
  discountMonths?: number | null;
  greenFeeMode?: GreenFeeMode | null;
  greenFeeValue?: number | null;
  bindingMonths?: number | null;
  noticeMonths?: number | null;
  /** AVT-015: notice period in days; wins over noticeMonths. */
  noticeDays?: number | null;
  optionalFeeLines?: Array<Record<string, unknown>> | null;
  startsAt?: string | null;
  endsAt?: string | null;
  /** The effective renewal flag the contract row is stored with (contractTerm.effectiveAutomaticRenewal). */
  autoRenewEnabled?: boolean | null;
  /** Mixed/portfolio: the agreed shares and the company's portfolio (documentFields.parseContractMixShares). */
  mixShares?: ContractMixShares | null;
  priceSnapshot?: Record<string, unknown> | null;
  actorUserId?: string | null;
};

/**
 * Avtalsmallar step D (migration 20261222740000): the campaign length and the business
 * representative stored on the contract row. A column is only written when it has a value,
 * so an unchanged writer keeps working before the migration is deployed and an existing
 * value is never cleared by an omitted field.
 */
export function customerContractDocumentColumns(input: {
  discountMonths?: number | null;
  businessRepresentativeName?: string | null;
  businessRepresentativePersonalNumber?: string | null;
}): { discount_months?: number; business_representative_name?: string; business_representative_personal_number?: string } {
  const columns: { discount_months?: number; business_representative_name?: string; business_representative_personal_number?: string } = {};
  if (input.discountMonths !== null && input.discountMonths !== undefined) {
    if (!Number.isInteger(input.discountMonths) || input.discountMonths < 1 || input.discountMonths > 120) {
      throw new Error("Rabattens längd anges i hela månader, 1–120.");
    }
    columns.discount_months = input.discountMonths;
  }
  if (input.businessRepresentativeName) columns.business_representative_name = input.businessRepresentativeName;
  if (input.businessRepresentativePersonalNumber) {
    if (!input.businessRepresentativeName) throw new Error("Företrädarens personnummer kräver ett namn.");
    columns.business_representative_personal_number = input.businessRepresentativePersonalNumber;
  }
  return columns;
}

/**
 * Mixed and portfolio contracts are bound like a catalog offer (lib/pricing/contractPricingVersioning):
 * weighted spot/portfolio/fixed base components and a portfolio method with the company's
 * portfolio, which the one-off offer readiness requires (portfolio_id, mix shares summing to 100).
 */
function manualMixPricing(input: ManualBindingInput, priceAreas: string[]): {
  baseComponents: Array<Record<string, unknown>>;
  portfolioMethod: Record<string, unknown>;
  intervalResolution: "monthly" | "portfolio";
} {
  const shares = input.mixShares;
  if (!shares) throw new Error("Mix- och portföljavtal kräver prisandelar och en portfölj.");
  const sum = Math.round((shares.spotPercent + shares.portfolioPercent + shares.fixedPercent) * 1_000_000) / 1_000_000;
  if (sum !== 100) throw new Error("Prisandelarna måste tillsammans bli exakt 100 procent.");
  if (shares.fixedPercent > 0 && (input.fixedPriceOrePerKwh === null || input.fixedPriceOrePerKwh === undefined)) {
    throw new Error("En fast andel kräver ett fast pris (öre/kWh).");
  }
  const baseComponents: Array<Record<string, unknown>> = [];
  if (shares.spotPercent > 0) baseComponents.push({ source_type: "spot", label: "Spotpris", weight_percent: shares.spotPercent, fixed_price_sek_per_kwh: null, price_area: null });
  if (shares.portfolioPercent > 0) baseComponents.push({ source_type: "portfolio", label: "Portföljpris", weight_percent: shares.portfolioPercent, fixed_price_sek_per_kwh: null, price_area: null });
  if (shares.fixedPercent > 0) {
    for (const priceArea of priceAreas.length > 0 ? priceAreas : [null]) {
      baseComponents.push({
        source_type: "fixed",
        label: "Fast pris",
        weight_percent: shares.fixedPercent,
        fixed_price_sek_per_kwh: Math.round((input.fixedPriceOrePerKwh! / 100) * 100_000_000) / 100_000_000,
        price_area: priceArea,
      });
    }
  }
  return {
    baseComponents,
    portfolioMethod: {
      pricing_model: "portfolio_monthly_settlement",
      portfolio_id: shares.portfolioId,
      mix_shares: {
        spot_weight_percent: shares.spotPercent,
        portfolio_weight_percent: shares.portfolioPercent,
        fixed_weight_percent: shares.fixedPercent,
      },
      management_fee: { amount: 0, unit: "ore_per_kwh", calculation_base: "portfolio_cost" },
      calculation_base: "portfolio_cost",
      vat_rate: (input.vatRate ?? 25) / 100,
      settlement_timing: "after_month_close",
      estimate_rule: "none",
      display_rules: { show_historical_final: true, show_indication: false, indication_non_binding: true },
      final_billing_requires: "locked_settlement",
    },
    // A mixed contract's spot share is monthly (catalog rule); a portfolio contract settles monthly.
    intervalResolution: input.contractType === "mixed" ? "monthly" : "portfolio",
  };
}

/**
 * AVT-015: the notice columns of a customer contract. Days win over months and
 * only one unit is stored (customer_contracts_notice_one_unit_check). notice_days
 * is sent only when days are given, so callers that store months write exactly
 * what they wrote before.
 */
export function customerContractNoticeColumns(input: {
  noticeDays?: number | null;
  noticeMonths?: number | null;
}): { notice_months: number | null; notice_days?: number } {
  if (input.noticeDays !== null && input.noticeDays !== undefined) {
    if (!Number.isInteger(input.noticeDays) || input.noticeDays < 0 || input.noticeDays > MAX_NOTICE_DAYS) {
      throw new Error(`Uppsägningstiden i dagar måste vara ett heltal mellan 0 och ${MAX_NOTICE_DAYS}.`);
    }
    return { notice_months: null, notice_days: input.noticeDays };
  }
  return { notice_months: input.noticeMonths ?? null };
}

function pricingModelForContractType(contractType: ContractType): string {
  if (contractType === "fixed") return "fixed";
  if (contractType === "portfolio") return "portfolio";
  if (contractType === "mixed") return "mixed";
  return "spot";
}

function resolveManualEnergyDirection(input: ManualBindingInput): ContractEnergyDirection {
  const snapshotDirection = input.priceSnapshot?.energy_direction;
  const explicit = input.energyDirection ??
    (snapshotDirection === "production" || snapshotDirection === "consumption"
      ? snapshotDirection
      : null);
  if (explicit) return explicit;
  const production = input.priceSnapshot?.production;
  if (production && typeof production === "object" && !Array.isArray(production)) {
    const enabled = (production as Record<string, unknown>).enabled;
    if (enabled === true) return "production";
    if (enabled === false) return "consumption";
  }
  throw new Error(
    "energy_direction måste anges explicit för manuella avtal som versionslåses.",
  );
}

function pushPriceComponent(
  target: Array<Record<string, unknown>>,
  input: {
    code: string;
    name: string;
    amount?: number | null;
    unit: string;
    calculationType: string;
    priority: number;
    invoiceLineVisible?: boolean;
    metadata?: Record<string, unknown>;
  },
) {
  if (input.amount === null || input.amount === undefined) return;
  target.push({
    component_code: input.code,
    component_type: "fee",
    name: input.name,
    amount: input.amount,
    unit: input.unit,
    calculation_type: input.calculationType,
    vat_applicable: true,
    invoice_line_visible: input.invoiceLineVisible ?? true,
    periodization_mode:
      input.unit === "sek_month" ? "monthly" : "none",
    priority: input.priority,
    ...(input.metadata ? { metadata: input.metadata } : {}),
  });
}

async function resolveContractPriceAreas(input: ManualBindingInput): Promise<string[]> {
  const snapshotAreas = input.priceSnapshot?.price_areas;
  if (Array.isArray(snapshotAreas)) {
    const normalized = snapshotAreas
      .map((value) => String(value).trim().toUpperCase())
      .filter((value) => ["SE1", "SE2", "SE3", "SE4"].includes(value));
    if (normalized.length > 0) return [...new Set(normalized)];
  }

  if (input.meteringPointId) {
    const { data, error } = await supabaseService
      .from("metering_points")
      .select("price_area_code")
      .eq("id", input.meteringPointId)
      .eq("company_id", input.companyId)
      .maybeSingle();
    if (error) throw error;
    const area = data?.price_area_code?.trim().toUpperCase();
    if (area && ["SE1", "SE2", "SE3", "SE4"].includes(area)) return [area];
  }

  if (input.siteId) {
    const { data, error } = await supabaseService
      .from("customer_sites")
      .select("price_area_code")
      .eq("id", input.siteId)
      .eq("company_id", input.companyId)
      .maybeSingle();
    if (error) throw error;
    const area = data?.price_area_code?.trim().toUpperCase();
    if (area && ["SE1", "SE2", "SE3", "SE4"].includes(area)) return [area];
  }

  throw new Error(
    "Prisområde saknas. Koppla avtalet till en anläggning eller mätpunkt med SE1–SE4 innan avtalet skickas för signering.",
  );
}

/**
 * The invoice fee written on a customer contract. Owner decision 2026-12-19:
 * an electricity contract has no invoice fee (9 kap. 27 § ellagen). Nothing
 * stays nothing, 0 stays 0, and a positive fee is refused, so no form, older
 * or not, can save one.
 */
export function customerContractInvoiceFee(value: unknown): 0 | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && value.trim() === "") return null;
  return removedElectricityInvoiceFee(value);
}

/**
 * The invoice fee kept when a contract is edited. A form without the field,
 * or with the unchanged stored value from before the removal, keeps what is
 * stored (it is never billed or shown); any new value must be 0.
 */
export function updatedInvoiceFee(
  submitted: unknown,
  stored: unknown,
): number | null {
  const storedAmount =
    typeof stored === "number"
      ? stored
      : typeof stored === "string" && stored.trim() !== ""
        ? Number(stored)
        : null;
  const submittedAmount =
    typeof submitted === "number"
      ? submitted
      : typeof submitted === "string" && submitted.trim() !== ""
        ? Number(submitted.replace(",", "."))
        : null;
  if (storedAmount !== null && Number.isFinite(storedAmount)) {
    // An absent field is not a change; the database seals signed prices.
    if (submittedAmount === null) return storedAmount;
    if (Math.abs(storedAmount - submittedAmount) < 1e-9) return storedAmount;
  }
  return customerContractInvoiceFee(submitted);
}

async function prepareManualCanonicalBinding(
  input: ManualBindingInput,
): Promise<CanonicalContractBinding> {
  // The one-off offer is published, and the database requires an explicit
  // 0 kr invoice fee for that. It is a hidden marker, never an invoice row.
  removedElectricityInvoiceFee(input.invoiceFeeSek);
  const invoiceFeeSek = ELECTRICITY_INVOICE_FEE_SEK;
  const notice = customerContractNoticeColumns(input);
  const priceAreas = await resolveContractPriceAreas(input);
  const energyDirection = resolveManualEnergyDirection(input);
  // AVT-013: a mix freezes which kWh its markup is charged on.
  const markupShares = {
    spot: input.mixShares?.spotPercent ?? 0,
    portfolio: input.mixShares?.portfolioPercent ?? 0,
    fixed: input.mixShares?.fixedPercent ?? 0,
  };
  const isMix = input.contractType === "mixed";
  const markupBasis = isMix ? { metadata: markupBasisMetadata(markupShares) } : {};
  const markupName = (name: string) => isMix ? markupRowName(name, markupShares) : name;
  const priceComponents: Array<Record<string, unknown>> = [];
  pushPriceComponent(priceComponents, {
    code: "monthly_fee",
    name: "Månadsavgift",
    amount: input.monthlyFeeSek,
    unit: "sek_month",
    calculationType: "fixed_monthly",
    priority: 20,
  });
  pushPriceComponent(priceComponents, {
    code: "invoice_fee",
    name: "Fakturaavgift",
    amount: invoiceFeeSek,
    unit: "sek_invoice",
    calculationType: "per_invoice",
    priority: 25,
    invoiceLineVisible: false,
  });
  pushPriceComponent(priceComponents, {
    code: "spot_markup",
    name: markupName("Spotpåslag"),
    ...markupBasis,
    amount: input.spotMarkupOrePerKwh,
    unit: "ore_per_kwh",
    calculationType: "consumption_based",
    priority: 30,
  });
  pushPriceComponent(priceComponents, {
    code: "variable_fee",
    name: markupName("Rörlig avgift"),
    ...markupBasis,
    amount: input.variableFeeOrePerKwh,
    unit: "ore_per_kwh",
    calculationType: "consumption_based",
    priority: 40,
  });
  pushPriceComponent(priceComponents, {
    code: "green_energy_fee",
    name: "Miljöavgift",
    amount: input.greenFeeValue,
    unit: input.greenFeeMode === "sek_month" ? "sek_month" : "ore_per_kwh",
    calculationType:
      input.greenFeeMode === "sek_month" ? "fixed_monthly" : "consumption_based",
    priority: 50,
  });
  pushPriceComponent(priceComponents, {
    code: "start_fee",
    name: "Startavgift",
    amount: input.startFeeSek,
    unit: "sek_contract",
    calculationType: "fixed_once",
    priority: 60,
    metadata: { lifecycle: "once_per_contract", event: "contract_started" },
  });
  pushPriceComponent(priceComponents, {
    code: "administration_fee",
    name: "Administrationsavgift",
    amount: input.adminFeeSek,
    unit: "sek_contract",
    calculationType: "fixed_once",
    priority: 70,
    metadata: { lifecycle: "once_per_contract", event: "contract_started" },
  });
  pushPriceComponent(priceComponents, {
    code: "break_fee",
    name: "Brytavgift",
    amount: input.breakFeeSek,
    unit: "sek_event",
    calculationType: "event_only",
    priority: 80,
    metadata: { lifecycle: "event_only", event: "early_termination" },
  });

  const discount = manualContractDiscountComponent({
    value: input.discountValue,
    unit: input.discountUnit,
    months: input.discountMonths,
    campaignName: input.campaignName,
    campaignCode: input.campaignCode,
    campaignVersion: input.campaignVersion,
  });
  if (discount) priceComponents.push(discount);

  for (const [index, line] of (input.optionalFeeLines ?? []).entries()) {
    // AVT-048: a fee without a readable amount is not 0 kr and is not dropped.
    const amount = priceNumber(line.amount) ?? priceNumber(line.value);
    const unit = String(line.unit ?? "sek_month");
    if (amount === null) {
      throw new Error(
        `Tillägget "${String(line.name ?? line.label ?? index + 1)}" saknar belopp. Fyll i beloppet på avtalet.`,
      );
    }
    priceComponents.push({
      ...line,
      component_code: String(line.component_code ?? `optional_fee_${index + 1}`),
      component_type: String(line.component_type ?? "fee"),
      name: String(line.name ?? line.label ?? `Tillägg ${index + 1}`),
      amount,
      unit,
      calculation_type: String(
        line.calculation_type ??
          (unit === "ore_per_kwh" ? "consumption_based" : "fixed_monthly"),
      ),
      vat_applicable: line.vat_applicable ?? true,
      invoice_line_visible: line.invoice_line_visible ?? true,
      priority: Number(line.priority ?? 100 + index),
    });
  }

  const mixPricing =
    input.contractType === "mixed" || input.contractType === "portfolio"
      ? manualMixPricing(input, priceAreas)
      : null;
  const baseComponents = mixPricing
    ? mixPricing.baseComponents
    : input.fixedPriceOrePerKwh === null || input.fixedPriceOrePerKwh === undefined
      ? []
      : priceAreas.map((priceArea) => ({
          source_type: "manual",
          label: `Fastpris ${priceArea}`,
          weight_percent: 100,
          fixed_price_sek_per_kwh: input.fixedPriceOrePerKwh! / 100,
          price_area: priceArea,
          metadata: { source: "manual_customer_contract" },
        }));

  const pricingSnapshot = {
    ...(input.priceSnapshot ?? {}),
    schema: "gridex_manual_contract_pricing_v1",
    pricing_model: pricingModelForContractType(input.contractType),
    contract_type: input.contractType,
    energy_direction: energyDirection,
    price_areas: priceAreas,
    vat_rate: input.vatRate ?? 25,
    fixed_price_ore_per_kwh: input.fixedPriceOrePerKwh ?? null,
    spot_markup_ore_per_kwh: input.spotMarkupOrePerKwh ?? null,
    variable_fee_ore_per_kwh: input.variableFeeOrePerKwh ?? null,
    monthly_fee_sek: input.monthlyFeeSek ?? null,
    invoice_fee_sek: invoiceFeeSek,
    discount_value: discount ? input.discountValue ?? null : null,
    discount_unit: discount ? input.discountUnit ?? null : null,
    discount_months: discount ? input.discountMonths ?? null : null,
    green_fee_mode: input.greenFeeMode ?? "none",
    green_fee_value: input.greenFeeValue ?? null,
    // AVT-015: the frozen terms carry a notice period in days (offers store months only).
    ...(notice.notice_days !== undefined ? { notice_days: notice.notice_days } : {}),
    base_components: baseComponents,
    price_components: priceComponents,
    ...(mixPricing
      ? { portfolio_method: mixPricing.portfolioMethod, interval_resolution: mixPricing.intervalResolution }
      : {}),
  };

  const { data, error } = await supabaseService.rpc(
    "gridex_prepare_manual_contract_binding",
    {
      p_company_id: input.companyId,
      p_payload: {
        intended_contract_id: input.intendedContractId,
        name: input.contractName,
        contract_type: input.contractType,
        customer_type: "both",
        pricing_model: pricingModelForContractType(input.contractType),
        energy_direction: energyDirection,
        campaign_name: input.campaignName ?? null,
        campaign_code: input.campaignCode ?? null,
        campaign_version: input.campaignVersion ?? null,
        terms_version: input.termsVersion ?? "canonical",
        fixed_price_ore_per_kwh: input.fixedPriceOrePerKwh ?? null,
        spot_markup_ore_per_kwh: input.spotMarkupOrePerKwh ?? null,
        variable_fee_ore_per_kwh: input.variableFeeOrePerKwh ?? null,
        monthly_fee_sek: input.monthlyFeeSek ?? null,
        invoice_fee_sek: invoiceFeeSek,
        green_fee_mode: input.greenFeeMode ?? "none",
        green_fee_value: input.greenFeeValue ?? null,
        discount_value: discount ? input.discountValue ?? null : null,
        discount_unit: discount ? input.discountUnit ?? null : null,
        discount_months: discount ? input.discountMonths ?? null : null,
        start_fee_sek: input.startFeeSek ?? null,
        admin_fee_sek: input.adminFeeSek ?? null,
        break_fee_sek: input.breakFeeSek ?? null,
        vat_rate: input.vatRate ?? 25,
        default_binding_months: input.bindingMonths ?? null,
        default_notice_months: notice.notice_months,
        optional_fee_lines: input.optionalFeeLines ?? [],
        // AVT-037: the one-off offer renews exactly when the contract row does.
        automatic_renewal: effectiveAutomaticRenewal(input),
        valid_from: input.startsAt ?? null,
        valid_to: input.endsAt ?? null,
      },
      p_pricing_snapshot: pricingSnapshot,
      p_actor_user_id: input.actorUserId ?? null,
    },
  );
  if (error) throw error;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("canonical_manual_contract_binding_missing");
  }
  return {
    ...(data as Omit<CanonicalContractBinding, "energy_direction">),
    energy_direction: energyDirection,
  };
}

export async function listContractOffers(
  options: {
    activeOnly?: boolean;
    companyId?: string | null;
    includeArchived?: boolean;
    lifecycleStatuses?: string[];
    limit?: number;
    offset?: number;
  } = {},
): Promise<ContractOfferRow[]> {
  let query = supabaseService
    .from("canonical_internal_contract_offers_v")
    .select("*")
    .order("is_active", { ascending: false })
    .order("updated_at", { ascending: false });

  if (options.companyId) {
    query = query.eq("company_id", options.companyId);
  }

  if (options.activeOnly) {
    query = query
      .eq("lifecycle_status", "published")
      .eq("currently_sellable", true);
  } else if (options.lifecycleStatuses?.length) {
    query = query.in("lifecycle_status", options.lifecycleStatuses);
  } else if (!options.includeArchived) {
    query = query.not("lifecycle_status", "in", "(archived,superseded)");
  }

  const limit = Math.min(Math.max(options.limit ?? 100, 1), 200);
  const offset = Math.max(options.offset ?? 0, 0);
  query = query.range(offset, offset + limit - 1);

  const { data, error } = await query;
  if (error) throw error;

  const offers = (data ?? []).map(mapCanonicalContractOfferRow);
  return options.activeOnly
    ? offers.filter((offer) => offer.currently_sellable)
    : offers;
}

export async function getContractOfferById(
  id: string,
  companyId?: string | null,
): Promise<ContractOfferRow | null> {
  let query = supabaseService.from("canonical_internal_contract_offers_v").select("*").eq("id", id);

  if (companyId) {
    query = query.eq("company_id", companyId);
  }

  const { data, error } = await query.maybeSingle();

  if (error) throw error;
  return data ? mapCanonicalContractOfferRow(data) : null;
}

export async function getPreviousContractOfferVersion(input: {
  companyId: string;
  versionSeriesId: string | null | undefined;
  versionNumber: number | null | undefined;
}): Promise<ContractOfferRow | null> {
  if (!input.versionSeriesId || !Number.isFinite(Number(input.versionNumber))) {
    return null;
  }

  const currentVersion = Number(input.versionNumber);
  if (currentVersion <= 1) return null;

  const { data, error } = await supabaseService
    .from("canonical_internal_contract_offers_v")
    .select("*")
    .eq("company_id", input.companyId)
    .eq("version_series_id", input.versionSeriesId)
    .lt("version_number", currentVersion)
    .order("version_number", { ascending: false })
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data ? mapCanonicalContractOfferRow(data) : null;
}

export async function listCustomerContractsByCustomerId(
  customerId: string,
  options: { companyId?: string | null; limit?: number } = {},
): Promise<CustomerContractRow[]> {
  let query = supabaseService
    .from("customer_contracts")
    .select("*")
    .eq("customer_id", customerId);

  if (options.companyId) {
    query = query.eq("company_id", options.companyId);
  }

  const { data, error } = await query
    .order("created_at", { ascending: false })
    .limit(options.limit ?? 100);

  if (error) throw error;
  return (data ?? []) as CustomerContractRow[];
}

export async function listLatestCustomerContractsByCustomerIds(
  customerIds: string[],
  options: { companyId?: string | null } = {},
): Promise<Map<string, LatestCustomerContractSummary>> {
  const result = new Map<string, LatestCustomerContractSummary>();

  if (customerIds.length === 0) {
    return result;
  }

  let query = supabaseService
    .from("customer_contracts")
    .select("*")
    .in("customer_id", customerIds);

  if (options.companyId) {
    query = query.eq("company_id", options.companyId);
  }

  const { data, error } = await query.order("created_at", { ascending: false });

  if (error) throw error;

  const rows = (data ?? []) as CustomerContractRow[];

  for (const row of rows) {
    if (!result.has(row.customer_id)) {
      result.set(row.customer_id, {
        contract_name: row.contract_name,
        status: row.status,
        contract_type: row.contract_type,
        monthly_fee_sek: row.monthly_fee_sek,
        invoice_fee_sek: row.invoice_fee_sek ?? null,
        starts_at: row.starts_at,
        ends_at: row.ends_at,
        auto_renew_enabled: row.auto_renew_enabled,
        auto_renew_term_months: row.auto_renew_term_months,
        termination_notice_date: row.termination_notice_date,
        termination_reason: row.termination_reason,
      });
    }
  }

  return result;
}

export async function getLatestContractBucketCounts(
  options: {
    query?: string | null;
    customerStatus?: string | null;
  } = {},
): Promise<LatestContractBucketCounts> {
  const { data, error } = await supabaseService.rpc(
    "admin_customer_latest_contract_counts",
    {
      search_text: options.query?.trim() || null,
      customer_status: options.customerStatus?.trim() || null,
    },
  );

  if (error) throw error;

  const rows = (data ?? []) as Array<{
    bucket: string;
    total: number | string;
  }>;

  const counts: LatestContractBucketCounts = {
    all: 0,
    none: 0,
    pending_signature: 0,
    signed: 0,
    active: 0,
    closed: 0,
  };

  for (const row of rows) {
    const total = Number(row.total ?? 0);

    if (row.bucket === "none") counts.none += total;
    if (row.bucket === "pending_signature") counts.pending_signature += total;
    if (row.bucket === "signed") counts.signed += total;
    if (row.bucket === "active") counts.active += total;
    if (row.bucket === "closed") counts.closed += total;

    counts.all += total;
  }

  return counts;
}

export async function listCustomerIdsByLatestContractBucket(options: {
  query?: string | null;
  customerStatus?: string | null;
  bucket: LatestContractBucketFilter;
  page: number;
  pageSize: number;
  companyId?: string | null;
}): Promise<{
  customerIds: string[];
  total: number;
}> {
  const { data, error } = await supabaseService.rpc(
    "admin_customer_ids_by_latest_contract",
    {
      search_text: options.query?.trim() || null,
      customer_status: options.customerStatus?.trim() || null,
      contract_bucket: options.bucket,
      page_num: options.page,
      page_size: options.pageSize,
      company_id: options.companyId ?? null,
    },
  );

  if (error) throw error;

  const rows = (data ?? []) as Array<{
    customer_id: string;
    total_count: number | string;
  }>;

  return {
    customerIds: rows.map((row) => row.customer_id),
    total: rows.length > 0 ? Number(rows[0].total_count ?? 0) : 0,
  };
}

export async function getCustomerContractById(
  id: string,
  options: { companyId?: string | null } = {},
): Promise<CustomerContractRow | null> {
  let query = supabaseService
    .from("customer_contracts")
    .select("*")
    .eq("id", id);

  // Fail-closed tenant scoping: callers that know the tenant must pass it so a
  // contract id from another company can never be read through this helper.
  if (options.companyId) query = query.eq("company_id", options.companyId);

  const { data, error } = await query.maybeSingle();

  if (error) throw error;
  return (data as CustomerContractRow | null) ?? null;
}

export async function listCustomerContractEventsByCustomerId(
  customerId: string,
  options: { companyId?: string | null; limit?: number } = {},
): Promise<CustomerContractEventRow[]> {
  let query = supabaseService
    .from("customer_contract_events")
    .select("*")
    .eq("customer_id", customerId);

  if (options.companyId) {
    query = query.eq("company_id", options.companyId);
  }

  const { data, error } = await query
    .order("happened_at", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(options.limit ?? 100);

  if (error) throw error;
  return (data ?? []) as CustomerContractEventRow[];
}

/** F2: an unsigned contract with a fixed price or share gets no end date from its binding (migration 20261222882000). */
function runsOnAfterBinding(input: { contractType: string; priceSnapshot?: Record<string, unknown> | null; status?: string | null; signedAt?: string | null }): boolean {
  return contractHasFixedShare(input.contractType, input.priceSnapshot) && !input.signedAt &&
    !["signed", "active", "terminated", "cancelled", "expired"].includes(input.status ?? "");
}

export async function createCustomerContract(input: {
  customerId: string;
  siteId?: string | null;
  meteringPointId?: string | null;
  contractOfferId?: string | null;
  sourceType: "catalog" | "manual_override";
  status?: CustomerContractRow["status"];
  companyId?: string | null;
  contractName: string;
  contractType: ContractType;
  energyDirection?: ContractEnergyDirection | null;
  campaignName?: string | null;
  campaignCode?: string | null;
  campaignVersion?: string | null;
  priceVersion?: string | null;
  termsVersion?: string | null;
  discountValue?: number | null;
  discountUnit?: string | null;
  discountMonths?: number | null;
  /** Mixed/portfolio shares and portfolio for the manual binding. */
  mixShares?: ContractMixShares | null;
  /** Avtalsmallar step D: the business customer's representative (no BankID or ID check). */
  businessRepresentativeName?: string | null;
  businessRepresentativePersonalNumber?: string | null;
  startFeeSek?: number | null;
  adminFeeSek?: number | null;
  breakFeeSek?: number | null;
  vatRate?: number | null;
  priceSnapshot?: Record<string, unknown> | null;
  campaignSnapshot?: Record<string, unknown> | null;
  billingReadyStatus?: string | null;
  billingBlockerReasons?: Array<Record<string, unknown>> | null;
  currentSupplierId?: string | null;
  currentSupplierName?: string | null;
  currentSupplierOrgNumber?: string | null;
  currentSupplierContractStatus?: string | null;
  currentSupplierContractEndDate?: string | null;
  currentSupplierNoticePeriod?: string | null;
  currentSupplierTerminationFee?: number | null;
  currentSupplierResponseStatus?: string | null;
  withdrawalRequestedAt?: string | null;
  rejectedReason?: string | null;
  fixedPriceOrePerKwh?: number | null;
  spotMarkupOrePerKwh?: number | null;
  variableFeeOrePerKwh?: number | null;
  monthlyFeeSek?: number | null;
  invoiceFeeSek?: number | null;
  greenFeeMode: GreenFeeMode;
  greenFeeValue?: number | null;
  bindingMonths?: number | null;
  noticeMonths?: number | null;
  /** AVT-015: notice period in days; wins over noticeMonths. */
  noticeDays?: number | null;
  optionalFeeLines?: Array<Record<string, unknown>> | null;
  startsAt?: string | null;
  expectedStartAt?: string | null;
  confirmedStartAt?: string | null;
  actualStartAt?: string | null;
  startDateSource?: string | null;
  invoiceRecipient?: string | null;
  invoiceEmail?: string | null;
  invoiceReference?: string | null;
  billingStreet?: string | null;
  billingPostalCode?: string | null;
  billingCity?: string | null;
  billingCountry?: string | null;
  billingAddressSameAsSite?: boolean | null;
  billingLevel?: string | null;
  consolidatedInvoice?: boolean | null;
  endsAt?: string | null;
  signedAt?: string | null;
  terminationNoticeDate?: string | null;
  terminationReason?: CustomerContractTerminationReason | null;
  autoRenewEnabled?: boolean | null;
  autoRenewTermMonths?: number | null;
  overrideReason?: string | null;
  actorUserId?: string | null;
}): Promise<CustomerContractRow> {
  const status = input.status ?? "draft";
  if (status !== "draft" && !input.companyId) {
    throw new Error("Bolag krävs för att versionslåsa kundavtalet.");
  }
  const notice = customerContractNoticeColumns(input);
  const autoRenewEnabled = effectiveAutomaticRenewal(input);
  // Preallocated so the one-off offer is reserved for exactly this contract
  // between the binding command and the INSERT below.
  const contractId = randomUUID();
  const manualBinding =
    !input.contractOfferId && status !== "draft" && input.companyId
      ? await prepareManualCanonicalBinding({
          intendedContractId: contractId,
          companyId: input.companyId,
          siteId: input.siteId,
          meteringPointId: input.meteringPointId,
          contractName: input.contractName,
          contractType: input.contractType,
          energyDirection: input.energyDirection,
          campaignName: input.campaignName,
          campaignCode: input.campaignCode,
          campaignVersion: input.campaignVersion,
          termsVersion: input.termsVersion,
          fixedPriceOrePerKwh: input.fixedPriceOrePerKwh,
          spotMarkupOrePerKwh: input.spotMarkupOrePerKwh,
          variableFeeOrePerKwh: input.variableFeeOrePerKwh,
          monthlyFeeSek: input.monthlyFeeSek,
          invoiceFeeSek: input.invoiceFeeSek,
          startFeeSek: input.startFeeSek,
          adminFeeSek: input.adminFeeSek,
          breakFeeSek: input.breakFeeSek,
          vatRate: input.vatRate,
          discountValue: input.discountValue,
          discountUnit: input.discountUnit,
          discountMonths: input.discountMonths,
          greenFeeMode: input.greenFeeMode,
          greenFeeValue: input.greenFeeValue,
          bindingMonths: input.bindingMonths,
          noticeMonths: input.noticeMonths,
          noticeDays: input.noticeDays,
          mixShares: input.mixShares,
          optionalFeeLines: input.optionalFeeLines,
          startsAt: input.startsAt,
          endsAt: input.endsAt,
          autoRenewEnabled,
          priceSnapshot: input.priceSnapshot,
          actorUserId: input.actorUserId,
        })
      : null;

  const { data, error } = await supabaseService
    .from("customer_contracts")
    .insert({
      id: contractId,
      company_id: input.companyId ?? null,
      customer_id: input.customerId,
      site_id: input.siteId ?? null,
      customer_site_id: input.siteId ?? null,
      metering_point_id: input.meteringPointId ?? null,
      contract_offer_id: manualBinding?.contract_offer_id ?? input.contractOfferId ?? null,
      contract_product_id: manualBinding?.contract_product_id ?? null,
      contract_product_version_id:
        manualBinding?.contract_product_version_id ?? null,
      contract_publication_version_id:
        manualBinding?.contract_publication_version_id ?? null,
      price_plan_id: manualBinding?.price_plan_id ?? null,
      price_plan_version_id: manualBinding?.price_plan_version_id ?? null,
      price_book_id: manualBinding?.price_book_id ?? null,
      legal_bundle_version_id:
        manualBinding?.legal_bundle_version_id ?? null,
      offer_reference: manualBinding?.offer_reference ?? null,
      commercial_snapshot: manualBinding?.commercial_snapshot ?? {},
      legal_snapshot: manualBinding?.legal_snapshot ?? {},
      source_type: input.sourceType,
      status,
      contract_name: input.contractName,
      contract_type: input.contractType,
      energy_direction: manualBinding?.energy_direction ?? input.energyDirection ?? undefined,
      campaign_name: input.campaignName ?? null,
      campaign_code: input.campaignCode ?? null,
      campaign_version: input.campaignVersion ?? null,
      price_version: input.priceVersion ?? null,
      terms_version: input.termsVersion ?? null,
      contract_version:
        input.termsVersion ??
        input.priceVersion ??
        input.campaignVersion ??
        "v1",
      signed_version: input.signedAt
        ? (input.termsVersion ??
          input.priceVersion ??
          input.campaignVersion ??
          "v1")
        : null,
      terms_signed_version: input.signedAt
        ? (input.termsVersion ?? "v1")
        : null,
      version_snapshot: {
        campaignVersion: input.campaignVersion ?? null,
        priceVersion: input.priceVersion ?? null,
        termsVersion: input.termsVersion ?? null,
        signedAt: input.signedAt ?? null,
      },
      start_status: input.actualStartAt
        ? "active_from_date"
        : input.confirmedStartAt
          ? "confirmed_start_date"
          : input.expectedStartAt
            ? "preliminary_start_date"
            : input.startsAt
              ? "requested_start_date"
              : "start_date_missing",
      discount_value: input.discountValue ?? null,
      discount_unit: input.discountUnit ?? null,
      start_fee_sek: input.startFeeSek ?? null,
      admin_fee_sek: input.adminFeeSek ?? null,
      break_fee_sek: input.breakFeeSek ?? null,
      vat_rate: input.vatRate ?? null,
      price_snapshot: input.priceSnapshot ?? null,
      campaign_snapshot: input.campaignSnapshot ?? null,
      billing_ready_status: input.billingReadyStatus ?? null,
      billing_blocker_reasons: input.billingBlockerReasons ?? [],
      withdrawal_requested_at: input.withdrawalRequestedAt ?? null,
      rejected_reason: input.rejectedReason ?? null,
      fixed_price_ore_per_kwh: input.fixedPriceOrePerKwh ?? null,
      spot_markup_ore_per_kwh: input.spotMarkupOrePerKwh ?? null,
      variable_fee_ore_per_kwh: input.variableFeeOrePerKwh ?? null,
      monthly_fee_sek: input.monthlyFeeSek ?? null,
      invoice_fee_sek: manualBinding
        ? ELECTRICITY_INVOICE_FEE_SEK
        : customerContractInvoiceFee(input.invoiceFeeSek),
      green_fee_mode: input.greenFeeMode,
      green_fee_value: input.greenFeeValue ?? null,
      binding_months: input.bindingMonths ?? null,
      ...notice,
      ...customerContractDocumentColumns(input),
      optional_fee_lines: input.optionalFeeLines ?? [],
      starts_at: input.startsAt ?? null,
      expected_start_at: input.expectedStartAt ?? null,
      confirmed_start_at: input.confirmedStartAt ?? null,
      actual_start_at: input.actualStartAt ?? null,
      start_date_source: input.startDateSource ?? null,
      invoice_recipient: input.invoiceRecipient ?? null,
      invoice_email: input.invoiceEmail ?? null,
      invoice_reference: input.invoiceReference ?? null,
      billing_street: input.billingStreet ?? null,
      billing_postal_code: input.billingPostalCode ?? null,
      billing_city: input.billingCity ?? null,
      billing_country: input.billingCountry ?? undefined,
      billing_address_same_as_site: input.billingAddressSameAsSite ?? false,
      billing_level: input.billingLevel ?? "customer",
      consolidated_invoice: input.consolidatedInvoice ?? false,
      // AVT-016: the binding end is the last day only for a fixed term.
      // QB22: a new contract binds from its supply start (the database trigger stamps
      // binding_start_basis = 'supply_start' on every insert).
      ends_at: storedContractEndsAt({
        startsAt: contractBindingStartOn({
          binding_start_basis: BINDING_START_BASIS_SUPPLY_START,
          starts_at: input.startsAt ?? null,
          expected_start_at: input.expectedStartAt ?? null,
          confirmed_start_at: input.confirmedStartAt ?? null,
          actual_start_at: input.actualStartAt ?? null,
        }, "commercial"),
        endsAt: input.endsAt ?? null,
        bindingMonths: input.bindingMonths ?? null,
        noticeDays: notice.notice_days ?? null,
        noticeMonths: notice.notice_months,
        terminationNoticeDate: input.terminationNoticeDate ?? null,
        autoRenewEnabled,
        runsOnAfterBinding: runsOnAfterBinding(input),
      }),
      signed_at: input.signedAt ?? null,
      termination_notice_date: input.terminationNoticeDate ?? null,
      termination_reason: input.terminationReason ?? null,
      auto_renew_enabled: autoRenewEnabled,
      auto_renew_term_months:
        input.autoRenewTermMonths ?? input.bindingMonths ?? null,
      override_reason: input.overrideReason ?? null,
      created_by: input.actorUserId ?? null,
      updated_by: input.actorUserId ?? null,
    })
    .select("*")
    .single();

  if (error) throw error;
  return data as CustomerContractRow;
}

export async function updateCustomerContract(input: {
  id: string;
  customerId: string;
  siteId?: string | null;
  meteringPointId?: string | null;
  status: CustomerContractRow["status"];
  companyId?: string | null;
  contractName: string;
  contractType: ContractType;
  energyDirection?: ContractEnergyDirection | null;
  campaignName?: string | null;
  campaignCode?: string | null;
  campaignVersion?: string | null;
  priceVersion?: string | null;
  termsVersion?: string | null;
  discountValue?: number | null;
  discountUnit?: string | null;
  discountMonths?: number | null;
  /** Mixed/portfolio shares and portfolio for the manual binding. */
  mixShares?: ContractMixShares | null;
  /** Avtalsmallar step D: the business customer's representative (no BankID or ID check). */
  businessRepresentativeName?: string | null;
  businessRepresentativePersonalNumber?: string | null;
  startFeeSek?: number | null;
  adminFeeSek?: number | null;
  breakFeeSek?: number | null;
  vatRate?: number | null;
  priceSnapshot?: Record<string, unknown> | null;
  campaignSnapshot?: Record<string, unknown> | null;
  billingReadyStatus?: string | null;
  billingBlockerReasons?: Array<Record<string, unknown>> | null;
  withdrawalRequestedAt?: string | null;
  rejectedReason?: string | null;
  fixedPriceOrePerKwh?: number | null;
  spotMarkupOrePerKwh?: number | null;
  variableFeeOrePerKwh?: number | null;
  monthlyFeeSek?: number | null;
  invoiceFeeSek?: number | null;
  greenFeeMode?: GreenFeeMode | null;
  greenFeeValue?: number | null;
  bindingMonths?: number | null;
  noticeMonths?: number | null;
  /** AVT-015: notice period in days; wins over noticeMonths. */
  noticeDays?: number | null;
  /** The form submitted an empty notice-days field: clear a stored notice_days. */
  clearNoticeDays?: boolean;
  startsAt?: string | null;
  expectedStartAt?: string | null;
  confirmedStartAt?: string | null;
  actualStartAt?: string | null;
  startDateSource?: string | null;
  endsAt?: string | null;
  signedAt?: string | null;
  terminationNoticeDate?: string | null;
  terminationReason?: CustomerContractTerminationReason | null;
  autoRenewEnabled?: boolean | null;
  autoRenewTermMonths?: number | null;
  overrideReason?: string | null;
  actorUserId?: string | null;
}): Promise<CustomerContractRow> {
  const notice = customerContractNoticeColumns(input);
  const autoRenewEnabled = effectiveAutomaticRenewal(input);
  const { data: existing, error: existingError } = await supabaseService
    .from("customer_contracts")
    .select(
      "contract_offer_id,contract_publication_version_id,source_type,invoice_fee_sek,ends_at,binding_start_basis,actual_start_date,confirmed_start_date,grid_owner_confirmed_start_at,ediel_confirmed_start_at,requested_start_date",
    )
    .eq("id", input.id)
    .eq("customer_id", input.customerId)
    .eq("company_id", input.companyId ?? null)
    .maybeSingle();
  if (existingError) throw existingError;
  if (!existing) throw new Error("Kundavtalet hittades inte.");

  const manualBinding =
    input.status !== "draft" &&
    !existing.contract_offer_id &&
    !existing.contract_publication_version_id &&
    input.companyId
      ? await prepareManualCanonicalBinding({
          intendedContractId: input.id,
          companyId: input.companyId,
          siteId: input.siteId,
          meteringPointId: input.meteringPointId,
          contractName: input.contractName,
          contractType: input.contractType,
          energyDirection: input.energyDirection,
          campaignName: input.campaignName,
          campaignCode: input.campaignCode,
          campaignVersion: input.campaignVersion,
          termsVersion: input.termsVersion,
          fixedPriceOrePerKwh: input.fixedPriceOrePerKwh,
          spotMarkupOrePerKwh: input.spotMarkupOrePerKwh,
          variableFeeOrePerKwh: input.variableFeeOrePerKwh,
          monthlyFeeSek: input.monthlyFeeSek,
          invoiceFeeSek: input.invoiceFeeSek,
          startFeeSek: input.startFeeSek,
          adminFeeSek: input.adminFeeSek,
          breakFeeSek: input.breakFeeSek,
          vatRate: input.vatRate,
          discountValue: input.discountValue,
          discountUnit: input.discountUnit,
          discountMonths: input.discountMonths,
          greenFeeMode: input.greenFeeMode,
          greenFeeValue: input.greenFeeValue,
          bindingMonths: input.bindingMonths,
          noticeMonths: input.noticeMonths,
          noticeDays: input.noticeDays,
          mixShares: input.mixShares,
          startsAt: input.startsAt,
          endsAt: input.endsAt,
          autoRenewEnabled,
          priceSnapshot: input.priceSnapshot,
          actorUserId: input.actorUserId,
        })
      : null;

  if (input.status !== "draft" && !input.companyId) {
    throw new Error("Bolag krävs för att versionslåsa kundavtalet.");
  }

  const { data, error } = await supabaseService
    .from("customer_contracts")
    .update({
      ...(manualBinding
        ? {
            contract_offer_id: manualBinding.contract_offer_id,
            contract_product_id: manualBinding.contract_product_id,
            contract_product_version_id:
              manualBinding.contract_product_version_id,
            contract_publication_version_id:
              manualBinding.contract_publication_version_id,
            price_plan_id: manualBinding.price_plan_id,
            price_plan_version_id: manualBinding.price_plan_version_id,
            price_book_id: manualBinding.price_book_id,
            legal_bundle_version_id: manualBinding.legal_bundle_version_id,
            offer_reference: manualBinding.offer_reference,
            commercial_snapshot: manualBinding.commercial_snapshot,
            legal_snapshot: manualBinding.legal_snapshot,
          }
        : {}),
      site_id: input.siteId ?? null,
      customer_site_id: input.siteId ?? null,
      metering_point_id: input.meteringPointId ?? null,
      status: input.status,
      contract_name: input.contractName,
      contract_type: input.contractType,
      energy_direction: manualBinding?.energy_direction ?? input.energyDirection ?? undefined,
      campaign_name: input.campaignName ?? null,
      campaign_code: input.campaignCode ?? null,
      campaign_version: input.campaignVersion ?? null,
      price_version: input.priceVersion ?? null,
      terms_version: input.termsVersion ?? null,
      contract_version:
        input.termsVersion ??
        input.priceVersion ??
        input.campaignVersion ??
        "v1",
      signed_version: input.signedAt
        ? (input.termsVersion ??
          input.priceVersion ??
          input.campaignVersion ??
          "v1")
        : null,
      terms_signed_version: input.signedAt
        ? (input.termsVersion ?? "v1")
        : null,
      version_snapshot: {
        campaignVersion: input.campaignVersion ?? null,
        priceVersion: input.priceVersion ?? null,
        termsVersion: input.termsVersion ?? null,
        signedAt: input.signedAt ?? null,
      },
      start_status: input.actualStartAt
        ? "active_from_date"
        : input.confirmedStartAt
          ? "confirmed_start_date"
          : input.expectedStartAt
            ? "preliminary_start_date"
            : input.startsAt
              ? "requested_start_date"
              : "start_date_missing",
      discount_value: input.discountValue ?? null,
      discount_unit: input.discountUnit ?? null,
      start_fee_sek: input.startFeeSek ?? null,
      admin_fee_sek: input.adminFeeSek ?? null,
      break_fee_sek: input.breakFeeSek ?? null,
      vat_rate: input.vatRate ?? null,
      price_snapshot: input.priceSnapshot ?? null,
      campaign_snapshot: input.campaignSnapshot ?? null,
      billing_ready_status: input.billingReadyStatus ?? null,
      billing_blocker_reasons: input.billingBlockerReasons ?? [],
      withdrawal_requested_at: input.withdrawalRequestedAt ?? null,
      rejected_reason: input.rejectedReason ?? null,
      fixed_price_ore_per_kwh: input.fixedPriceOrePerKwh ?? null,
      spot_markup_ore_per_kwh: input.spotMarkupOrePerKwh ?? null,
      variable_fee_ore_per_kwh: input.variableFeeOrePerKwh ?? null,
      monthly_fee_sek: input.monthlyFeeSek ?? null,
      invoice_fee_sek: manualBinding
        ? ELECTRICITY_INVOICE_FEE_SEK
        : updatedInvoiceFee(input.invoiceFeeSek, existing.invoice_fee_sek),
      green_fee_mode: input.greenFeeMode ?? "none",
      green_fee_value: input.greenFeeValue ?? null,
      binding_months: input.bindingMonths ?? null,
      ...notice,
      ...(input.clearNoticeDays && notice.notice_days === undefined ? { notice_days: null } : {}),
      ...customerContractDocumentColumns(input),
      starts_at: input.startsAt ?? null,
      expected_start_at: input.expectedStartAt ?? null,
      confirmed_start_at: input.confirmedStartAt ?? null,
      actual_start_at: input.actualStartAt ?? null,
      start_date_source: input.startDateSource ?? null,
      // AVT-016: the binding end is the last day only for a fixed term.
      // QB22: a supply-start contract binds from its supply start; an existing one keeps starts_at.
      ends_at: storedContractEndsAt({
        startsAt: contractBindingStartOn({
          ...existing,
          starts_at: input.startsAt ?? null,
          expected_start_at: input.expectedStartAt ?? null,
          confirmed_start_at: input.confirmedStartAt ?? null,
          actual_start_at: input.actualStartAt ?? null,
        }, "commercial"),
        endsAt: input.endsAt ?? null,
        bindingMonths: input.bindingMonths ?? null,
        noticeDays: notice.notice_days ?? null,
        noticeMonths: notice.notice_months,
        terminationNoticeDate: input.terminationNoticeDate ?? null,
        autoRenewEnabled,
        // An unsigned contract that already has an end date keeps following its binding.
        runsOnAfterBinding: !existing.ends_at && contractHasFixedShare(input.contractType, input.priceSnapshot),
      }),
      signed_at: input.signedAt ?? null,
      termination_notice_date: input.terminationNoticeDate ?? null,
      termination_reason: input.terminationReason ?? null,
      auto_renew_enabled: autoRenewEnabled,
      auto_renew_term_months:
        input.autoRenewTermMonths ?? input.bindingMonths ?? null,
      override_reason: input.overrideReason ?? null,
      updated_by: input.actorUserId ?? null,
    })
    .eq("id", input.id)
    .eq("customer_id", input.customerId)
    .eq("company_id", input.companyId ?? null)
    .select("*")
    .single();

  if (error) throw error;
  return data as CustomerContractRow;
}

/**
 * Lifecycle transitions the customer card may perform on a sealed (signed or
 * locked) contract. Subset of gridex_enforce_customer_contract_state_v1
 * (20260727167000:47-48). Terminal targets are recorded only through the
 * terminated/cancelled event RPC, which also sets ended_at and
 * status_reason_code (20260727165000:200-243); this writer only performs
 * signed -> active and reason-only updates.
 */
export const SEALED_CONTRACT_LIFECYCLE_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  signed: ["active", "cancelled"],
  active: ["terminated", "cancelled"],
};

export const SEALED_CONTRACT_TRANSITION_REFUSED_MESSAGE =
  "Statusbytet är inte tillåtet för ett signerat avtal – använd avtalsåtgärder.";

/**
 * Writes only lifecycle columns that the signed-contract immutability trigger
 * leaves open (status, termination_reason, updated_by/updated_at). Never
 * writes price, dates, snapshots or signature columns.
 */
export async function updateSealedCustomerContractLifecycle(input: {
  id: string;
  customerId: string;
  companyId: string | null;
  currentStatus: CustomerContractRow["status"];
  status?: CustomerContractRow["status"];
  terminationReason?: CustomerContractTerminationReason | null;
  actorUserId: string | null;
}): Promise<CustomerContractRow> {
  if (!input.companyId) {
    throw new Error("Bolag krävs för kundavtalet.");
  }
  const statusChanged =
    input.status !== undefined && input.status !== input.currentStatus;
  if (
    statusChanged &&
    !(input.currentStatus === "signed" && input.status === "active")
  ) {
    throw new Error(SEALED_CONTRACT_TRANSITION_REFUSED_MESSAGE);
  }
  const patch: Record<string, unknown> = {
    updated_by: input.actorUserId ?? null,
    updated_at: new Date().toISOString(),
  };
  if (statusChanged) patch.status = input.status;
  if (input.terminationReason !== undefined) {
    patch.termination_reason = input.terminationReason;
  }
  // tenantDb adds the company_id filter itself (service-role ratchet).
  const { data, error } = await (tenantDb(input.companyId)
    .from("customer_contracts")
    .update(patch) as ReturnType<ReturnType<typeof supabaseService.from>["update"]>)
    .eq("id", input.id)
    .eq("customer_id", input.customerId)
    .eq("status", input.currentStatus)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    throw new Error(
      "Kundavtalet hittades inte för valt bolag eller har ändrats. Ladda om sidan.",
    );
  }
  return data as CustomerContractRow;
}

export async function addCustomerContractEvent(input: {
  companyId?: string | null;
  customerContractId: string;
  customerId: string;
  eventType: CustomerContractEventType;
  happenedAt?: string | null;
  note?: string | null;
  metadata?: Record<string, unknown> | null;
  actorUserId?: string | null;
}): Promise<CustomerContractEventRow> {
  if (!input.companyId) {
    throw new Error("Bolag krävs för att registrera en avtalslivscykelhändelse.");
  }
  const eventPayload = {
    company_id: input.companyId,
    customer_contract_id: input.customerContractId,
    customer_id: input.customerId,
    event_type: input.eventType,
    happened_at: input.happenedAt ?? new Date().toISOString(),
    note: input.note ?? null,
    metadata: input.metadata ?? null,
    actor_user_id: input.actorUserId ?? null,
  };

  let derivedEndsAt: string | null = null;
  if (input.eventType === "termination_notice_received") {
    const { data: current, error: currentError } = await supabaseService
      .from("customer_contracts")
      .select(
        "actual_start_date, actual_start_at, ends_at, binding_months, notice_months, notice_days, status, auto_renew_enabled, auto_renew_term_months, termination_reason, binding_start_basis, confirmed_start_date, confirmed_start_at, grid_owner_confirmed_start_at, ediel_confirmed_start_at, starts_at, expected_start_at, requested_start_date",
      )
      .eq("id", input.customerContractId)
      .eq("company_id", input.companyId)
      .eq("customer_id", input.customerId)
      .maybeSingle();
    if (currentError) throw currentError;
    if (!current) throw new Error("Kundavtalet hittades inte för valt bolag.");
    // AVT-015/AVT-037: the notice-period end in days or months, from contractTerm.
    // QB22: a supply-start contract's binding runs from its supply start (confirmed, else
    // planned); an existing contract keeps the delivered start it used before.
    derivedEndsAt = plannedEndAfterNotice({
      startsOn: contractBindingStartOn(current, "delivered"),
      endsAt: current.ends_at ?? null,
      bindingMonths: current.binding_months ?? null,
      noticeDays: current.notice_days ?? null,
      noticeMonths: current.notice_months ?? null,
      noticeOn: contractCalendarDate(eventPayload.happened_at),
    });
  }

  const idempotencyKey = createHash("sha256")
    .update(
      JSON.stringify({
        companyId: input.companyId,
        contractId: input.customerContractId,
        customerId: input.customerId,
        eventType: input.eventType,
        happenedAt: eventPayload.happened_at,
        note: input.note ?? null,
        metadata: input.metadata ?? {},
      }),
    )
    .digest("hex");
  const { data, error } = await supabaseService.rpc(
    "gridex_record_customer_contract_event_v1",
    {
      p_company_id: input.companyId,
      p_customer_contract_id: input.customerContractId,
      p_customer_id: input.customerId,
      p_event_type: input.eventType,
      p_happened_at: eventPayload.happened_at,
      p_note: input.note ?? null,
      p_metadata: input.metadata ?? {},
      p_actor_user_id: input.actorUserId ?? null,
      p_derived_ends_at: derivedEndsAt,
      p_idempotency_key: idempotencyKey,
    },
  );
  if (error) throw error;
  const result =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as { event?: CustomerContractEventRow })
      : null;
  if (!result?.event?.id) {
    throw new Error("Kanoniskt avtalsevent saknas i RPC-svaret.");
  }
  // G2-UPPSAGNING-2027: en registrerad uppsägning ska anmälas till nätföretaget
  // samma dag. Fristen kommer ur regelregistret; uppgiften är idempotent per avtal.
  if (isGridTerminationNoticeEvent(input.eventType)) {
    await ensureGridTerminationNoticeTask({
      companyId: input.companyId,
      contractId: input.customerContractId,
      sourceEvent: input.eventType,
      registeredAt: result.event.created_at || new Date().toISOString(),
    });
  }
  return result.event;
}
