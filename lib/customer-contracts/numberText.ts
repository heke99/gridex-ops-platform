/** A contract or customer number as printed for the customer. The internal id is never a substitute. */
export function numberText(value: string | null | undefined): string {
  return value?.trim() || 'saknas'
}
