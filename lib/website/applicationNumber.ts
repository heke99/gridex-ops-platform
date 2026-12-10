/**
 * Website application numbers are generated as PREFIX-NNNNNN (prefix [A-Z0-9]{2,16}, zero-padded
 * company sequence); older rows stay within this bounded reference alphabet. A value outside it
 * cannot identify an application and is refused before any database read (AUD-API-2026-12-02).
 */
export const APPLICATION_NUMBER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

export function isWellFormedApplicationNumber(value: string): boolean {
  return APPLICATION_NUMBER_PATTERN.test(value)
}
