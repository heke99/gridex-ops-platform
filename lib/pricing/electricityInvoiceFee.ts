/**
 * AVT-059: an electricity supplier may not charge for providing the invoice
 * and the information under 25 § (9 kap. 27 § ellagen (1997:857)). A fee for a
 * payment method may not exceed the supplier's cost for it (9 kap. 29 §).
 * The guard below is stricter than 29 § and blocks every fee that depends on
 * the delivery or payment method.
 *
 * Owner decision 2026-12-19: the invoice fee is removed entirely. No staff
 * form, website or partner API asks for it, no quote, offer text, example
 * invoice or agreement shows it, and no invoice charges it. The fixed monthly
 * fee is a separate price for the supply and stays.
 *
 * The database still requires an explicit 0 kr invoice fee (invoice_fee_sek
 * and one 0 kr invoice_fee component) before an offer can be published, so
 * the server records that 0 kr itself. It is never shown and never becomes an
 * invoice row. An older stored positive value is never billed: the
 * calculator refuses it and every display leaves it out.
 */
export const ELECTRICITY_INVOICE_FEE_FORBIDDEN =
  "Elavtal får inte ha någon avgift för fakturan (9 kap. 27 § ellagen). Fakturaavgiften har tagits bort och kan inte anges. Har avtalet en fast avgift ska den läggas in som månadsavgift.";

/** The only invoice fee an electricity contract can have. */
export const ELECTRICITY_INVOICE_FEE_SEK = 0 as const;

export const ELECTRICITY_INVOICE_FEE_INVALID =
  "Fakturaavgiften har tagits bort. Lämna fältet tomt eller ange 0.";

function isBlank(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "")
  );
}

/**
 * Reads an invoice fee sent by an older form, the website or a partner.
 * Nothing or 0 is accepted for backward compatibility and becomes 0. A
 * positive fee is refused with a clear Swedish error; so is anything that is
 * not a number of at least 0.
 */
export function removedElectricityInvoiceFee(value: unknown): 0 {
  if (isBlank(value)) return ELECTRICITY_INVOICE_FEE_SEK;
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value.trim().replace(/\s/g, "").replace(",", "."))
        : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 0)
    throw new Error(ELECTRICITY_INVOICE_FEE_INVALID);
  if (parsed > 0) throw new Error(ELECTRICITY_INVOICE_FEE_FORBIDDEN);
  return ELECTRICITY_INVOICE_FEE_SEK;
}

export const ELECTRICITY_DELIVERY_METHOD_FEE_FORBIDDEN =
  "En avgift får inte bero på hur kunden får eller betalar fakturan, till exempel pappersfaktura. Ta bort villkoret om faktureringssätt eller gör raden till en rabatt.";

const INVOICE_FEE_CODES: ReadonlySet<string> = new Set([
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

/**
 * True for a price row that is the invoice fee itself. Such a row is never
 * shown to a customer or on an invoice, whatever its stored amount.
 */
export function isElectricityInvoiceFeeRow(row: {
  componentCode?: unknown;
  componentType?: unknown;
}): boolean {
  return (
    INVOICE_FEE_CODES.has(code(row.componentCode)) ||
    INVOICE_FEE_CODES.has(code(row.componentType))
  );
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

export const ELECTRICITY_PER_INVOICE_UNIT_FORBIDDEN =
  "Enheten kr per faktura kan inte användas för elavtal, eftersom en avgift per faktura är en fakturaavgift (9 kap. 27 § ellagen). Välj kr per månad eller en annan enhet.";

/**
 * Why a new price row may not be created, or null when it may. A new row can
 * never be the invoice fee, whatever its amount, and never use "kr per
 * faktura" unless it is a discount or a portfolio management fee, which pays
 * for the managed purchase and not for the invoice.
 */
export function newPriceRowInvoiceFeeProblem(row: {
  componentCode?: string | null;
  componentType?: string | null;
  unit?: string | null;
  lifecycle?: string | null;
}): string | null {
  if (isElectricityInvoiceFeeRow(row)) return ELECTRICITY_INVOICE_FEE_FORBIDDEN;
  const componentCode = code(row.componentCode);
  const componentType = code(row.componentType);
  if (componentType.includes("discount") || componentCode.includes("discount"))
    return null;
  if (NOT_INVOICE_FEES.has(componentCode) || NOT_INVOICE_FEES.has(componentType))
    return null;
  const unit = code(row.unit);
  if (
    unit === "sek_invoice" ||
    unit === "sek_per_invoice" ||
    code(row.lifecycle) === "per_invoice"
  )
    return ELECTRICITY_PER_INVOICE_UNIT_FORBIDDEN;
  return null;
}

const SNAPSHOT_ROW_KEYS = [
  "price_components_snapshot",
  "price_components",
  "components",
] as const;

function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** True for a stored price row (any key style) that is the invoice fee. */
export function isStoredInvoiceFeeRow(value: unknown): boolean {
  const row = recordValue(value);
  if (!row) return false;
  const metadata = recordValue(row.metadata) ?? {};
  return [
    row.component_code,
    row.component_type,
    row.componentCode,
    row.componentType,
    row.code,
    metadata.component_code,
    metadata.component_key,
  ].some((candidate) => INVOICE_FEE_CODES.has(code(candidate)));
}

/**
 * A copy of a frozen price snapshot for customer-facing text (signing page,
 * agreement PDF, confirmation e-mail). The invoice fee rows and fields are
 * left out, whatever their stored amount: the 0 kr marker is not a price and
 * an older positive fee is never charged. The stored snapshot is unchanged.
 */
export function snapshotWithoutInvoiceFee(
  snapshot: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...(snapshot ?? {}) };
  for (const key of SNAPSHOT_ROW_KEYS) {
    const rows = copy[key];
    if (Array.isArray(rows))
      copy[key] = rows.filter((row) => !isStoredInvoiceFeeRow(row));
  }
  delete copy.invoice_fee_sek;
  delete copy.invoiceFeeSek;
  return copy;
}

/** The rows without the invoice fee, for anything a customer or partner sees. */
export function withoutInvoiceFeeRows<T>(rows: readonly T[]): T[] {
  return rows.filter((row) => !isStoredInvoiceFeeRow(row));
}

/**
 * A stored public price text without the invoice fee part that offers saved
 * before the removal still carry, e.g. "…, fakturaavgift 0 kr/faktura, …".
 */
export function priceTextWithoutInvoiceFee(text: string): string;
export function priceTextWithoutInvoiceFee(text: string | null): string | null;
export function priceTextWithoutInvoiceFee(text: string | null): string | null {
  if (text === null) return null;
  return text
    .replace(/(^|,\s*)fakturaavgift\s+[0-9][0-9\s.,]*\s*kr\/faktura(?=\s*(,|\.|$))/gi, "$1")
    .replace(/^,\s*/, "")
    .replace(/,\s*(?=,|\.|$)/g, "")
    .replace(/^\s*\.\s*/, "")
    .trim();
}
