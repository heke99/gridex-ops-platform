type Source = { environment?: string | null; resolved_company_id?: string | null; id: string; company_id?: string | null; direction: string; message_family: string; message_code: string | null }
type Entry = { ediel_message_id: string; company_id?: string | null; event_type: string; event_status: string; payload: Record<string, unknown> }

export function s02SwitchWarning(message: Source, event: Entry): string | null {
  if (!message.id?.trim() || !message.company_id?.trim() || event.company_id !== message.company_id || event.ediel_message_id !== message.id
    || message.direction !== 'inbound' || message.message_family !== 'UTILTS' || message.message_code !== 'S02'
    || event.event_type !== 'validated' || event.event_status !== 'warning') return null
  const conflicts = transactionNumbers(event.payload?.s02ConflictingSupplyIndices)
  const unavailable = transactionNumbers(event.payload?.s02UnavailableSupplyIndices)
  const unmatched = transactionNumbers(event.payload?.s02UnmatchedAgreementIndices)
  if (!conflicts && !unavailable) {
    return unmatched ? `Kontrollera avtalsträff för transaktion ${unmatched}.` : null
  }
  return [
    conflicts && `Granska motstridiga bytesdatum omgående för transaktion ${conflicts}.`,
    unavailable && `Bytesdatum kunde inte kontrolleras för transaktion ${unavailable}. Granska underlaget omgående.`,
    unmatched && `Kontrollera även avtalsträff för transaktion ${unmatched}.`,
    'Ursprunglig tidsfrist gäller.',
  ].filter(Boolean).join(' ')
}

function transactionNumbers(indices: unknown) {
  if (!Array.isArray(indices) || !indices.length || !indices.every(i => Number.isSafeInteger(i) && i >= 0 && i < Number.MAX_SAFE_INTEGER)) return null
  return [...new Set(indices.map(index => index + 1))].sort((a, b) => a - b).join(', ')
}

// The validation report is saved before event creation. Recover only referrals
// from this message which have no corresponding warning in the event list.
export function savedS02Dates(message: Source & { validation_report?: Record<string, unknown> | null }) {
  if (message.message_code !== 'S02' || message.message_family !== 'UTILTS' || message.direction !== 'inbound') return null
  const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
  const runtime = message.validation_report?.utiltsRuntime
  if (!record(runtime) || !record(runtime.s02Review)) return null
  const review = runtime.s02Review
  if (!Array.isArray(review.transactions)) return null
  const referred = new Set(review.transactions.flatMap(row =>
    record(row) && row.internalReviewRequired === true && row.reason === 'AV11' && row.importAllowed === false
      ? [row.transactionIndex] : []))
  // These are unresolved referrals from this original, never new persistence evidence.
  if (Array.isArray(review.priorDateHoldIndices)) {
    for (const index of review.priorDateHoldIndices) referred.add(index)
  }
  function indices(values: unknown): number[] {
    return Array.isArray(values) ? values.filter(i => Number.isSafeInteger(i) && i >= 0 && i < Number.MAX_SAFE_INTEGER && referred.has(i)) : []
  }
  return {
    s02ConflictingSupplyIndices: indices(review.s02ConflictingSupplyIndices),
    s02UnavailableSupplyIndices: indices(review.s02UnavailableSupplyIndices),
  }
}

// Historical reports lack a versioned operator prompt. A missing match in
// those reports is not evidence that an agreement warning was issued.
function savedAgreementIndices(message: Source & { validation_report?: Record<string, unknown> | null }): number[] {
  const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
  const runtime = message.validation_report?.utiltsRuntime
  if (!record(runtime) || !record(runtime.s02Review)) return []
  const review = runtime.s02Review
  const proof = review.agreementReferral
  if (!record(proof) || proof.version !== 1 || !message.company_id?.trim() || !message.id?.trim()
    || proof.companyId !== message.company_id || proof.sourceMessageId !== message.id
    || (message.resolved_company_id != null && message.resolved_company_id !== message.company_id)
    || (message.environment !== 'test' && message.environment !== 'production')
    || proof.environment !== message.environment || !Array.isArray(review.transactions)) return []
  const count = proof.transactionCount
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) return []
  const valid = (i: unknown): i is number => typeof i === 'number' && Number.isSafeInteger(i) && i >= 0 && i < count
  const pending = new Set<number>()
  for (const row of review.transactions) {
    if (!record(row) || row.reason !== 'AV11' || row.internalReviewRequired !== true || row.importAllowed !== false
      || !valid(row.transactionIndex) || pending.has(row.transactionIndex)) return []
    pending.add(row.transactionIndex)
  }
  const matched = review.matchedAgreementIndices === undefined ? [] : review.matchedAgreementIndices
  if (!Array.isArray(matched) || !Array.isArray(proof.unmatched) || !proof.unmatched.length) return []
  for (const index of [...matched, ...proof.unmatched]) {
    if (!valid(index) || !pending.delete(index)) return []
  }
  return pending.size === 0 ? proof.unmatched : []
}

export function missingS02DateWarning(message: Source & { validation_report?: Record<string, unknown> | null }, events: readonly Entry[]) {
  const dates = savedS02Dates(message)
  if (!dates) return null
  const review = { ...dates, s02UnmatchedAgreementIndices: savedAgreementIndices(message) }
  const linked = events.filter(event => s02SwitchWarning(message, event) !== null)
  const missing = (key: keyof typeof review) => {
    const indices = review[key]
    const shown = new Set(linked.flatMap(event => {
      const value = event.payload[key]
      return Array.isArray(value) && transactionNumbers(value) ? value : []
    }))
    return indices.filter(index => !shown.has(index))
  }
  return s02SwitchWarning(message, {
    company_id: message.company_id, ediel_message_id: message.id, event_type: 'validated', event_status: 'warning',
    payload: {
      s02ConflictingSupplyIndices: missing('s02ConflictingSupplyIndices'),
      s02UnavailableSupplyIndices: missing('s02UnavailableSupplyIndices'),
      s02UnmatchedAgreementIndices: missing('s02UnmatchedAgreementIndices'),
    },
  })
}
