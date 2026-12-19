// A contract may be signed before the delivery start is known (for example
// "as soon as possible"). The confirmation template requires {{start_date}},
// so an unknown start is written out instead of failing the legal email.
export const CONTRACT_START_DATE_PENDING_TEXT = "meddelas när leveransen är bekräftad"

export function contractStartDateForEmail(value: string | null | undefined): string {
  const text = typeof value === "string" ? value.trim() : ""
  return text || CONTRACT_START_DATE_PENDING_TEXT
}
