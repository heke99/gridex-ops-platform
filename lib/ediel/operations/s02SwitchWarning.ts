type Source = { id: string; company_id?: string | null; direction: string; message_family: string; message_code: string | null }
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
