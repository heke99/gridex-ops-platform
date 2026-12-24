// Rättningsplanen steg 8 (miljöspärr för testmeddelanden)
// An inbound original whose row has environment 'test' is only stored and
// acknowledged. The same safely matched PRODAT/UTILTS/CONTRL in production
// writes the business rows; in test not one business table is written.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const BUSINESS_TABLES = ['metering_values', 'supplier_switch_requests', 'customers', 'customer_supply_periods', 'customer_sites',
  'metering_points', 'outbound_requests', 'grid_owner_data_requests', 'billing_underlays', 'metering_permissions']

const io = vi.hoisted(() => ({
  environment: 'test' as string,
  raw: '',
  sourceType: 'supplier_switch_request',
  writes: [] as Array<{ table: string; op: 'insert' | 'update' | 'upsert' | 'delete'; row: unknown }>,
  rpcs: [] as string[],
}))
const COMPANY = '00000000-0000-4000-8000-0000000000a1'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    let op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select'
    let selectedColumns = ''
    const result = () => {
      if (op === 'insert' && table === 'ediel_messages') return { data: { id: 'stored-original' }, error: null }
      if (op === 'insert' && table === 'inbound_ediel_parse_results') return { data: { id: 'parse-1' }, error: null }
      if (op !== 'select') return { data: null, error: null }
      if (table === 'inbound_email_messages') {
        if (selectedColumns === 'id,company_id,environment,received_at') {
          return { data: { id: 'mail-1', company_id: COMPANY, environment: io.environment, received_at: '2026-12-10T10:00:00Z' }, error: null }
        }
        return { data: { id: 'mail-1', company_id: null, environment: io.environment, mailbox_id: 'mb-1', raw_email: null,
          body_text: io.raw, raw_edifact_payload: io.raw, received_at: '2026-12-10T10:00:00Z',
          ediel_mailboxes: { id: 'mb-1', company_id: null, environment: io.environment } }, error: null }
      }
      if (table === 'inbound_email_attachments') return { data: [], error: null }
      if (table === 'outbound_requests') return { data: { status: 'sent' }, error: null }
      return { data: null, error: null }
    }
    const query: Record<string, unknown> = {}
    for (const method of ['eq', 'in', 'order', 'limit', 'not', 'or', 'is', 'neq', 'gte', 'lte', 'filter', 'match']) query[method] = () => query
    query.select = (columns?: string) => { if (op === 'select') selectedColumns = String(columns ?? ''); return query }
    for (const write of ['insert', 'update', 'upsert', 'delete'] as const) {
      query[write] = (row: unknown) => { op = write; io.writes.push({ table, op: write, row }); return query }
    }
    query.maybeSingle = async () => result()
    query.single = async () => result()
    query.then = (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) =>
      Promise.resolve(op === 'select' ? { data: [], error: null } : result()).then(resolve, reject)
    return query
  },
  rpc: async (name: string) => { io.rpcs.push(name); return { data: null, error: null } },
} }))
// A first reception has no stored CONTRL plan. Require the scoped lookup
// before returning an empty history, including in the test environment.
vi.mock('@/lib/supabase/tenantQuery', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/supabase/tenantQuery')>(),
  tenantSelect(companyId: string, table: string) {
    expect(companyId).toBe(COMPANY)
    expect(table).toBe('inbound_ediel_parse_results')
    return {
      eq(column: string, value: string) {
        expect([column, value]).toEqual(['inbound_email_message_id', 'mail-1'])
        return this
      },
      order() { return this },
      async limit(n: number) {
        expect(n).toBe(1)
        return { data: [], error: null }
      },
    }
  },
}))
vi.mock('@/lib/supabase/tenantDb', () => {
  const from = () => {
    const query: Record<string, unknown> = {}
    for (const method of ['update', 'eq', 'is', 'select']) query[method] = () => query
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve)
    query.maybeSingle = async () => ({ data: { company_id: COMPANY }, error: null })
    return query
  }
  return { tenantDb: () => ({ from, unscoped: () => ({ from }) }) }
})
vi.mock('@/lib/ediel/inbound/receptions', () => ({
  InboundReceptionHeldError: class extends Error {},
  readUnattributedTechnicalIntake: async () => null,
  recordInboundReception: async () => ({ classification: 'first_reception', status: 'recorded' }),
  requireFirstReception: () => undefined,
  admitUnattributedTechnicalSource: vi.fn(),
}))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/inbound-mail/inboundTenantResolver', () => ({ resolveTenantForInboundEdiel: async () => ({
  status: 'resolved', companyId: COMPANY, reasons: [], candidates: [COMPANY], evidence: [], shared: null }) }))
vi.mock('@/lib/inbound-mail/inboundTaskFactory', () => ({ createInboundMailTask: vi.fn(async () => null) }))
vi.mock('@/lib/inbound-mail/inboundMatcher', () => ({
  matchOutboundRequestForInbound: async () => ({ status: 'matched', entityType: 'outbound_request', entityId: 'request-1', confidence: 1,
    reasons: [], candidates: [{ id: 'request-1', source_type: io.sourceType, source_id: 'source-1', customer_id: 'customer-1' }] }),
  matchMeteringPointForInbound: async () => ({ status: 'matched', entityType: 'metering_point', entityId: 'point-1', confidence: 1,
    reasons: [], candidates: [{ id: 'point-1', customer_id: 'customer-1', site_id: 'site-1' }] }),
}))
vi.mock('@/lib/inbound-mail/inboundAckTransportGuard', () => ({
  verifyInboundAckTransportCorrelation: async () => ({ status: 'verified', outboundMessageId: 'out-1' }),
  failClosedOutboundMatchForAck: ({ outboundMatch }: { outboundMatch: unknown }) => outboundMatch,
}))
// Birth profiles only add columns to the stored original; they are not under test here.
vi.mock('@/lib/inbound-mail/assignedSupplyBirthProfile', async (importOriginal) => ({ ...(await importOriginal<object>()), resolveAssignedSupplyBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/normalSwitchBirthProfile', async (importOriginal) => ({ ...(await importOriginal<object>()), resolveNormalSwitchBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/customerSourceBirthProfile', async (importOriginal) => ({ ...(await importOriginal<object>()), resolveCustomerSourceBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/customerSourceFgBirthProfile', async (importOriginal) => ({ ...(await importOriginal<object>()), resolveCustomerSourceFgBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/meterChangeSourceBirthProfile', async (importOriginal) => ({ ...(await importOriginal<object>()), resolveMeterChangeSourceBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/supplierDataBirthProfile', async (importOriginal) => ({ ...(await importOriginal<object>()), resolveSupplierDataBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/bilateralSwitchBirthProfile', async (importOriginal) => ({ ...(await importOriginal<object>()), resolveBilateralSwitchBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/rejectedBilateralSwitchBirthProfile', async (importOriginal) => ({ ...(await importOriginal<object>()), resolveRejectedBilateralSwitchBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/rejectedZ04HRequiredFieldBirthProfile', async (importOriginal) => ({ ...(await importOriginal<object>()), resolveRejectedZ04HRequiredFieldBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/supplyEndBirthProfile', async (importOriginal) => ({ ...(await importOriginal<object>()), resolveSupplyEndBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/cancellationBirthProfile', async (importOriginal) => ({ ...(await importOriginal<object>()), resolveCancellationBirthProfile: async () => null }))

import { processInboundEmailMessage } from '@/lib/inbound-mail/edielInboundProcessor'
import { edifactTokenizerStats, resetEdifactTokenizerStats } from '@/lib/ediel/core/edifactTokenizer'
import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'
import { renderContrl2Ediel2 } from '@/lib/ediel/contrlEngine'
import { withActiveInboundServiceRejections } from '@/lib/ediel/core/inboundServiceChecks'

const PRODAT = "UNA:+.? 'UNB+UNOC:3+7350000000001:14+7365560000000:14+261210:1000+GXT0001++23-DDQ-PRODAT++++1'" +
  "UNH+1+PRODAT:D:96B:UN:E2SE6A'BGM+Z04+DOC1+9'DTM+137:202612101000:203'RFF+Z07:REQ1'LIN+1++735999000000000001:::9'CCI++Z13'CAV+Z22'UNT+8+1'UNZ+1+GXT0001'"
const UTILTS = "UNA:+.? 'UNB+UNOC:3+7350000000001:14+7365560000000:14+261210:1000+GXT0002++23-DDQ-E31++++1'" +
  "UNH+1+UTILTS:D:02B:UN:E5SE1A'BGM+E31+DOC2+9'DTM+137:202612101000:203'RFF+ACW:REQ2'UNT+5+1'UNZ+1+GXT0002'"
const CONTRL = "UNA:+.? 'UNB+UNOB:2+7350000000001:14+7365560000000:14+261210:1000+GXT0003++++++1'" +
  "UNH+1+CONTRL:2:2:UN:EDIEL2'UCI+OUT0001+7365560000000:14+7350000000001:14+4'UNT+3+1'UNZ+1+GXT0003'"

function businessWrites() {
  return io.writes.filter(write => BUSINESS_TABLES.includes(write.table))
}

beforeEach(() => {
  io.writes = []
  io.rpcs = []
})

describe.each([
  ['PRODAT Z04', PRODAT, 'supplier_switch_request'],
  ['UTILTS E31', UTILTS, 'grid_owner_data_request'],
])('%s from the shared mailbox', (_name, raw, sourceType) => {
  it('in production the safely matched original writes business rows (the test is sensitive)', async () => {
    io.environment = 'production'; io.raw = raw; io.sourceType = sourceType
    const result = await processInboundEmailMessage({ inboundEmailMessageId: 'mail-1', actorUserId: 'actor-1' })
    expect(result.status).toBe('processed')
    expect(businessWrites().map(write => write.table)).toContain('outbound_requests')
  })

  it('in test it is stored with the gate and acknowledged later, but no business row is written', async () => {
    io.environment = 'test'; io.raw = raw; io.sourceType = sourceType
    const result = await processInboundEmailMessage({ inboundEmailMessageId: 'mail-1', actorUserId: 'actor-1' })
    expect(result).toMatchObject({ status: 'processed', companyId: COMPANY })
    expect(businessWrites()).toEqual([])
    const stored = io.writes.find(write => write.table === 'ediel_messages' && write.op === 'insert')?.row as Record<string, unknown>
    expect(stored).toMatchObject({ environment: 'test', validation_report: expect.objectContaining({
      inboundEnvironmentGate: { businessEffects: 'suppressed', reason: 'test_environment_store_and_acknowledge_only', environment: 'test' } }) })
    const mail = io.writes.filter(write => write.table === 'inbound_email_messages' && write.op === 'update').at(-1)?.row
    expect(mail).toMatchObject({ processing_status: 'processed', match_status: 'test_environment_stored' })
  })
})

describe('a received CONTRL in the test environment', () => {
  it('is stored but never applied to the outbound request or its source', async () => {
    io.environment = 'test'; io.raw = CONTRL; io.sourceType = 'supplier_switch_request'
    const result = await processInboundEmailMessage({ inboundEmailMessageId: 'mail-1', actorUserId: 'actor-1' })
    expect(result.status).toBe('processed')
    expect(businessWrites()).toEqual([])
    expect(io.rpcs.filter(name => /apply_(negative|positive)_ack/.test(name))).toEqual([])
    const stored = io.writes.find(write => write.table === 'ediel_messages' && write.op === 'insert')?.row as Record<string, unknown>
    expect(stored).toMatchObject({ message_family: 'CONTRL', validation_report: expect.objectContaining({
      inboundEnvironmentGate: expect.objectContaining({ businessEffects: 'suppressed' }) }) })
  })
})

// ParsedInterchange (steg 8, "Tolka en gång"): one tokenization of the received
// interchange in the TS inbound chain. `requests` counts every tokenize call for
// that exact text; before the memo each request was its own tokenization.
describe('one tokenization per received interchange', () => {
  it.each([['PRODAT Z04', PRODAT], ['UTILTS E31', UTILTS]])('%s through S1 and the S2 technical receipt', async (name, raw) => {
    io.environment = 'production'; io.raw = raw; io.sourceType = 'supplier_switch_request'
    resetEdifactTokenizerStats({ recordInputs: true })
    await processInboundEmailMessage({ inboundEmailMessageId: 'mail-1', actorUserId: 'actor-1' })
    const s1 = edifactTokenizerStats(raw)
    // S2: selected syntax for the technical receipt, the runtime syntax and the CONTRL render.
    const row = { raw_payload: raw, message_family: 'PRODAT', message_code: 'Z04', status: 'received', syntax_check_status: 'not_checked',
      validation_report: {}, failure_reason: null } as unknown as Parameters<typeof validateEdifactSyntax>[0]
    withActiveInboundServiceRejections(validateEdifactSyntax(row), raw)
    validateEdifactSyntax(row)
    renderContrl2Ediel2({ source: { rawPayload: raw }, outcome: 'positive' })
    const total = edifactTokenizerStats(raw)
    console.info(`[s8-tokenization] ${name}: S1 requests=${s1.requests} tokenizations=${s1.tokenizations}; S1+S2 requests=${total.requests} tokenizations=${total.tokenizations}`)
    expect(total.tokenizations).toBe(1)
    expect(total.requests).toBeGreaterThan(10)
    resetEdifactTokenizerStats()
  })
})
