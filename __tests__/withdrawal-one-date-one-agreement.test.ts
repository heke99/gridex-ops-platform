import { expect, it, vi } from 'vitest'
import { assessWithdrawal } from '@/lib/customer-cases/engine'
import { buildAgreementPdfBuffer } from '@/lib/customer-contracts/agreementPdf'
import { createLifecycleDecisionFromCase, pauseOpenSupplierSwitchesForLifecycleBlock, switchLifecycleBlockFromCase } from '@/lib/operations/switchLifecycleBlocks'
import { withdrawalLastDayForDisplay } from '@/lib/time/withdrawalDeadline'

// Fristen slutar på påskdagen och flyttas till tisdagen.
const stored = '2027-03-28T21:59:59.999Z', shown = '2027-03-30'

it('visar samma sista ångerdag i PDF som i mejl, på Mina sidor och i ärendet', () => {
  expect(withdrawalLastDayForDisplay(stored)).toBe(shown)
  const pdf = buildAgreementPdfBuffer({ companyName: 'Prov', customerName: 'Prov', customerNumber: '1', contractNumber: '1', contractName: 'Prov',
    signedAt: '2027-03-14T10:00:00Z', withdrawalDeadline: stored, offerReference: 'x', legalVersions: [] }).toString('latin1')
  expect(pdf).toContain(shown)
  expect(pdf).not.toContain('2027-03-28')
  const work = assessWithdrawal({ caseType: 'withdrawal', isDistanceAgreement: true, agreementCreatedAt: '2027-03-01T10:00:00Z',
    contractDeadlineAt: stored, withdrawalRequestedAt: '2027-03-30T20:00:00Z' })
  expect(withdrawalLastDayForDisplay(work.withdrawalDeadlineAt)).toBe(shown)
  expect(work.withdrawalPossible).toBe(true)
})

it('förlänger fristen bara när ångerinformationen skickades senare, och räknar själv när avtalet saknar frist', () => {
  const base = { caseType: 'withdrawal', isDistanceAgreement: true, agreementCreatedAt: '2027-03-01T10:00:00Z' }
  expect(withdrawalLastDayForDisplay(assessWithdrawal({ ...base, contractDeadlineAt: stored, withdrawalInformationSentAt: '2027-04-05T10:00:00Z' }).withdrawalDeadlineAt)).toBe('2027-04-19')
  expect(withdrawalLastDayForDisplay(assessWithdrawal(base).withdrawalDeadlineAt)).toBe('2027-03-15')
})

const work = { id: 'case', company_id: 'a', customer_id: 'k', customer_contract_id: 'avtal', site_id: 'plats', metering_point_id: 'punkt',
  case_type: 'withdrawal', title: 'Ånger', created_at: '2027-03-01', metadata: {} } as never

it('sparar ångern på avtalet och inte på mätpunkten som andra avtal delar', async () => {
  const insert = vi.fn((_row: Record<string, unknown>) => ({ select: () => ({ single: async () => ({ data: { id: 'beslut' }, error: null }) }) }))
  const read = { select: () => read, eq: () => read, limit: () => read, maybeSingle: async () => ({ data: null, error: null }) }
  const db = { from: () => ({ ...read, insert }) } as never
  await createLifecycleDecisionFromCase(db, work, 'u')
  expect(insert.mock.calls[0][0]).toMatchObject({ scope_type: 'contract', scope_id: 'avtal' })
  await createLifecycleDecisionFromCase(db, { ...(work as object), case_type: 'credit_risk' } as never, 'u')
  expect(insert.mock.calls[1][0]).toMatchObject({ scope_type: 'metering_point', scope_id: 'punkt' })
})

it('lämnar avtalets byten till databasens stopp så att ett sänt byte går att återta', async () => {
  const from = vi.fn()
  await expect(pauseOpenSupplierSwitchesForLifecycleBlock({ from } as never, { block: switchLifecycleBlockFromCase(work)!, actorUserId: 'u' }))
    .resolves.toEqual({ paused: 0, requestIds: [] })
  expect(from).not.toHaveBeenCalled()
})
