// r4456 25.21, D27: en energidelning som började med S17 före den 1 april 2027 kan inte sägas upp på det gamla
// sättet efter dess, och hur den ska avslutas är inte publicerat. Databasen håller uppsägningen
// (gridex_energy_sharing_end_held_v1). Här får bolaget ett ärende i stället för en uppmaning att sända Z18V.
import { createCustomerDataTask } from '@/lib/customers/dataTasks'
import { sModeEffectiveAt } from '@/lib/ediel/energySharing/sMode'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

export const ENERGY_SHARING_END_REVIEW = 'energy_sharing_end_review_required'
export const ENERGY_SHARING_END_REVIEW_TEXT = 'Avslut av energidelning som började före april behöver kontrolleras.'

/** Gäller uppdraget, eller ett annat uppdrag med samma tillstånd, energidelning? Bara från den 1 april 2027. */
export async function energySharingEndNeedsReview(input: { companyId: string; assignmentId: string; permissionId: string | null }, now = new Date()): Promise<boolean> {
  if (!sModeEffectiveAt(now)) return false
  const assignments = new Set([input.assignmentId])
  if (input.permissionId) {
    const { data, error } = await tenantSelect(input.companyId, 'ediel_assignment_permission_links', 'assignment_id').eq('permission_id', input.permissionId)
    if (error) throw error
    for (const row of (data ?? []) as unknown as { assignment_id: string }[]) assignments.add(row.assignment_id)
  }
  const { data, error } = await tenantSelect(input.companyId, 'energy_sharing_service_links', 'id').in('assignment_id', [...assignments]).limit(1)
  if (error) throw error
  return Boolean(data?.length)
}

export async function createEnergySharingEndTask(input: { companyId: string; customerId: string; actorUserId: string; permissionId: string | null }): Promise<void> {
  await createCustomerDataTask({
    companyId: input.companyId,
    customerId: input.customerId,
    taskType: 'energy_sharing_end_review',
    priority: 'high',
    requirePersisted: true,
    matchDescription: true,
    actorUserId: input.actorUserId,
    description: `${ENERGY_SHARING_END_REVIEW_TEXT} Tillståndet ${input.permissionId ?? '(okänt)'} begärdes för energidelning före den 1 april 2027. Ingen uppsägning har sänts. Fråga nätföretaget hur delningen ska avslutas och skriv ned svaret innan ärendet stängs.`,
  })
}
