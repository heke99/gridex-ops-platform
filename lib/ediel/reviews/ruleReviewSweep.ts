// Schemalagd omprövning av sparade regelprövningar. Varje del läser underlaget ur databasen,
// kör sin prövningsfunktion och sparar bara verkliga ändringar. Inget skickas.
import { reexamineProducerCases } from '@/lib/ediel/operations/producerMandates'
import { sweepSharingStarts } from '@/lib/ediel/operations/sharingStartReviews'
import { sweepSystemCertificates } from '@/lib/ediel/operations/systemCertificateReviews'
import { runMeteringDeadlineReviews } from '@/lib/metering/meteringDeadlineReviews'

/** Ett fel i en del stoppar inte de andra; det första felet lämnas vidare när alla har körts. */
export async function runRuleReviewSweep(input: { actorUserId: string | null, limit?: number, now?: Date }) {
  const parts = await Promise.allSettled([reexamineProducerCases(input), sweepSharingStarts(input), runMeteringDeadlineReviews(input),
    sweepSystemCertificates(input)] as const)
  for (const part of parts) if (part.status === 'rejected') throw part.reason
  const [producerCases, sharingStarts, meteringDeadlines, systemCertificates] = parts.map(part => part.status === 'fulfilled' ? part.value : null)
  return { producerCases, sharingStarts, meteringDeadlines, systemCertificates }
}
