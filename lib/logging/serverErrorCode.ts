/** Låt bara kända tekniska felkoder nå konsolen. Meddelande, detalj och råd kan innehålla ärendetext. */
export function serverErrorCode(error: unknown): string | null {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : null
  return typeof code === 'string' &&
    /^(?:[0-9]{2}[0-9A-Z]{3}|P[0-9]{4}|PGRST[0-9]{3}|XX[0-9]{3}|ECONNREFUSED|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|unexpected_failure)$/.test(code)
    ? code : null
}
