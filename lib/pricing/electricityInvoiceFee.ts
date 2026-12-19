/**
 * AVT-059: an electricity supplier may not charge for providing the invoice
 * and the information under 25 § (9 kap. 27 § ellagen (1997:857)). A fee for a
 * payment method may not exceed the supplier's cost for it (9 kap. 29 §).
 * The guard below is stricter than 29 § and blocks every fee that depends on
 * the delivery or payment method; the owner has not yet decided on 29 §.
 *
 * The invoice fee stays its own contract field (invoice_fee_sek), separate
 * from the fixed monthly fee, so it can be enabled later if the owner decides.
 *
 * A separate invoice fee is therefore blocked in every place a contract price
 * is written (contract form, custom rows, optional fees) and, as the final
 * check, in the calculator that prices offers and invoices. A fixed monthly
 * fee is still allowed: it is an agreed price for the supply, not a charge for
 * the invoice. A recorded 0 kr invoice fee is still accepted, so existing
 * contracts that say "fakturaavgift 0 kr" keep working.
 */
export const ELECTRICITY_INVOICE_FEE_FORBIDDEN =
  "Elavtal får inte ha någon avgift för fakturan. Ange 0 kr i fakturaavgift. Har avtalet en fast avgift ska den läggas in som månadsavgift.";

export const ELECTRICITY_DELIVERY_METHOD_FEE_FORBIDDEN =
  "En avgift får inte bero på hur kunden får eller betalar fakturan, till exempel pappersfaktura. Ta bort villkoret om faktureringssätt eller gör raden till en rabatt.";

const INVOICE_FEE_CODES = new Set([
  "invoice_fee",
  "invoice_administration_fee",
  "paper_invoice_fee",
  "invoice_delivery_fee",
]);

// A portfolio management fee may be charged per invoice. It pays for the
// managed purchase, not for the invoice, so it is not an invoice fee.
const NOT_INVOICE_FEES = new Set(["portfolio_management_fee"]);

function code(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export type InvoiceFeeGuardRow = {
  componentCode?: string | null;
  componentType?: string | null;
  unit?: string | null;
  lifecycle?: string | null;
  calculationType?: string | null;
  amount: number;
  /** Delivery or payment methods the row is limited to, if any. */
  invoiceDeliveryMethods?: readonly string[] | null;
};

/**
 * Why the row would be a separate charge for the electricity invoice, or null
 * when it is not. Discounts and rows of 0 kr are never a charge.
 */
export function separateInvoiceFeeProblem(row: InvoiceFeeGuardRow): string | null {
  if (!Number.isFinite(row.amount) || row.amount <= 0) return null;
  const componentCode = code(row.componentCode);
  const componentType = code(row.componentType);
  if (componentType.includes("discount")) return null;
  if (INVOICE_FEE_CODES.has(componentCode) || INVOICE_FEE_CODES.has(componentType))
    return ELECTRICITY_INVOICE_FEE_FORBIDDEN;
  if (NOT_INVOICE_FEES.has(componentCode) || NOT_INVOICE_FEES.has(componentType))
    return null;
  if (
    code(row.unit) === "sek_invoice" ||
    code(row.lifecycle) === "per_invoice" ||
    code(row.calculationType) === "per_invoice"
  )
    return ELECTRICITY_INVOICE_FEE_FORBIDDEN;
  if ((row.invoiceDeliveryMethods ?? []).length > 0)
    return ELECTRICITY_DELIVERY_METHOD_FEE_FORBIDDEN;
  return null;
}

/** The same check for a row from the contract editor. */
export function commercialRowInvoiceFeeProblem(row: {
  component_code: string;
  component_type: string;
  unit: string;
  lifecycle: string;
  calculation_type: string;
  amount: number;
  conditions?: { invoice_delivery_methods?: readonly string[] } | null;
}): string | null {
  return separateInvoiceFeeProblem({
    componentCode: row.component_code,
    componentType: row.component_type,
    unit: row.unit,
    lifecycle: row.lifecycle,
    calculationType: row.calculation_type,
    amount: row.amount,
    invoiceDeliveryMethods: row.conditions?.invoice_delivery_methods ?? [],
  });
}
