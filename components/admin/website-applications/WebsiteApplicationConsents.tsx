type JsonRecord = Record<string, unknown>

function accepted(payload: JsonRecord | null | undefined, paths: string[]) {
  return paths.some((path) => {
    let current: unknown = payload
    for (const part of path.split('.')) {
      if (!current || typeof current !== 'object' || Array.isArray(current)) return false
      current = (current as JsonRecord)[part]
    }
    return current === true || current === 'true' || current === 'accepted' || current === 'ja'
  })
}

/** The customer's own consents, read only (H50): staff cannot tick them on the customer's behalf. */
export function WebsiteApplicationConsents({ payload }: { payload: JsonRecord | null | undefined }) {
  const poa = accepted(payload, ['consents.power_of_attorney', 'consents.fullmakt_accepted', 'power_of_attorney_accepted'])
  const terms = accepted(payload, ['consents.terms_accepted', 'consents.terms', 'terms_accepted'])
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 md:col-span-2">
    <dl className="grid gap-2 md:grid-cols-2">
      <div>
        <dt className="font-semibold">Fullmakt</dt>
        <dd>{poa ? 'Kunden har lämnat fullmakt' : 'Kunden har inte lämnat fullmakt'}</dd>
      </div>
      <div>
        <dt className="font-semibold">Villkor</dt>
        <dd>{terms ? 'Kunden har godkänt villkoren' : 'Kunden har inte godkänt villkoren'}</dd>
      </div>
    </dl>
      {poa && terms ? null : (
        <p className="mt-2 text-xs text-slate-600">Bara kunden kan lämna sitt godkännande. Har ni ett signerat dokument laddar ni upp det på kundkortet.</p>
      )}
    </div>
  )
}
