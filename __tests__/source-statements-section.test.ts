import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ load: vi.fn() }))
vi.mock('@/lib/operations/sourceStatements', async (importOriginal) => ({ ...await importOriginal<typeof import('@/lib/operations/sourceStatements')>(), loadSourceStatementOverview: io.load }))
vi.mock('@/app/admin/company-settings/source-statement-actions', () => Object.fromEntries(['decideBalanceRegistryExtractAction', 'decideSourceIssuerAction', 'registerBalanceAgreementAction', 'registerBalanceRegistryExtractAction', 'registerSourceIssuerAction', 'setSourceReviewerAction', 'submitOwnSourceStatementAction', 'withdrawSourceIssuerAction'].map((name) => [name, vi.fn()])))

const empty = { reviewers: [], networks: [], issuers: [], balanceAgreements: [], registryExtracts: [], contracts: [] }
const render = async (more: Record<string, unknown> = {}) => {
  const { default: Section } = await import('@/components/admin/companies/SourceStatementsSection')
  return renderToStaticMarkup(await Section({ companyId: 'company-a', environment: 'production', userId: 'user-a', permissions: [], isPlatformAdmin: false, users: [], ...more } as never))
}

it('says who appoints the reviewer, and offers that only to the platform administrator', async () => {
  io.load.mockResolvedValue(empty)
  const staff = await render()
  expect(staff).toContain('Ingen granskare är utsedd')
  expect(staff).not.toContain('name="grant"')
  expect(await render({ isPlatformAdmin: true })).toContain('name="grant"')
  expect(io.load).toHaveBeenCalledWith('company-a', 'production')
})

it('says so when the sources cannot be read', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.load.mockRejectedValue(new Error('down'))
  expect(await render()).toContain('Underlagen kunde inte läsas')
})

it('says what the grid owner receipt rests on, and who attested it', async () => {
  const issuer = { id: 'i1', purpose: 'network_registry', representativeUserId: null, networkName: 'Nät AB', authorityReference: 'Handling 1', documentName: 'handling.pdf', validFrom: '2027-01-01T00:00:00Z', validTo: '2028-01-01T00:00:00Z',
    registeredBy: 'user-a', approved: true, decidedBy: 'user-b', reason: 'Kontrollerat', networkKeyId: 'k', networkRepresentationId: 'r', withdrawnAt: null }
  io.load.mockResolvedValue({ ...empty, issuers: [issuer] })
  const html = await render({ users: [{ id: 'user-a', name: 'Rut Registrerare' }, { id: 'user-b', name: 'Gry Granskare' }] })
  expect(html).not.toMatch(/nätägaren har signerat|signerat av nätägaren/i)
  expect(html).toContain('Intygat av två personer i bolaget utifrån nätägarens handling: registrerat av Rut Registrerare, godkänt av Gry Granskare')
})

it('warns that approvals end with the reviewer\'s right, before the right is removed', async () => {
  io.load.mockResolvedValue({ ...empty, reviewers: [{ userId: 'user-a', permission: 'ediel.source.review' }] })
  expect(await render({ isPlatformAdmin: true })).toContain('Tas granskarens behörighet bort slutar alla uppgifter som granskaren har godkänt att gälla.')
})

it('shows a waiting replacement while the reviewed customer details still apply', async () => {
  const contract = { contractId: 'c1', contractNumber: '1', customerId: 'k1', customerNumber: '1', startDate: '2027-02-01', gridAreaCode: null, gridOwnerEdielId: null, requestedMethod: 'missing', requestedMethodArtifactId: null, balanceResponsible: 'missing', balanceResponsibleArtifactId: null, customerMasterdata: 'reviewed' }
  io.load.mockResolvedValue({ ...empty, contracts: [{ ...contract, customerMasterdataArtifactId: 'a1' }] })
  const waiting = await render()
  expect(waiting).toContain('En ny uppgift väntar på granskning')
  expect(waiting).toContain('/admin/ediel/contract-originals?artifactId=a1')
  io.load.mockResolvedValue({ ...empty, contracts: [{ ...contract, customerMasterdataArtifactId: null }] })
  expect(await render()).toContain('Den tidigare gäller tills den nya har granskats och godkänts.')
})
