// r4456: NY.33
import { expect, it, vi } from 'vitest'
import { createEdielTgtRunFromTemplateAction as start } from '@/app/admin/ediel/actions.part-2'

const create = vi.hoisted(() => vi.fn(async () => { throw new Error('test_run_insert') }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'handlaggare' }) }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => {} }))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: async () => ({ companyId: 'kund-a' }) }))
vi.mock('@/lib/ediel/systemTestSettings', () => ({
  getEdielSystemTestSettings: async () => null, getEdielSystemTestRuntimeContext: async () => ({}),
}))
vi.mock('@/lib/ediel/db', () => ({ createEdielTestRun: create }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url) }, unstable_rethrow: vi.fn() }))

it.each(['9.1.1', '9.2.1'])('%s stoppar start före lagring när intyg saknas', async testCaseCode => {
  create.mockClear()
  const form = new FormData()
  for (const [key, value] of Object.entries({ testCaseCode, testSuite: 'PRODAT', roleCode: 'esco' })) form.set(key, value)
  await expect(start(form)).rejects.toThrow('startStatus=setup_required')
  expect(create).not.toHaveBeenCalled()
  form.set('testSetup', testCaseCode)
  form.set('testEvidence', 'TEST-31')
  await expect(start(form)).rejects.toThrow('test_run_insert')
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'kund-a', testCaseCode, notes: expect.stringContaining('TEST-31') }))
})
