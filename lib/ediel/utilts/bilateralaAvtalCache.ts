// Förhämtade svar om bilateral överenskommelse per mottaget UTILTS-meddelande
// (G2-S02-AVTAL). Fylls asynkront av forhamtaUtiltsBilateraltAvtal (bilateralaAvtal.ts)
// och läses synkront av mottagningens registerkontroll. Ingen I/O här.

export type BilateraltMeddelande = {
  readonly id: string
  readonly company_id?: string | null
  readonly environment?: string | null
}

const MAX = 500
const forhamtade = new Map<string, boolean>()

const nyckel = (m: BilateraltMeddelande) => `${m.company_id ?? ''}:${m.environment ?? ''}:${m.id}`

export function sparaUtiltsBilateraltAvtal(message: BilateraltMeddelande, finns: boolean): void {
  if (forhamtade.size >= MAX) forhamtade.delete(forhamtade.keys().next().value as string)
  forhamtade.set(nyckel(message), finns)
}

/** Det förhämtade svaret för meddelandet, eller null när ingen förhämtning gjorts. */
export function utiltsBilateraltAvtal(message: BilateraltMeddelande): boolean | null {
  const svar = forhamtade.get(nyckel(message))
  return svar === undefined ? null : svar
}
