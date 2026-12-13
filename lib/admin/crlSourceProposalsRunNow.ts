import 'server-only'
import { runCrlSourceProposalJob, supabaseCrlSourceProposalPort, type CrlSourceProposalJobResult } from '@/lib/ediel/security/crlSourceProposals'
import { configuredCrlAllowedHosts } from '@/lib/ediel/security/crl/crlRefresh'
import { logAdminActionAndUsage } from '@/lib/audit/actionLogger'

type Port = ReturnType<typeof supabaseCrlSourceProposalPort>

/** Narrows the platform proposal port to one company: only that company's trust editions are planned
 * and a plan for any other company is refused before the propose RPC. */
export function companyScopedCrlSourceProposalPort(port: Port, companyId: string): Port {
  return {
    listCertificates: (companyIds) => {
      if (companyIds.some(id => id !== companyId)) throw new Error('crl_run_now_company_scope_violation')
      return port.listCertificates(companyIds)
    },
    listEditions: async () => (await port.listEditions()).filter(edition => edition.companyId === companyId),
    propose: (plan) => {
      if (plan.companyId !== companyId) throw new Error('crl_run_now_company_scope_violation')
      return port.propose(plan)
    },
  }
}

type Deps = {
  port?: Port
  allowedHosts?: readonly string[]
  runJob?: typeof runCrlSourceProposalJob
  audit?: typeof logAdminActionAndUsage
}

/** Runs the scheduled CRL source proposal job now, for the caller's company only. Proposals are still
 * authored by the system actor, so the person who starts the run can still be the four-eyes approver. */
export async function runCrlSourceProposalsForCompany(input: { companyId: string; actorUserId: string }, deps: Deps = {}): Promise<CrlSourceProposalJobResult> {
  if (!input.companyId || !input.actorUserId) throw new Error('crl_run_now_requires_company_and_actor')
  const port = companyScopedCrlSourceProposalPort(deps.port ?? supabaseCrlSourceProposalPort(), input.companyId)
  const result = await (deps.runJob ?? runCrlSourceProposalJob)({ port, allowedHosts: deps.allowedHosts ?? configuredCrlAllowedHosts() })
  await (deps.audit ?? logAdminActionAndUsage)({
    companyId: input.companyId,
    actorUserId: input.actorUserId,
    entityType: 'ediel_crl_source_proposal_job',
    entityId: input.companyId,
    action: 'EDIEL_CRL_SOURCE_PROPOSALS_RUN_NOW',
    label: 'Förslagsjobbet för CRL-källor kördes manuellt',
    newValues: result,
    source: 'admin_ediel_certificate_trust',
  })
  return result
}
