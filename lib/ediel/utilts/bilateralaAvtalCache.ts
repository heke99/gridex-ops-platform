// The register reads the prefetched agreement synchronously. A receipt for
// another sender, capability or time is not evidence for the current one.
export type BilateraltMeddelande = {
  readonly id: string
  readonly company_id?: string | null
  readonly environment?: string | null
  readonly sender_ediel_id?: string | null
  readonly message_code?: string | null
  readonly message_received_at?: string | null
}

const MAX = 500
const forhamtade = new Map<string, { svar: boolean | null }>()

function nyckel(m: BilateraltMeddelande) {
  return JSON.stringify([m.company_id, m.environment, m.id, m.sender_ediel_id, m.message_code, m.message_received_at])
}

// Replace the entry before any I/O. A failed refresh stays unknown and a
// slower, older response cannot overwrite a more recent lookup.
export function startaAvtalslasning(message: BilateraltMeddelande) {
  const key = nyckel(message)
  const entry: { svar: boolean | null } = { svar: null }
  forhamtade.delete(key)
  if (forhamtade.size >= MAX) forhamtade.delete(forhamtade.keys().next().value as string)
  forhamtade.set(key, entry)
  return (svar: boolean) => {
    if (forhamtade.get(key) !== entry || nyckel(message) !== key) return null
    entry.svar = svar
    return svar
  }
}

export function utiltsBilateraltAvtal(message: BilateraltMeddelande): boolean | null {
  return forhamtade.get(nyckel(message))?.svar ?? null
}
