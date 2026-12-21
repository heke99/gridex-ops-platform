// R44.3 R13. Two distinct runs share a company, case and calendar window.
import { beforeEach, expect, it, vi } from 'vitest'
import type { EdielMessageRow, EdielTestRunRow } from '@/lib/ediel/types'
import { evaluateRunOverview, hasVerifiedPass } from '@/lib/ediel/testing/tgtRegistry'
import { msg } from './fixtures/prodat-prior-flow'

const db = vi.hoisted(() => ({ byIds: vi.fn(), tenant: vi.fn(), ids: vi.fn(), page: vi.fn() }))
const readers = { tenantDb: db.tenant, listEdielMessagesByIds: db.byIds }

const original = msg('Z14', 'Z96')
const company = original.company_id!
const run = { id: 'one', company_id: company, test_suite: 'PRODAT', role_code: 'esco',
  test_case_code: 'E6', status: 'running', created_at: '2026-09-01T00:00:00Z' } as EdielTestRunRow
const other = { ...run, id: 'two' }
const rows = [original, ...(['CONTRL', 'APERAK'] as const).map(family => ({
  ...original, id: family, direction: 'outbound', status: 'sent', message_family: family, message_code: family,
  sender_ediel_id: original.receiver_ediel_id, receiver_ediel_id: original.sender_ediel_id,
  related_message_id: original.id, ack_outcome: family === 'CONTRL' ? 'positive' : 'negative',
} as EdielMessageRow))]
const links = rows.map(row => ({ company_id: company, test_run_id: run.id, ediel_message_id: row.id }))

beforeEach(() => {
  vi.resetAllMocks()
  db.tenant.mockReturnValue({ from: () => ({ select: () => ({ in: db.ids }) }) })
  db.ids.mockReturnValue({ order: () => ({ range: db.page }) })
  db.page.mockResolvedValue({ data: links, error: null })
  db.byIds.mockResolvedValue(rows)
})

it('assigns the full E6 exchange only to its own run and omits other companies', async () => {
  const overview = await evaluateRunOverview(company, [run, other, { ...other, id: 'foreign', company_id: 'foreign' }], rows, readers)
  expect(overview.get('one')?.computedStatus).toBe('passed')
  expect(overview.get('two')?.computedStatus).not.toBe('passed')
  expect(overview.has('foreign')).toBe(false)
  expect(db.tenant).toHaveBeenCalledWith(company)
  expect(db.ids).toHaveBeenCalledWith('test_run_id', ['one', 'two'])
  expect(db.byIds).not.toHaveBeenCalled()
})

it('rehydrates linked messages outside the recent history in the selected tenant', async () => {
  const overview = await evaluateRunOverview(company, [run], [], readers)
  expect(overview.get(run.id)?.computedStatus).toBe('passed')
  expect(db.byIds).toHaveBeenCalledWith(rows.map(row => row.id), { companyId: company })
})

it('ignores malformed foreign links and fails closed on link lookup error', async () => {
  db.page.mockResolvedValueOnce({ data: links.map(link => ({ ...link, company_id: 'foreign' })), error: null })
  expect((await evaluateRunOverview(company, [run], rows, readers)).get(run.id)?.computedStatus).not.toBe('passed')
  db.page.mockResolvedValueOnce({ data: links, error: new Error('offline') })
  await expect(evaluateRunOverview(company, [run], rows, readers)).rejects.toThrow()
})

it('does not fetch unscoped evidence', async () => {
  expect((await evaluateRunOverview(null, [run], rows, readers)).size).toBe(0)
  expect(db.tenant).not.toHaveBeenCalled()
})

it('retains a historical PRODAT pass without presenting it as verified for an empty run', async () => {
  const historical = { ...other, status: 'passed' as const }
  const overview = await evaluateRunOverview(company, [run, historical], rows, readers)
  expect(hasVerifiedPass(historical, overview)).toBe(false)
  expect(hasVerifiedPass(historical)).toBe(false)
  expect(overview.get(historical.id)?.testRun.status).toBe('passed')
  expect(hasVerifiedPass(run, overview)).toBe(true)
})
