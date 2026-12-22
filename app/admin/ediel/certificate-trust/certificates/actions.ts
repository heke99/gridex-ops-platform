'use server'
import { EDIEL_TRUST_ADMIN_REQUIREMENT } from '@/lib/admin/accessModel'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { decideCrlSourceProposal } from '@/lib/ediel/security/crlSourceProposals'
import { runCrlSourceProposalsForCompany } from '@/lib/admin/crlSourceProposalsRunNow'

/** Approve or reject a system-proposed CRL source. The RPC re-checks that the caller is a platform
 * admin, refuses system accounts and the proposer, and writes the audit row. */
export async function decideCrlSourceAction(form: FormData) {
  const guard = await requireAdminActionAccess(EDIEL_TRUST_ADMIN_REQUIREMENT)
  if (!guard.isPlatformAdmin) throw new Error('Endast plattformens superadmin får hantera CRL-källor.')
  if (!guard.companyId) throw new Error('Välj ett bolag där du har behörighet att hantera kommunikation.')
  const decision = String(form.get('decision') ?? '')
  if (decision !== 'approve' && decision !== 'reject') throw new Error('Ogiltigt beslut.')
  await decideCrlSourceProposal({ companyId: guard.companyId, actorUserId: guard.userId, proposalId: String(form.get('proposalId') ?? ''), decision })
  revalidatePath('/admin/ediel/certificate-trust/certificates')
}

/** Run the CRL source proposal job now for the selected company (owner decision 2026-12-13). The job still
 * proposes as the system actor, so four-eyes is unchanged; the run is audited with the caller. */
export async function runCrlSourceProposalsNowAction(): Promise<void> {
  const guard = await requireAdminActionAccess(EDIEL_TRUST_ADMIN_REQUIREMENT)
  if (!guard.isPlatformAdmin) throw new Error('Endast plattformens superadmin får hantera CRL-källor.')
  if (!guard.companyId) throw new Error('Välj ett bolag där du har behörighet att hantera kommunikation.')
  const result = await runCrlSourceProposalsForCompany({ companyId: guard.companyId, actorUserId: guard.userId })
  const path = '/admin/ediel/certificate-trust/certificates'
  revalidatePath(path)
  redirect(`${path}?run=${result.planned}-${result.submitted}-${result.failed}`)
}
