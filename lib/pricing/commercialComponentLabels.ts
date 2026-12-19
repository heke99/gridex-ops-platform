import {
  COMPONENT_LIFECYCLES,
  unitLifecycleConflict,
  type CommercialComponentLifecycle,
  type CommercialPriceComponent,
  type ComponentSelectionPolicy,
  type InvoiceDeliveryMethod,
} from "@/lib/pricing/commercialModel";

type Unit = CommercialPriceComponent["unit"];

export const UNIT_LABELS: Record<Unit, string> = {
  ore_per_kwh: "öre per kWh",
  sek_per_kwh: "kr per kWh",
  sek_month: "kr per månad",
  sek_site_month: "kr per anläggning och månad",
  sek_invoice: "kr per faktura",
  sek_year: "kr per år",
  sek_contract: "kr per avtal",
  sek_once: "kr en gång",
  sek_event: "kr per händelse",
  percent: "procent",
};

export const LIFECYCLE_LABELS: Record<CommercialComponentLifecycle, string> = {
  recurring: "Varje månad",
  per_invoice: "Varje faktura",
  per_site: "Varje anläggning",
  once_per_contract: "En gång per avtal",
  once_per_site: "En gång per anläggning",
  annual: "En gång per år",
  consumption_based: "Efter förbrukning",
  event_only: "Vid händelse",
};

export const SELECTION_POLICY_LABELS: Record<ComponentSelectionPolicy, string> = {
  mandatory: "Alltid med",
  customer_optional: "Kunden väljer",
  admin_optional: "Administratören väljer",
  conditional: "När villkoren stämmer",
};

export const DELIVERY_METHOD_LABELS: Record<InvoiceDeliveryMethod, string> = {
  email: "E-post",
  e_invoice: "E-faktura",
  paper: "Pappersfaktura",
  direct_debit: "Autogiro",
};

export const CUSTOMER_TYPE_LABELS = {
  private: "Privat",
  business: "Företag",
} as const;

export function calculationTypeForUnit(
  unit: CommercialPriceComponent["unit"],
): CommercialPriceComponent["calculation_type"] {
  if (unit === "ore_per_kwh" || unit === "sek_per_kwh") return "per_kwh";
  if (unit === "sek_month") return "per_month";
  if (unit === "sek_site_month") return "per_site_month";
  if (unit === "sek_invoice") return "per_invoice";
  if (unit === "sek_year") return "per_year";
  if (unit === "percent") return "percentage";
  if (unit === "sek_event") return "event_only";
  return "fixed_once";
}

/** The lifecycle a row gets when the admin picks a unit. */
export function lifecycleForUnit(
  unit: CommercialPriceComponent["unit"],
): CommercialPriceComponent["lifecycle"] {
  if (unit === "sek_invoice") return "per_invoice";
  if (unit === "sek_site_month") return "per_site";
  if (unit === "sek_year") return "annual";
  if (unit === "sek_once" || unit === "sek_contract")
    return "once_per_contract";
  if (unit === "sek_event") return "event_only";
  if (unit === "ore_per_kwh" || unit === "sek_per_kwh")
    return "consumption_based";
  return "recurring";
}

/** The lifecycles admin save accepts for a unit, in display order. */
export function lifecyclesForUnit(unit: Unit): CommercialComponentLifecycle[] {
  return COMPONENT_LIFECYCLES.filter(
    (lifecycle) => unitLifecycleConflict(unit, lifecycle) === null,
  );
}

export type ComponentRowKind = "fee" | "discount";

export function componentRowKind(
  component: Pick<CommercialPriceComponent, "component_type" | "amount">,
): ComponentRowKind {
  return component.component_type.includes("discount") || component.amount < 0
    ? "discount"
    : "fee";
}

/**
 * The patch that turns a row into a fee or a discount. A discount is a
 * component type containing "discount" with a negative amount, which is what
 * the schema accepts and what the invoice caps at 0 kr.
 */
export function rowKindPatch(
  component: Pick<CommercialPriceComponent, "component_type" | "amount">,
  kind: ComponentRowKind,
): Pick<CommercialPriceComponent, "component_type" | "amount"> {
  const magnitude = Math.abs(component.amount);
  if (kind === "discount") {
    return {
      component_type: component.component_type.includes("discount")
        ? component.component_type
        : "custom_discount",
      amount: magnitude === 0 ? 0 : -magnitude,
    };
  }
  return {
    component_type: component.component_type.includes("discount")
      ? "commercial_fee"
      : component.component_type,
    amount: magnitude,
  };
}

/** The stored amount for what the admin types: always positive on screen. */
export function signedAmountForKind(
  enteredAmount: number,
  kind: ComponentRowKind,
): number {
  const magnitude = Math.abs(enteredAmount);
  return kind === "discount" && magnitude !== 0 ? -magnitude : magnitude;
}
