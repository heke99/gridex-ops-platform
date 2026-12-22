import { priceNumber as numberValue } from "@/lib/pricing/priceNumber";
import type { PriceComponent } from "@/lib/pricing/types";

// Shared unchanged billing normalization for accepted snapshot components.
function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function legacyComponentShape(row: Record<string, unknown>): {
  componentType: string | null;
  calculationType: string | null;
  unit: string | null;
} {
  const code = (stringValue(row.code) ?? "").toLowerCase();
  const rawUnit = (stringValue(row.unit) ?? "").toLowerCase();
  if (code === "fixed_price")
    return { componentType: null, calculationType: null, unit: null };
  if (code === "monthly_fee")
    return {
      componentType: "fixed_monthly_fee",
      calculationType: "fixed_monthly",
      unit: "sek_month",
    };
  if (code === "invoice_fee")
    return {
      componentType: "invoice_fee",
      calculationType: "fixed_once",
      unit: "sek_invoice",
    };
  if (code === "spot_markup")
    return {
      componentType: "spot_markup",
      calculationType: "ore_per_kwh",
      unit: "ore_per_kwh",
    };
  if (code === "variable_fee")
    return {
      componentType: "variable_fee",
      calculationType: "ore_per_kwh",
      unit: "ore_per_kwh",
    };
  if (code === "green_fee") {
    if (rawUnit === "sek_month")
      return {
        componentType: "green_energy_fee",
        calculationType: "fixed_monthly",
        unit: "sek_month",
      };
    if (rawUnit === "ore_per_kwh" || rawUnit === "ore/kwh")
      return {
        componentType: "green_energy_fee",
        calculationType: "ore_per_kwh",
        unit: "ore_per_kwh",
      };
    return {
      componentType: "green_energy_fee",
      calculationType: "per_kwh",
      unit: rawUnit || "sek_per_kwh",
    };
  }
  return { componentType: null, calculationType: null, unit: null };
}

/**
 * "sek_contract" means once per contract and "sek_event" only when the event
 * happens. Manual contracts were frozen without saying so, which would charge
 * the start fee on every invoice and the break fee every month.
 */
function withContractUnitLifecycle(
  row: Record<string, unknown>,
  metadata: Record<string, unknown>,
): Record<string, unknown> {
  if (stringValue(row.lifecycle) ?? stringValue(metadata.lifecycle)) return metadata;
  if (row.unit === "sek_contract")
    return { ...metadata, lifecycle: "once_per_contract" };
  if (row.unit === "sek_event") {
    const code = stringValue(row.component_code) ?? stringValue(row.componentCode) ?? stringValue(row.component_type);
    return {
      ...metadata,
      lifecycle: "event_only",
      ...(code === "break_fee" && !stringValue(metadata.event) ? { event: "early_termination" } : {}),
    };
  }
  return metadata;
}

/**
 * Reads one frozen snapshot price component. Snapshot rows are stored as
 * snake_case database rows, but rows chosen from the commercial model are
 * frozen as PriceComponent objects (camelCase). Both shapes describe the same
 * component and must reach the invoice, so every field falls back from the
 * snake_case key to the camelCase key.
 */
export function normalizePriceComponent(
  row: Record<string, unknown>,
): PriceComponent | null {
  const legacy = legacyComponentShape(row);
  const metadata = withContractUnitLifecycle(
    row,
    isObject(row.metadata) ? row.metadata : {},
  );
  const text = (snake: string, camel: string): string | null =>
    stringValue(row[snake]) ?? stringValue(row[camel]);
  const flag = (snake: string, camel: string): boolean | undefined =>
    typeof row[snake] === "boolean"
      ? (row[snake] as boolean)
      : typeof row[camel] === "boolean"
        ? (row[camel] as boolean)
        : undefined;
  const name =
    stringValue(row.name) ??
    stringValue(row.component_label) ??
    stringValue(row.label);
  const amount = numberValue(row.amount) ?? numberValue(row.value_amount);
  const calculationType =
    text("calculation_type", "calculationType") ??
    stringValue(row.calculation_unit) ??
    legacy.calculationType;
  const componentType =
    text("component_type", "componentType") ?? legacy.componentType;
  if (!name || amount === null || !calculationType || !componentType)
    return null;
  const selectionPolicy =
    text("selection_policy", "selectionPolicy") ??
    stringValue(metadata.selection_policy);
  const calculationInclusion =
    text("calculation_inclusion", "calculationInclusion") ??
    stringValue(metadata.calculation_inclusion);
  const lifecycle =
    stringValue(row.lifecycle) ?? stringValue(metadata.lifecycle);
  const selectionSource =
    text("selection_source", "selectionSource") ??
    stringValue(metadata.selection_source);
  const periodizationRule = text("periodization_rule", "periodizationRule");
  const invoiceDeliveryMethod = text(
    "invoice_delivery_method",
    "invoiceDeliveryMethod",
  );
  const selected = flag("selected", "selected");
  return {
    componentReference:
      text("component_reference", "componentReference") ??
      stringValue(metadata.component_reference) ??
      stringValue(metadata.component_key),
    componentCode:
      text("component_code", "componentCode") ??
      stringValue(metadata.component_code),
    componentType,
    name,
    description: stringValue(row.description),
    calculationType,
    calculationBase:
      text("calculation_base", "calculationBase") ??
      stringValue(metadata.calculation_base),
    amount,
    unit: stringValue(row.unit) ?? legacy.unit ?? calculationType,
    vatApplicable: flag("vat_applicable", "vatApplicable") ?? true,
    invoiceLineVisible:
      flag("invoice_line_visible", "invoiceLineVisible") ?? true,
    periodizationMode: text("periodization_mode", "periodizationMode"),
    priority: numberValue(row.priority),
    validFrom: text("valid_from", "validFrom"),
    validTo: text("valid_to", "validTo"),
    selectionPolicy:
      selectionPolicy === "mandatory" ||
      selectionPolicy === "customer_optional" ||
      selectionPolicy === "admin_optional" ||
      selectionPolicy === "conditional"
        ? selectionPolicy
        : undefined,
    calculationInclusion:
      calculationInclusion === "included" ||
      calculationInclusion === "excluded" ||
      calculationInclusion === "conditional"
        ? calculationInclusion
        : undefined,
    selected:
      selected ??
      (typeof metadata.selected === "boolean" ? metadata.selected : undefined),
    selectionSource:
      selectionSource === "mandatory" ||
      selectionSource === "customer" ||
      selectionSource === "admin" ||
      selectionSource === "condition" ||
      selectionSource === "default"
        ? selectionSource
        : undefined,
    eligible:
      typeof row.eligible === "boolean"
        ? row.eligible
        : metadata.eligibility === "eligible"
          ? true
          : metadata.eligibility === "ineligible"
            ? false
            : undefined,
    lifecycle:
      lifecycle === "recurring" ||
      lifecycle === "per_invoice" ||
      lifecycle === "per_site" ||
      lifecycle === "once_per_contract" ||
      lifecycle === "once_per_site" ||
      lifecycle === "annual" ||
      lifecycle === "consumption_based" ||
      lifecycle === "event_only"
        ? lifecycle
        : undefined,
    periodizationRule:
      periodizationRule === "active_days" ||
      periodizationRule === "full_month" ||
      periodizationRule === "anniversary"
        ? periodizationRule
        : "none",
    invoiceDeliveryMethod:
      invoiceDeliveryMethod === "email" ||
      invoiceDeliveryMethod === "e_invoice" ||
      invoiceDeliveryMethod === "paper" ||
      invoiceDeliveryMethod === "direct_debit"
        ? invoiceDeliveryMethod
        : undefined,
    metadata,
  };
}

/**
 * Legacy rows that only carried the scalar fixed price are priced from the base
 * components, not as a price component. Every other unreadable row is a defect:
 * billing must stop instead of silently leaving the row off the invoice.
 */
export function isSkippableLegacySnapshotComponent(
  row: Record<string, unknown>,
): boolean {
  return (stringValue(row.code) ?? "").toLowerCase() === "fixed_price";
}

export function unreadableSnapshotComponentLabel(
  row: Record<string, unknown>,
): string {
  return (
    stringValue(row.name) ??
    stringValue(row.component_label) ??
    stringValue(row.label) ??
    stringValue(row.component_reference) ??
    stringValue(row.componentReference) ??
    stringValue(row.code) ??
    "namnlös rad"
  );
}

export class UnreadableSnapshotComponentError extends Error {
  readonly code = "price_component_unreadable";

  constructor(row: Record<string, unknown>) {
    super(
      `Avtalets prisrad "${unreadableSnapshotComponentLabel(row)}" kan inte läsas och fakturan stoppas.`,
    );
    this.name = "UnreadableSnapshotComponentError";
  }
}
