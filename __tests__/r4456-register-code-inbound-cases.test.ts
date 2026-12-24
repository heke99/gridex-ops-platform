// r4456: NY.31
import { beforeEach, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { approveEdielInboundCase, createOrUpdateInboundProdatCase, getEdielInboundCaseForMessage } from '@/lib/ediel/inboundCases'
import { characteristic, common, line, qty, raw, type Parts } from './fixtures/prodat-register'
import { head } from './fixtures/prodat-identity'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  cases: [] as Row[], messages: [] as EdielMessageRow[], graph: vi.fn(), actor: vi.fn(), event: vi.fn(),
  structural: vi.fn(), final: vi.fn(), ack: vi.fn(),
}))
// Keep EDIFACT parsing and case transitions real. Stub storage and the separately tested graph and structural writers.
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  const filters: ((row: Row) => boolean)[] = []
  let patch: Row | undefined
  let inserted: Row | undefined
  const read = () => {
    const row = inserted ?? (table === 'ediel_inbound_cases' ? io.cases.find(item => filters.every(filter => filter(item))) : undefined)
    if (row && patch) Object.assign(row, patch)
    return { data: row ? structuredClone(row) : null, error: null }
  }
  const query = {
    select: () => query, limit: () => query, or: () => query, in: () => query, is: () => query,
    eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query },
    insert: (row: Row) => {
      if (table === 'ediel_inbound_cases') {
        inserted = { id: 'case-' + io.cases.length, updated_at: '2026-01-01', ...row }
        io.cases.push(inserted)
      }
      return query
    },
    update: (row: Row) => { patch = row; return query },
    maybeSingle: async () => read(), single: async () => read(),
    then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
  }
  return query
} } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: async (id: string) => io.messages.find(m => m.id === id) ?? null,
  createEdielMessageEvent: io.event, linkEdielMessage: vi.fn() }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: io.actor }))
vi.mock('@/lib/ediel/production/productionReceipt', () => ({ receiveProductionAfterApproval: vi.fn() }))
vi.mock('@/lib/grid-owners/platformGridOwnerResolver', () => ({ selectTenantGridOwnerIdForGridArea: async () => null }))
vi.mock('@/lib/customers/canonicalOnboarding', async original => ({
  ...await original<Record<string, unknown>>(), onboardCustomerGraph: io.graph,
}))
vi.mock('@/lib/ediel/safeApplyReview', () => ({ approveSafeMasterdataChanges: io.structural }))
vi.mock('@/lib/ediel/flows/receivedProdatStructuralAcks', () => ({ createReceivedProdatStructuralAcks: io.ack }))
vi.mock('@/lib/ediel/core/receivedProdatFinalResponsePlan', () => ({ readReceivedProdatFinalResponsePlan: io.final }))

const id = (n: number) => '22700000-0000-4000-8000-' + String(n).padStart(12, '0')
const point = '735999100000000016'
const tenant = (n: number) => ({ companyId: id(n), actorUserId: id(n + 10) })
const documented = { note: 'Kontroll med nätägaren, ärende 549', registerMeanings: { '999': 'Lokal mätserie' } }
const blocked = 'PRODAT_REGISTER_INVESTIGATION_REQUIRED'
beforeEach(() => {
  vi.clearAllMocks()
  io.messages = []
  io.cases = []
  io.graph.mockResolvedValue({ ok: true, operation_id: id(80), customer_id: id(81), site_id: id(82), metering_point_id: id(83) })
  io.actor.mockImplementation(async ({ companyId, actorUserId }) => {
    if (![1, 2, 3].some(n => companyId === tenant(n).companyId && actorUserId === tenant(n).actorUserId)) throw Error('ediel_tenant_actor_forbidden')
  })
})

async function stage(code?: string, n = 1, second?: string) {
  const parts: Parts[] = [...head(), line('1', point, second ? '1' : undefined, '9'), qty('10'),
    ...common('1', 'Testkund'), ...characteristic('Z14', 'L917', 3)]
  if (code) parts.push(...characteristic('Z16', code, 3))
  if (second) parts.push(line('2', point, '2', '9'), qty('15'), ...characteristic('Z16', second, 3))
  const message = { id: id(n + 30), company_id: id(n), message_code: 'Z04', message_family: 'PRODAT',
    message_standard: 'edifact', environment: 'test', direction: 'inbound', parsed_payload: {}, raw_payload: raw(parts) } as EdielMessageRow
  io.messages.push(message)
  const row = await createOrUpdateInboundProdatCase({ actorUserId: tenant(n).actorUserId, message })
  expect(row?.status).toBe('pending_review')
  return { ...tenant(n), caseId: row!.id }
}

it('lagrar bedömningen för varje räkneverk och hämtar om den ur originalet på äldre ärenden', async () => {
  const input = await stage('901', 1, '999')
  const rows = [{ objectId: point, code: '901', status: 'known' }, { objectId: point, code: '999', status: 'unknown' }]
  expect(io.cases[0].proposed_action).toMatchObject({ registerCodeReview: rows })
  io.cases[0].proposed_action = {}
  expect((await getEdielInboundCaseForMessage(input.companyId, io.messages[0].id))?.proposed_action).toMatchObject({ registerCodeReview: rows })
  await expect(approveEdielInboundCase(input)).rejects.toThrow(blocked)
  expect(io.graph).not.toHaveBeenCalled()
})

it.each(['901', undefined])('godkänner kvart utan utredning för %s', async code => {
  const input = await stage(code)
  expect(io.messages[0].raw_payload).toContain('DTM+354:15:806')
  expect((await approveEdielInboundCase(input)).status).toBe('applied')
  expect(io.graph).toHaveBeenCalledTimes(1)
})

it.each(['999', '632', '633', '00201'])('utreder %s före första skrivning och godtar inte enbart en anteckning', async code => {
  const input = await stage(code)
  io.cases[0].proposed_action = {}
  io.cases[0].parsed_metering_point = { ...(io.cases[0].parsed_metering_point as Row), registers: [] }
  await expect(approveEdielInboundCase(input)).rejects.toThrow(blocked)
  await expect(approveEdielInboundCase({ ...input, note: documented.note })).rejects.toThrow(blocked)
  expect(io.cases[0].status).toBe('pending_review')
  expect(io.graph).not.toHaveBeenCalled()
})

it('isolerar utredning, ursprung och handläggare mellan tre bolag med samma kod och mätpunkt', async () => {
  const a = await stage('999'), b = await stage('999', 2), c = await stage('999', 3)
  await expect(approveEdielInboundCase({ ...a, ...documented, companyId: b.companyId })).rejects.toThrow('TENANT_CONTEXT_MISMATCH')
  await expect(approveEdielInboundCase({ ...a, ...documented, actorUserId: b.actorUserId })).rejects.toThrow('ediel_tenant_actor_forbidden')
  const saved = await approveEdielInboundCase({ ...b, ...documented })
  expect(saved.review_decision).toMatchObject({ registerCodeInvestigations: [{
    actorUserId: b.actorUserId, reviewedAt: expect.any(String), code: '999', objectId: point,
    reason: documented.note, meaning: documented.registerMeanings['999'],
  }] })
  for (const other of [a, c]) await expect(approveEdielInboundCase(other)).rejects.toThrow(blocked)
  expect(io.graph).toHaveBeenCalledTimes(1)
  expect(await createOrUpdateInboundProdatCase({ actorUserId: b.actorUserId, message: io.messages[1] })).toEqual(saved)
})

it('sparar endast originalets register när en äldre kopia på ärendet avviker', async () => {
  const input = await stage('901')
  io.cases[0].proposed_action = { objects: [{ registers: [{ meterTimeFrame: '999' }] }] }
  io.cases[0].parsed_metering_point = { ...(io.cases[0].parsed_metering_point as Row), registers: [{ meterTimeFrame: '999' }] }
  await approveEdielInboundCase(input)
  expect(io.graph.mock.calls[0][0].application.payload_snapshot).toMatchObject({
    prodatRegisters: [{ meterTimeFrame: '901' }], prodatObjects: [{ registers: [{ meterTimeFrame: '901' }] }],
  })
})

it('sparar inte ett register när mottaget original saknas', async () => {
  const input = await stage('999')
  io.messages = []
  await expect(approveEdielInboundCase({ ...input, ...documented })).rejects.toThrow('PRODAT_OBJECT_APPLICATION_SOURCE_REQUIRED')
  expect(io.graph).not.toHaveBeenCalled()
})

it.each(['632', '633'])('kräver ett uttryckligt val mellan de två betydelserna för %s', async code => {
  const input = await stage(code)
  const { registerCodeReview } = io.cases[0].proposed_action as {registerCodeReview: {choices: string[]}[]}
  const { choices } = registerCodeReview[0]
  expect(choices).toHaveLength(2)
  await expect(approveEdielInboundCase({ ...input, note: documented.note, registerMeanings: { [code]: 'annat' } })).rejects.toThrow(blocked)
  const result = await approveEdielInboundCase({ ...input, note: documented.note, registerMeanings: { [code]: choices[1] } })
  expect(result.review_decision).toMatchObject({ registerCodeInvestigations: [{
    actorUserId: input.actorUserId, code, meaning: choices[1], reason: documented.note,
  }] })
})

it.each(['Z06','Z10'])('bevarar tidigare utredningar och skickar endast vald omfattning vidare för %s', async code => {
  const input = await stage('999')
  io.messages[0].message_code = code
  io.cases[0].message_code = code
  const previous = { objectId: 'earlier', actorUserId: id(15), reviewedAt: '2026-01-03T08:00:00Z' }
  const entry = { code: '999', objectId: point, actorUserId: input.actorUserId, meaning: documented.registerMeanings['999'] }
  io.cases[0].review_decision = { registerCodeInvestigations: [previous] }
  io.structural.mockResolvedValue({ appliedCount: 1, skippedCount: 0, registerCodeInvestigations: [entry] })
  io.final.mockResolvedValue({ plans: [{ objectLineIndices: [7] }], totalObjectCount: 2 })
  io.ack.mockResolvedValue(['ack'])
  const result = await approveEdielInboundCase({ ...input, ...documented, structuralObjectLineIndices: [7] })
  expect(io.structural).toHaveBeenCalledWith({ actorUserId: input.actorUserId, edielMessageId: io.messages[0].id,
    objectLineIndices: [7], ...documented })
  expect(result.status).toBe('pending_review')
  expect(result.review_decision?.registerCodeInvestigations).toEqual([previous, entry])
  expect(io.graph).not.toHaveBeenCalled()
})

it('kräver en sparad händelse i samma bolag före kundändringen', async () => {
  const input = await stage('999')
  io.event.mockClear()
  io.event.mockRejectedValueOnce(Error('write failed'))
  await expect(approveEdielInboundCase({ ...input, ...documented })).rejects.toThrow('write failed')
  expect(io.actor).toHaveBeenCalledWith({ companyId: input.companyId, actorUserId: input.actorUserId, permission: 'communication.write' })
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ eventCompanyId: input.companyId,
    edielMessageId: io.messages[0].id, actorUserId: input.actorUserId, eventType: 'manual_note',
    payload: { registerCodeInvestigations: [expect.objectContaining({ code: '999', reason: documented.note })] } }))
  expect(io.graph).not.toHaveBeenCalled()
})
