// r4456: 3.13. Databasen avgör om ett meddelande får annulleras. Här får handläggaren veta varför det nekades.
const TEXT: Record<string, string> = {
  ediel_prodat_cancellation_transport_started: 'Meddelandet kan inte annulleras. Det är skickat, eller så är det oklart om det har skickats.',
  production_contract_end_depends_on_start: 'Avtalets slut har redan ett påbörjat meddelande. Annullera det först.',
  production_contract_later_start_depends_on_end: 'Ett senare avtal för mätpunkten bygger på det här slutet. Annullera dess startmeddelande först.',
}
export function cancellationRefusal(error: unknown): string | null {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown }
  // En annan körning håller raderna just nu. Inget har ändrats.
  if (code === '55P03' || code === '40P01') return 'Meddelandet används just nu av en annan körning. Inget har ändrats. Försök igen om en stund.'
  return code === '23514' && typeof message === 'string' && Object.hasOwn(TEXT, message) ? TEXT[message] : null
}
