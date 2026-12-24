// r4456: SV.02
// Ett svar med fel eller tomt fält 311 bekräftar ingen begäran, och bara de två kända spärrarna blir ett ärende.
// Deklarerade portar: tabeller i minnet, tenant-aktör, mottagning, dubblettuppslag och databasens kommando.
import { beforeEach, expect, it, vi } from 'vitest'

const port = vi.hoisted(() => ({ updates: [] as string[], tasks: [] as Array<Record<string, unknown>>, birthError: null as Error | null }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async () => ({ data: 1, error: null }), from: (table: string) => {
  const q: Record<string, unknown> = {}
  const row = () => ({ data: table === 'inbound_email_messages' ? { id: 'mail', company_id: 'company', environment: 'test', received_at: '2027-01-11T10:00:00Z' } : { id: `${table}-1` }, error: null })
  for (const name of ['select', 'limit', 'order', 'eq', 'is', 'in', 'not', 'insert', 'upsert']) q[name] = () => q
  return Object.assign(q, { update: () => { port.updates.push(table); return q }, maybeSingle: async () => row(), single: async () => row(), then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok) })
} } }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/ediel/inbound/receptions', () => ({ recordInboundReception: async () => ({ first: true }), requireFirstReception: () => undefined }))
vi.mock('@/lib/ediel/core/dedupe', async original => ({ ...(await original<object>()), findInboundDuplicateByCanonicalIdentity: async () => null }))
vi.mock('@/lib/inbound-mail/permissionReportingBirthProfile', () => ({ resolvePermissionReportingBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/normalSwitchBirthProfile', () => ({ resolveNormalSwitchBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/inboundTaskFactory', () => ({ createInboundMailTask: async (task: Record<string, unknown>) => { port.tasks.push(task) } }))
vi.mock('@/lib/inbound-mail/prodatAssignedHeaderRejectionIntake', async original => ({ ...(await original<object>()),
  createAssignedProdatHeaderNegativeSource: async () => { if (port.birthError) throw port.birthError; return 'negative' } }))

import { applySafeInboundStatusUpdate } from '@/lib/inbound-mail/inboundStatusUpdater'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import { prodat, file } from './helpers/sharedAddressStack'

const DDQ = '23-DDQ-PRODAT'
const receive = (application: string, reason = 'Z22') => applySafeInboundStatusUpdate({ companyId: 'company', environment: 'test', actorUserId: 'actor', parseResultId: 'parse', inboundEmailMessageId: 'mail',
  parsed: parseEdifactPayload(file([prodat('1', '33333').replace('CAV+Z22', 'CAV+' + reason)]).replace(`++${DDQ}'`, application ? `++${application}'` : "'")),
  outboundMatch: { status: 'matched', entityType: 'outbound_request', entityId: 'request', reasons: [], candidates: [] } as never,
  meteringPointMatch: { status: 'missing', entityId: null, reasons: [], candidates: [] } as never })
beforeEach(() => { port.updates = []; port.tasks = []; port.birthError = null })

it('rätt fält 311 bekräftar begäran som förut', async () => {
  await receive(DDQ)
  expect(port.updates).toContain('outbound_requests')
  expect(port.tasks).toEqual([])
})

it.each([['tomt', ''], ['fel', '23-DGI-PRODAT']])('%s fält 311 bekräftar ingen begäran', async (_name, application) => {
  await receive(application)
  expect(port.updates).not.toContain('outbound_requests')
  expect(port.tasks).toEqual([])
})

it.each(['assigned_prodat_negative_311_supplier_process_required', 'assigned_prodat_negative_original_guide_required'])('%s blir ett ärende i bolaget och bekräftar ingen begäran', async message => {
  port.birthError = new Error(message)
  await receive('')
  expect(port.updates).not.toContain('outbound_requests')
  expect(port.tasks).toEqual([expect.objectContaining({ companyId: 'company', taskType: 'ediel_prodat_311_unanswered' })])
})

it('ett annat fel stoppar mottagningen och döljs inte', async () => {
  port.birthError = new Error('assigned_prodat_negative_scope_required')
  await expect(receive('')).rejects.toThrow('assigned_prodat_negative_scope_required')
  expect(port.tasks).toEqual([])
})

// r4456: 13.2b
it.each(['', '23-DGI-PRODAT'])('Z04A med fel i 311 (%s) lämnar matchad begäran orörd', async application => {
  await receive(application, 'Z26')
  expect(port.updates).not.toContain('outbound_requests')
})
