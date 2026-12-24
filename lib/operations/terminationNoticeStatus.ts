/** Uppgifter som databasen inte låter ett statusbyte avsluta: bolagets egen uppsägning (stängs av bevis på sidan Lagkrav) och ärenden om aktörstestet. */
export function terminationNoticeStatusRefusal(error: { message?: string } | null): Error | null {
  if (error?.message?.includes('actor_test_case_requires_outcome')) return new Error('Registrera vad som gjordes i ärendet. Det finns under Driftuppgifter.')
  return error?.message?.includes('termination_notice_requires_evidence')
    ? new Error('Uppgiften stängs när anmälan till nätföretaget är styrkt. Öppna sidan Lagkrav.')
    : null
}
