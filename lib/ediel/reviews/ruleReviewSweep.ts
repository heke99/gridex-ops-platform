// Schemalagd omprövning av sparade regelprövningar. Varje del läser underlaget ur databasen,
// kör sin prövningsfunktion och sparar bara verkliga ändringar. Inget skickas.
import { reexamineProducerCases } from '@/lib/ediel/operations/producerMandates'

export async function runRuleReviewSweep(input: { actorUserId: string | null, limit?: number, now?: Date }) {
  return { producerCases: await reexamineProducerCases(input) }
}
