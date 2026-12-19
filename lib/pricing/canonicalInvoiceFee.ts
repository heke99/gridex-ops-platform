import {
  ELECTRICITY_INVOICE_FEE_FORBIDDEN,
  ELECTRICITY_INVOICE_FEE_SEK,
} from "@/lib/pricing/electricityInvoiceFee";

// Owner decision 2026-12-19: the electricity invoice fee is removed. The
// database still requires an explicit 0 kr invoice fee before an offer can be
// published (gridex_invoice_fee_ready_v1), so the server records that 0 kr
// as a hidden marker. It is never shown and never charged.

export type InvoiceFeeReadinessCode =
  | "invoice_fee_missing"
  | "invoice_fee_conflict"
  | "invoice_fee_ambiguous"
  | "invoice_fee_forbidden";

export type CanonicalInvoiceFeeReadiness =
  | {
      status: "ready";
      amount: number;
      unit: "sek_invoice";
      calculation_type: "per_invoice";
      website_card_visible: boolean;
      source: "price_plan_version";
    }
  | {
      status: "blocked";
      code: InvoiceFeeReadinessCode;
      amount?: number;
      unit?: "sek_invoice";
      calculation_type?: "per_invoice";
      website_card_visible?: boolean;
      source?: "price_plan_version";
    };

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Number(value.trim().replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function parseCanonicalInvoiceFee(
  value: unknown,
  options: { required?: boolean } = {},
): number | null {
  const isBlank =
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "");

  // The field is gone from every form; a required fee is the fixed 0 kr.
  if (isBlank) return options.required ? ELECTRICITY_INVOICE_FEE_SEK : null;

  const parsed = finiteNumber(value);
  if (parsed === null) {
    throw new Error("Fakturaavgift måste vara ett giltigt numeriskt värde.");
  }
  if (parsed < 0) {
    throw new Error("Fakturaavgift kan inte vara negativ.");
  }
  // AVT-059: an electricity contract may not charge for the invoice.
  if (parsed > 0) {
    throw new Error(ELECTRICITY_INVOICE_FEE_FORBIDDEN);
  }
  return parsed;
}

export function invoiceFeeComponents(
  snapshot: Record<string, unknown> | null | undefined,
): Record<string, unknown>[] {
  const values = Array.isArray(snapshot?.price_components)
    ? snapshot.price_components
    : Array.isArray(snapshot?.price_components_snapshot)
      ? snapshot.price_components_snapshot
      : [];

  return values.filter((value): value is Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return false;
    const component = value as Record<string, unknown>;
    const metadata = objectValue(component.metadata);
    const code =
      clean(component.component_code) ||
      clean(component.component_type) ||
      clean(metadata.component_code);
    const status = clean(component.status) || "active";
    return code === "invoice_fee" && status === "active";
  });
}

function isCanonicalInvoiceFeeComponent(
  component: Record<string, unknown>,
): boolean {
  const amount = finiteNumber(component.amount);
  return (
    clean(component.unit) === "sek_invoice" &&
    clean(component.calculation_type) === "per_invoice" &&
    amount !== null &&
    amount >= 0
  );
}

export function canonicalInvoiceFeeFromSnapshot(
  snapshot: Record<string, unknown> | null | undefined,
): number | null {
  const canonical = invoiceFeeComponents(snapshot).filter(
    isCanonicalInvoiceFeeComponent,
  );
  if (canonical.length !== 1) return null;
  return finiteNumber(canonical[0].amount);
}

export function assessCanonicalInvoiceFee(input: {
  rowAmount: unknown;
  snapshot: Record<string, unknown> | null | undefined;
}): CanonicalInvoiceFeeReadiness {
  const matching = invoiceFeeComponents(input.snapshot);
  if (matching.length > 1) {
    return { status: "blocked", code: "invoice_fee_ambiguous" };
  }

  const canonical = matching.filter(isCanonicalInvoiceFeeComponent);
  if (canonical.length !== 1) {
    return { status: "blocked", code: "invoice_fee_missing" };
  }

  const amount = finiteNumber(canonical[0].amount);
  const rowAmount = finiteNumber(input.rowAmount);
  if (amount === null || amount < 0) {
    return { status: "blocked", code: "invoice_fee_missing" };
  }
  // A stored positive invoice fee is never quoted, published or billed.
  if (amount > 0 || (rowAmount !== null && rowAmount > 0)) {
    return { status: "blocked", code: "invoice_fee_forbidden" };
  }
  if (
    rowAmount === null ||
    rowAmount < 0 ||
    Math.abs(rowAmount - amount) > 1e-9
  ) {
    return {
      status: "blocked",
      code: "invoice_fee_conflict",
      amount,
      unit: "sek_invoice",
      calculation_type: "per_invoice",
      website_card_visible: false,
      source: "price_plan_version",
    };
  }

  // The 0 kr marker is never shown, whatever an older snapshot says.
  return {
    status: "ready",
    amount,
    unit: "sek_invoice",
    calculation_type: "per_invoice",
    website_card_visible: false,
    source: "price_plan_version",
  };
}

/**
 * Replaces every invoice fee row in the snapshot with the single hidden 0 kr
 * marker the database requires. A positive amount is refused.
 */
export function upsertCanonicalInvoiceFeeComponent(input: {
  snapshot: Record<string, unknown>;
  amount?: unknown;
  /** @deprecated The invoice fee is never shown; the value is ignored. */
  websiteCardVisible?: boolean;
}): Record<string, unknown> {
  const amount = parseCanonicalInvoiceFee(input.amount, { required: true }) ?? 0;
  const source = Array.isArray(input.snapshot.price_components)
    ? input.snapshot.price_components
    : [];
  const retained = source.filter((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return true;
    const component = value as Record<string, unknown>;
    const metadata = objectValue(component.metadata);
    const code =
      clean(component.component_code) ||
      clean(component.component_type) ||
      clean(metadata.component_code);
    return code !== "invoice_fee";
  });

  return {
    ...input.snapshot,
    price_components: [
      ...retained,
      {
        component_code: "invoice_fee",
        component_type: "invoice_fee",
        name: "Fakturaavgift",
        amount,
        calculation_type: "per_invoice",
        unit: "sek_invoice",
        priority: 110,
        status: "active",
        website_card_visible: false,
        website_summary_visible: false,
        website_visibility: "hidden",
        invoice_line_visible: false,
        metadata: {
          lifecycle: "per_invoice",
          statutory_no_invoice_fee: true,
          visibility: {
            website_card: false,
            website: "hidden",
            summary: false,
            quote_breakdown: false,
            checkout: false,
            contract_document: false,
            invoice: false,
          },
        },
      },
    ],
  };
}

/**
 * The pricing written for a contract offer. Every offer records the 0 kr
 * invoice fee the database requires; an older form may still send the field,
 * and only nothing or 0 is accepted.
 */
export function buildCanonicalContractPricingCommand(input: {
  pricingModel: string;
  pricingSnapshot: Record<string, unknown>;
  invoiceFeeSek?: unknown;
}): {
  pricing_model: string;
  invoice_fee_sek: 0;
  pricing_snapshot: Record<string, unknown>;
} {
  parseCanonicalInvoiceFee(input.invoiceFeeSek);
  for (const component of invoiceFeeComponents(input.pricingSnapshot)) {
    const amount = finiteNumber(component.amount);
    if (amount !== null && amount > 0)
      throw new Error(ELECTRICITY_INVOICE_FEE_FORBIDDEN);
  }
  const pricingSnapshot = upsertCanonicalInvoiceFeeComponent({
    snapshot: { ...input.pricingSnapshot, pricing_model: input.pricingModel },
  });
  return {
    pricing_model: input.pricingModel,
    invoice_fee_sek: ELECTRICITY_INVOICE_FEE_SEK,
    pricing_snapshot: pricingSnapshot,
  };
}
