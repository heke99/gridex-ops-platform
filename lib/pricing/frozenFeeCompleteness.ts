import { normalizePriceComponent } from "@/lib/pricing/snapshotComponents";
import { priceNumber } from "@/lib/pricing/priceNumber";

/**
 * AVT-009: a contract whose own fields state a fee (markup, monthly fee ...)
 * but whose frozen price has no row for it would be signed and billed with the
 * energy price alone. The price must be completed instead of the fee silently
 * disappearing. A row that exists with another amount or is not selected is a
 * deliberate price and is not reported; neither is the removed invoice fee.
 */
type Row = Record<string, unknown>;

function isObject(value: unknown): value is Row {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

const FAMILIES: Array<{ label: string; fields: string[]; codes: string[] }> = [
  { label: "Månadsavgift", fields: ["monthly_fee_sek", "monthlyFeeSek"], codes: ["monthly_fee", "fixed_monthly_fee"] },
  { label: "Påslag", fields: ["spot_markup_ore_per_kwh", "spotMarkupOrePerKwh"], codes: ["spot_markup", "markup", "markup_ore_per_kwh"] },
  { label: "Rörlig avgift", fields: ["variable_fee_ore_per_kwh", "variableFeeOrePerKwh"], codes: ["variable_fee"] },
  { label: "Startavgift", fields: ["start_fee_sek", "startFeeSek"], codes: ["start_fee"] },
  { label: "Administrativ avgift", fields: ["admin_fee_sek", "adminFeeSek", "administration_fee_sek"], codes: ["administration_fee", "admin_fee"] },
  { label: "Brytavgift", fields: ["break_fee_sek", "breakFeeSek"], codes: ["break_fee"] },
  { label: "Grön el", fields: ["green_fee_value", "greenFeeValue"], codes: ["green_energy_fee", "green_fee"] },
  { label: "Rabatt", fields: ["discount_value", "discountValue"], codes: ["campaign_discount", "customer_discount", "discount_fixed_amount", "discount_ore_per_kwh"] },
];
const INVOICE_FEE_CODES = new Set(["invoice_fee", "invoice_administration_fee", "invoice_delivery_fee"]);

function rowsOf(snapshot: Row): Row[] {
  const rows = [snapshot.price_components_snapshot, snapshot.price_components].find(Array.isArray);
  return ((rows ?? []) as unknown[]).filter(isObject);
}

function keysOf(row: Row): string[] {
  const metadata = isObject(row.metadata) ? row.metadata : {};
  return [
    row.code, row.component_code, row.componentCode, row.component_type, row.componentType,
    metadata.component_code, metadata.component_key,
  ].map(text).filter(Boolean);
}

function identitiesOf(row: Row): string[] {
  const metadata = isObject(row.metadata) ? row.metadata : {};
  return [
    ...keysOf(row), row.id, row.component_reference, row.componentReference, metadata.component_reference,
    row.name, row.label, row.component_label,
  ].map(text).filter(Boolean);
}

function positiveField(source: Row, fields: string[]): boolean {
  return fields.some((field) => (priceNumber(source[field]) ?? 0) > 0);
}

/** Written only by the renewal functions (gridex_contract_renewal_price_snapshot_origin_v1), or copied from such a
 * price when the terms were changed later (gridex_contract_terms_change_price_origin_v1). */
function isPriceAfterBinding(snapshot: Row): boolean {
  if (text(snapshot.source) === "contract_terms_change_price_v1") return snapshot.after_binding_price === true;
  return ["contract_renewal_price_v1", "contract_old_price_continued_v1"].includes(text(snapshot.source)) &&
    text(snapshot.renewal_decision_id) !== "";
}

/** Swedish names of the fees the contract states but the frozen price lacks. */
export function missingFrozenFees(input: {
  contract?: Row | null;
  snapshot: Row;
}): string[] {
  const rows = rowsOf(input.snapshot).filter((row) => !keysOf(row).some((key) => INVOICE_FEE_CODES.has(key)));
  const codes = new Set(rows.flatMap(keysOf));
  // An offer snapshot repeats optional fees the customer did not choose, so its
  // own fields count only when the snapshot has no fee row at all.
  // The price after the binding end replaces the signed one: the notice states its own complete fees, and
  // the contract row keeps the signed ones. That price is compared with its own fields only.
  const sources = [isPriceAfterBinding(input.snapshot) ? input.snapshot : input.contract ?? null,
    rows.length === 0 ? input.snapshot : null].filter(isObject);
  const missing = new Set<string>();
  for (const source of sources) {
    for (const family of FAMILIES) {
      if (!positiveField(source, family.fields)) continue;
      if (family.codes[0] === "green_energy_fee") {
        const mode = text(source.green_fee_mode ?? source.greenFeeMode);
        if (!mode || mode === "none") continue;
      }
      if (!family.codes.some((code) => codes.has(code))) missing.add(family.label);
    }
    const optional = source.optional_fee_lines ?? source.optionalFeeLines;
    if (!Array.isArray(optional)) continue;
    const identities = new Set(rows.flatMap(identitiesOf));
    optional.forEach((line, index) => {
      if (!isObject(line) || line.selected === false || line.eligible === false) return;
      if (((priceNumber(line.amount) ?? priceNumber(line.value)) ?? 0) <= 0) return;
      const own = identitiesOf(line);
      if (own.some((key) => INVOICE_FEE_CODES.has(key))) return;
      if (own.some((key) => identities.has(key)) || identities.has(`optional_fee_${index + 1}`)) return;
      const component = normalizePriceComponent(line);
      missing.add(component?.name ?? String(line.name ?? line.label ?? `Tillägg ${index + 1}`));
    });
  }
  return [...missing];
}

export class FrozenFeesMissingError extends Error {
  readonly code = "frozen_fees_missing";
  readonly missing: string[];

  constructor(missing: string[], action: "signing" | "import" | "billing" | "quote") {
    const stop = action === "signing"
      ? "Avtalet kan inte skickas för signering"
      : action === "import" ? "Det signerade avtalet kan inte registreras"
      : action === "billing" ? "Fakturan stoppas" : "Priset kan inte beräknas";
    super(
      `${stop}: det låsta priset saknar ${missing.join(", ")} som finns på avtalet. Rätta avgifterna i avtalets priser så att de kommer med i det låsta priset.`,
    );
    this.name = "FrozenFeesMissingError";
    this.missing = missing;
  }
}

export function assertFrozenFeesComplete(
  input: { contract?: Row | null; snapshot: Row },
  action: "signing" | "import" | "billing" | "quote",
): void {
  const missing = missingFrozenFees(input);
  if (missing.length > 0) throw new FrozenFeesMissingError(missing, action);
}
