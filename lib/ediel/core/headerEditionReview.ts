// r4456: VD-02, J10, J11
import type { AckCorrelationMessage } from '../ack/sourceCorrelation'

export async function reviewHeaderEdition(error: unknown, source: AckCorrelationMessage, actorUserId: string) {
  if (!source.company_id || source.direction !== 'inbound' || source.message_family !== 'PRODAT'
    || !error || typeof error !== 'object' || !('message' in error) || error.message !== 'ediel_header_edition_review_required') return
  const { createInboundMailTask } = await import('@/lib/inbound-mail/inboundTaskFactory')
  await createInboundMailTask({
    companyId: source.company_id, actorUserId, priority: 'urgent', taskType: 'ediel_prodat_edition_expired',
    title: 'Kontrollera tidigare svar innan PRODAT-utgåvan byts',
    description: 'Det går inte att bekräfta att det tidigare svaret kan ersättas. Kontrollera transportjournalen och mottagaren. Skicka inte om.',
    metadata: { sourceId: 'ediel-header:' + source.id, edielMessageId: source.id, environment: source.environment },
  })
}
