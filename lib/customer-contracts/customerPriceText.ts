import {
  frozenPriceLines as frozenPriceLinesWithInvoiceFee,
  pricingFacts as pricingFactsWithInvoiceFee,
  type FrozenPriceTextOptions as FrozenPriceDisplayOptions,
} from "./frozenPriceDisplay";
import { snapshotWithoutInvoiceFee } from "@/lib/pricing/electricityInvoiceFee";
import { normalizePriceComponent } from "@/lib/pricing/snapshotComponents";
import { normalizePricingUnitForComponent } from "@/lib/pricing/unitConversion";

// Owner decision 2026-12-19: the electricity invoice fee is removed (9 kap.
// 27 § ellagen). Customer-facing price text (signing page, agreement PDF,
// confirmation e-mail) never mentions it: not the hidden 0 kr marker the
// database keeps for publication, and not an older stored amount.
//
// VAT (N36, prisinformationslagen 2004:347): stored amounts are net. With
// `customerKind` every amount states its VAT: including VAT for a private
// customer (and when the kind is unknown), excluding VAT for a business.
// Without `customerKind` the text is the stored net amount, as before.

/** private: prices including VAT. business: excluding VAT, labelled. null: unknown, shown including VAT. */
export type PriceCustomerKind = "private" | "business" | null;

export type FrozenPriceTextOptions = FrozenPriceDisplayOptions & {
  customerKind?: PriceCustomerKind;
  /** The contract's price area: a price list with several areas shows only this one. */
  priceArea?: string | null;
};

type Row = Record<string, unknown>;

const COMPONENT_KEYS = ["price_components_snapshot", "price_components", "components"] as const;
const BASE_KEYS = ["base_price_components_snapshot", "base_price_components"] as const;
const AMOUNT_COLUMNS = [
  "monthly_fee_sek", "monthlyFeeSek", "spot_markup_ore_per_kwh", "spotMarkupOrePerKwh",
  "fixed_price_ore_per_kwh", "fixedPriceOrePerKwh", "variable_fee_ore_per_kwh", "variableFeeOrePerKwh",
] as const;

/** Swedish VAT on electricity, the rate billing uses when a contract states none. */
export const DEFAULT_VAT_PERCENT = 25;

function object(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {};
}

function number(value: unknown): number | null {
  if (typeof value === "string" && !value.trim()) return null;
  const parsed = typeof value === "string" ? Number(value.trim().replace(",", ".")) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : null;
}

/** The VAT rate frozen in the snapshot, in percent. A stored vat_rate below 1 is a fraction (0.25). */
export function snapshotVatPercent(snapshot: Row): number {
  const percent = number(snapshot.vat_rate_percent);
  if (percent !== null && percent >= 0) return percent;
  const rate = number(snapshot.vat_rate);
  if (rate === null || rate < 0 || rate === 1) return DEFAULT_VAT_PERCENT;
  return rate < 1 ? rate * 100 : rate;
}

/** customers.customer_type as the price text needs it. */
export function priceCustomerKind(customerType: unknown): PriceCustomerKind {
  if (customerType === "private") return "private";
  return customerType === "business" || customerType === "association" ? "business" : null;
}

function withVat(value: unknown, factor: number): unknown {
  const amount = number(value);
  return amount === null ? value : Math.round(amount * factor * 1e6) / 1e6;
}

/** Compensation for produced electricity: paid to the customer, never shown with VAT added. */
function isProduction(snapshot: Row, row?: Row): boolean {
  if (snapshot.energy_direction === "production") return true;
  return [row?.component_code, row?.componentCode, row?.component_type, row?.componentType]
    .some((value) => typeof value === "string" && /production/i.test(value));
}

function withAreaBases(snapshot: Row, priceArea: string | null | undefined): Row {
  if (!priceArea) return snapshot;
  const copy = { ...snapshot };
  for (const key of BASE_KEYS) {
    const list = copy[key];
    if (!Array.isArray(list) || !list.some((row) => object(row).price_area === priceArea)) continue;
    copy[key] = list.filter((row) => {
      const area = object(row).price_area;
      return area === null || area === undefined || area === "" || area === priceArea;
    });
  }
  return copy;
}

/** The snapshot whose amounts are what `customerKind` is shown. */
export function customerPriceSnapshot(snapshot: Row, options: FrozenPriceTextOptions = {}): Row {
  const base = withAreaBases(snapshotWithoutInvoiceFee(snapshot), options.priceArea);
  if (options.customerKind === undefined || options.customerKind === "business") return base;
  const factor = 1 + snapshotVatPercent(base) / 100;
  if (isProduction(base)) return base;
  const copy: Row = { ...base };
  for (const key of AMOUNT_COLUMNS) if (key in copy) copy[key] = withVat(copy[key], factor);
  for (const key of BASE_KEYS) {
    if (!Array.isArray(copy[key])) continue;
    copy[key] = (copy[key] as unknown[]).map((raw) => {
      const row = object(raw);
      return { ...row, fixed_price_sek_per_kwh: withVat(row.fixed_price_sek_per_kwh, factor) };
    });
  }
  for (const key of COMPONENT_KEYS) {
    if (!Array.isArray(copy[key])) continue;
    copy[key] = (copy[key] as unknown[]).map((raw) => {
      const row = object(raw);
      const component = normalizePriceComponent(row);
      if (!component || component.vatApplicable === false || isProduction(base, row)) return row;
      if (normalizePricingUnitForComponent(component) === "percentage") return row;
      return {
        ...row,
        ...("amount" in row ? { amount: withVat(row.amount, factor) } : {}),
        ...("value_amount" in row ? { value_amount: withVat(row.value_amount, factor) } : {}),
      };
    });
  }
  return copy;
}

const PRICE_UNIT = "(?:kr|öre)(?:/[A-Za-zåäö/]+| engångsavgift)";
const NET_LABEL = new RegExp(`(\\d ${PRICE_UNIT}) exkl\\. moms`);
const PERCENT_LABEL = /(\d %(?: av .+?)?) exkl\. moms(?= i \d+ mån| från | räknat | till och med |$)/;

function vatLabelled(line: string, kind: PriceCustomerKind, production: boolean): string {
  const label = kind === "business" || production ? "exkl. moms" : "inkl. moms";
  if (NET_LABEL.test(line)) return line.replace(NET_LABEL, `$1 ${label}`);
  // A percentage follows its base; it is not an amount with or without VAT.
  if (PERCENT_LABEL.test(line)) return line.replace(PERCENT_LABEL, "$1");
  if (/ momsfri\b/.test(line) || /(?:in|ex)kl\. moms/.test(line)) return line;
  // A snapshot from before price rows existed: the amount had no VAT label.
  return /^[\d\s ,.−-]+ (?:kr|öre)\//.test(line) ? `${line} ${label}` : line;
}

export function frozenPriceLines(snapshot: Row, options: FrozenPriceTextOptions = {}): string[] {
  const { customerKind, priceArea: _area, ...display } = options;
  void _area;
  const shown = customerPriceSnapshot(snapshot, options);
  const lines = frozenPriceLinesWithInvoiceFee(shown, display);
  if (customerKind === undefined) return lines;
  const key = COMPONENT_KEYS.find((candidate) => Array.isArray(shown[candidate]));
  const production = (key ? (shown[key] as unknown[]) : [])
    .flatMap((raw) => (isProduction(shown, object(raw)) ? [normalizePriceComponent(object(raw))?.name] : []));
  return lines.map((line) => vatLabelled(line, customerKind,
    isProduction(shown) || production.some((name) => name && line.startsWith(`${name}: `))));
}

export function frozenPriceSummary(snapshot: Row, options: FrozenPriceTextOptions = {}): string {
  return frozenPriceLines(snapshot, options).join(", ") || "Pris enligt den frysta prisversionen i avtalet.";
}

export function pricingFacts(snapshot: Row, options: FrozenPriceTextOptions = {}) {
  const { invoiceFeeSek: _removed, ...facts } = pricingFactsWithInvoiceFee(customerPriceSnapshot(snapshot, options));
  void _removed;
  return facts;
}

export type CustomerPriceRow = {
  line: string;
  kind: "recurring" | "one_time" | "discount" | "break_fee";
  code: string;
  /** The amount as shown (with or without VAT); a percentage is not converted. */
  amount: number;
  unit: string;
};

/** The price rows by what they mean to the customer, with the same text as frozenPriceLines. */
export function customerPriceRows(snapshot: Row, options: FrozenPriceTextOptions = {}): CustomerPriceRow[] {
  const clean = snapshotWithoutInvoiceFee(snapshot);
  const shown = customerPriceSnapshot(snapshot, options);
  const key = COMPONENT_KEYS.find((candidate) => Array.isArray(shown[candidate]));
  if (!key) return [];
  const originals = clean[key] as unknown[];
  return (shown[key] as unknown[]).flatMap((raw, index): CustomerPriceRow[] => {
    const component = normalizePriceComponent(object(raw));
    if (!component || component.amount === null) return [];
    const single = { ...clean, [key]: [originals[index]] };
    for (const base of BASE_KEYS) delete (single as Row)[base];
    delete (single as Row).site_count;
    const [line] = frozenPriceLines(single, options);
    if (!line) return [];
    const code = (component.componentCode ?? component.componentType).toLowerCase();
    const componentUnit = component.unit ?? "";
    const unit = componentUnit === "sek_site_month" ? "sek_site_month" : normalizePricingUnitForComponent(component);
    const calculation = component.calculationType.toLowerCase();
    const lifecycle = component.lifecycle ?? "";
    const kind = code === "break_fee" ? "break_fee"
      : component.componentType.toLowerCase().includes("discount") || code.includes("discount") || calculation.startsWith("discount") ? "discount"
        : ["sek_once", "sek_contract", "sek_event"].includes(componentUnit) || lifecycle === "once_per_contract" || calculation === "fixed_once" ? "one_time"
          : "recurring";
    return [{ line, kind, code, amount: component.amount, unit }];
  });
}
