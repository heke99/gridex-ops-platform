'use server'
import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { decideCrlSourceProposal } from '@/lib/ediel/security/crlSourceProposals'

/** Approve or reject a system-proposed CRL source. The RPC re-checks communication.write for this
 * company, refuses system accounts and the proposer, and writes the audit row. */
export async function decideCrlSourceAction(form: FormData) {
  const guard = await requireAdminActionAccess({ allOf: ['communication.write'] })
  if (!guard.companyId) throw new Error('Välj ett bolag där du har behörighet att hantera kommunikation.')
  const decision = String(form.get('decision') ?? '')
  if (decision !== 'approve' && decision !== 'reject') throw new Error('Ogiltigt beslut.')
  await decideCrlSourceProposal({ companyId: guard.companyId, actorUserId: guard.userId, proposalId: String(form.get('proposalId') ?? ''), decision })
  revalidatePath('/admin/ediel/certificate-trust/certificates')
}
