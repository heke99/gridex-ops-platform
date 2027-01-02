import { afterEach, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readE66ImportProgress } from '@/lib/ediel/operations/e66ImportProgress'
import { getEdielAutomationDashboard } from '@/lib/ediel/operations/automationDashboard'
import { lookupRegistryCertificates } from '@/lib/actor-registry/lookupRegistryCertificates'

const io = vi.hoisted(() => ({ rpc: vi.fn(), refresh: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/ediel/certificates/actorCertificateRefresh', () => ({ refreshCertificatesForActor: io.refresh }))
const db = { rpc: io.rpc } as unknown as SupabaseClient
const a = '00000000-0000-4000-8000-000000000001'
const b = '00000000-0000-4000-8000-000000000002'
const at = '2027-01-15T12:00:00Z'
const alarm = () => vi.spyOn(console, 'error').mockImplementation(() => undefined)
const reply = (data: unknown) => io.rpc.mockResolvedValue({ data, error: null })

afterEach(() => {
  vi.restoreAllMocks()
  io.rpc.mockReset()
  io.refresh.mockReset()
})

it('visar bara rätt bolag och rätt begäran i importlistan, utan personuppgifter i larmet', async () => {
  const log = alarm()
  const valid = { company_id: a, request_id: b, customer_id: a, customer_label: 'Åsa', started_at: at, environment: 'test', retry_required: false }
  reply([{ ...valid, company_id: b }, valid, { ...valid, started_at: 'fel' }, null])
  expect(await readE66ImportProgress(db, a)).toEqual([valid])
  reply([{ ...valid, request_id: a }, valid])
  expect(await readE66ImportProgress(db, a, b)).toEqual([valid])
  expect(log.mock.calls).toEqual([
    ['gridex_list_rows_rejected', { list: 'ediel_e66_staff_import_progress', rejected: 3, total: 4 }],
    ['gridex_list_rows_rejected', { list: 'ediel_e66_staff_import_progress', rejected: 1, total: 2 }],
  ])
  reply([valid, null, null])
  await expect(readE66ImportProgress(db, a, b)).rejects.toThrow('e66_staff_import_progress_invalid_response')
})

it('behåller giltiga frister och skiljer saknad historik från noll överträdelser', async () => {
  const log = alarm()
  const valid = { timer_id: a, ediel_message_id: b, timer_type: 'CONTRL', status: 'resolved', due_at: at, evidence: 'late_contrl' }
  const history = async () => (await getEdielAutomationDashboard({ companyId: a, includeClosedSlaHistory: true })).closedSlaHistory
  reply([{ ...valid, evidence: 'unknown' }, valid])
  expect(await history()).toEqual([valid])
  expect(log).toHaveBeenCalledWith('gridex_list_rows_rejected', { list: 'ediel_closed_sla_history', rejected: 1, total: 2 })
  reply([{ ...valid, timer_id: '123456' }])
  expect(await history()).toBeNull()
  reply([])
  expect(await history()).toEqual([])
  reply(Array(13).fill(valid))
  expect(await history()).toBeNull()
})

it('hoppar över ett sexsiffrigt Ediel-id utan att söka för fel aktör eller kringgå svarsgränsen', async () => {
  const log = alarm()
  const valid = { actor_id: a, ediel_id: '12345' }
  const invalid = { actor_id: b, ediel_id: '123456' }
  io.refresh.mockResolvedValue({ valid: 1 })
  reply([invalid, valid])
  expect(await lookupRegistryCertificates()).toEqual({ searched: 1, found: 1 })
  expect(io.refresh.mock.calls).toEqual([[{ actorId: a, triggeredBy: 'certificate_refresh' }]])
  expect(log.mock.calls).toEqual([['gridex_list_rows_rejected', { list: 'ediel_registry_certificate_candidates', rejected: 1, total: 2 }]])
  reply([invalid, invalid, valid])
  await expect(lookupRegistryCertificates()).rejects.toThrow()
  expect(io.refresh).toHaveBeenCalledTimes(1)
})
