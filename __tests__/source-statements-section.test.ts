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
