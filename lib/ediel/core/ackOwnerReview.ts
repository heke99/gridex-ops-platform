export class AmbiguousAckOwner extends Error {
  constructor() {
    super('Flera likvärdiga nätägare för kvittensen. Kontrollera nätägarens koppling innan svar skickas.')
  }
}

// Only the kernel has the qualified source. A preview of route selection
// alone may neither open a case nor choose a generic route on a tie.
export async function holdAmbiguousAck(error: unknown, companyId: string, sourceId: string): Promise<never> {
  if (error instanceof AmbiguousAckOwner) {
    const { tenantDb } = await import('@/lib/supabase/tenantDb')
    const saved = await tenantDb(companyId).from('ediel_manual_review_items').upsert({
      ediel_message_id: sourceId,
      issue_type: 'route',
      title: 'Kvittensen har flera möjliga nätägare',
      description: error.message,
      status: 'open',
    }, { onConflict: 'ediel_message_id,issue_type', ignoreDuplicates: true }) as { error: unknown }
    if (saved.error) throw saved.error
  }
  throw error
}
