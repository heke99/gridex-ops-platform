/** Uppgiften om bolagets egen uppsägning stängs av bevis på sidan Lagkrav, inte med ett statusbyte. */
export function terminationNoticeStatusRefusal(error: { message?: string } | null): Error | null {
  return error?.message?.includes('termination_notice_requires_evidence')
    ? new Error('Uppgiften stängs när anmälan till nätföretaget är styrkt. Öppna sidan Lagkrav.')
    : null
}
