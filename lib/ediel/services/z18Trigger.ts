// G2-D-Z18-UTLOSARE (rättningsplanen steg 11): Z18V sänds så snart kundavtalet
// har avslutats (P 26.A r4 s. 31; matrisrad TF-25). När ett uppdrag avslutas och
// inget annat aktivt uppdrag delar tillståndet (market_termination_required)
// skapas en uppgift med hög prioritet, så att tillståndet inte ligger kvar.
// Uppgiften sänder inget själv: Z18 kräver ett bedömt underlag med orsak och tid.

import { supabaseService } from '@/lib/supabase/service'
import { createCustomerDataTask } from '@/lib/customers/dataTasks'
import { createEnergySharingEndTask, energySharingEndNeedsReview } from '@/lib/ediel/energySharing/endReview'

export const Z18_TERMINATION_TASK_TYPE = 'send_z18_market_termination' as const

export async function createZ18TerminationTask(input: { companyId: string; actorUserId: string; assignmentId: string; permissionId: string | null }): Promise<void> {
  const { data, error } = await supabaseService.from('ediel_service_assignments').select('customer_id')
    .eq('company_id', input.companyId).eq('id', input.assignmentId).maybeSingle()
  if (error) throw error
  const customerId = (data as { customer_id?: string } | null)?.customer_id
  if (!customerId) throw new Error('ediel_z18_trigger_assignment_not_found')
  // D27: för energidelning som började före april 2027 finns inget publicerat sätt att säga upp. En person avgör.
  if (await energySharingEndNeedsReview(input)) return createEnergySharingEndTask({ ...input, customerId })
  await createCustomerDataTask({
    companyId: input.companyId,
    customerId,
    taskType: Z18_TERMINATION_TASK_TYPE,
    priority: 'high',
    requirePersisted: true,
    matchDescription: true,
    actorUserId: input.actorUserId,
    description: `Kundavtalet har avslutats. Sänd Z18V för tillståndet ${input.permissionId ?? '(okänt)'} så snart som möjligt (P 26.A r4 s. 31): registrera orsak (B80 när avtalet har upphört, B79 när kunden har återkallat) och tid i underlaget och sänd uppsägningen.`,
  })
}
