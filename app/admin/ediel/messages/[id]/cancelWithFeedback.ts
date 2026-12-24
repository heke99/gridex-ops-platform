'use server'
// r4456: 10.2c
import {cancelEdielMessageAction} from '@/app/admin/ediel/actions'
import {cancellationRefusal} from '@/lib/ediel/production/draftCancellation'

export async function cancelWithFeedback(_previous:string, form:FormData) {
  try {
    await cancelEdielMessageAction(form)
    return ''
  } catch (error) {
    // Åtgärden lägger databasens fel i cause när den översätter det. Koden och orsaken ska ändå nå handläggaren.
    const source = error instanceof Error && error.cause ? error.cause : error
    if (source && typeof source === 'object' && 'code' in source && source.code === '55P03') {
      return 'Försök igen om en stund.'
    }
    const refusal = cancellationRefusal(source)
    if (refusal) return refusal
    throw error
  }
}
