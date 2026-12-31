/** Databasens fel är inte alltid ett Error. Detaljerna kan innehålla uppgifter ur raden och sparas därför inte. */
export function failureText(error: unknown): string {
  const { message, code } = (error && typeof error === 'object' ? error : { message: error }) as { message?: unknown; code?: unknown }
  const parts = [message, code].filter((part): part is string => typeof part === 'string' && part.trim() !== '')
  return error instanceof Error && error.message ? error.message : parts.join(' · ') || 'Okänt fel'
}
