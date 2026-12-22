/**
 * AVT-048: one way to read an amount from a form, an API body or a stored
 * snapshot. Nothing entered (null, "", only spaces) is "no amount", never 0 kr;
 * JavaScript's Number("  ") and Number(null) are both 0. A decimal comma is
 * read as a decimal point.
 */
export function priceNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}
