// r4456: NY.12, Z03L
import { expect, it, vi } from 'vitest'
import { createFakeSupabase, type Row } from './helpers/supabaseMock'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import { applyCanonicalInboundAckStatusUpdate } from '@/lib/inbound-mail/canonicalInboundAckStatusUpdater'

const io = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))

// The envelope has already been matched by the inbound transport. Only the table store
// and latest-send RPC are local ports. The real task factory must write the customer task.
const companies = ['principal-a', 'principal-b', 'gridex']
const raw = "UNA:+.? 'UNB+UNOC:3+54321:14+12345:14+260927:1200+I++23-DDQ-PRODAT'UNH+1+APERAK:D:96A:UN:E2SE6A'BGM+++27'RFF+ACW:D'ERC+42::260'FTX+AAO++314::260+Felaktigt Sekvensnummer 4'UNT+6+1'UNZ+1+I'"

const awaiting = ['draft', 'prepared', 'queued', 'submitted', 'manual_followup_required']
const settled = ['accepted', 'completed', 'cancellation_requested', 'cancellation_sent', 'cancelled_before_start', 'failed']
it.each([...companies.map(company => [company, 'submitted', null] as const), ...awaiting.map(status => ['gridex', status, null] as const),
  ...settled.map(status => ['gridex', status, null] as const), ['gridex', 'manual_followup_required', '2027-03-01'] as const,
])('records the grid owner rejection and a single urgent task only for %s when the switch is %s (confirmed %s)', async (companyId, status, confirmed) => {
  const kept = Boolean(confirmed) || !awaiting.includes(status)
  const customerId = companyId + '-customer'
  const tables: Record<string, Row[]> = {
    customer_operation_tasks: [], ediel_message_events: [],
    // Equal synthetic keys make a forgotten company filter observable.
    supplier_switch_requests: companies.map(company_id => ({ id: 'switch', company_id, status, confirmed_start_date: confirmed, failed_at: null, prodat_variant: 'L' })),
    ediel_messages: companies.map(company_id => ({ id: 'original', company_id, direction: 'outbound',
      message_family: 'PRODAT', message_code: 'Z03', outbound_request_id: 'outbound', external_reference: 'D' })),
  }
  const db = createFakeSupabase({ tables }).client
  io.from.mockImplementation((table: string) => {
    const query = db.from(table)
    return Object.assign(query, { contains: (field: string, value: Row) => query.in('id', tables[table]
      .filter(row => Object.entries(value).every(([key, target]) => (row[field] as Row)?.[key] === target))
      .map(row => row.id)) })
  })
  io.rpc.mockReset().mockResolvedValueOnce({ data: 'applied', error: null })
  const result = await applyCanonicalInboundAckStatusUpdate({
    companyId, environment: 'production', parsed: parseEdifactPayload(raw), inboundEmailMessageId: 'reply',
    outboundMatch: { status: 'matched', entityType: 'outbound_request', entityId: 'outbound', confidence: 1, reasons: [],
      correlatedOutboundMessageId: 'original', candidates: [{ id: 'outbound', company_id: companyId, customer_id: customerId,
        source_type: 'supplier_switch_request', source_id: 'switch' }] },
    meteringPointMatch: { status: 'missing', entityType: null, entityId: null, confidence: 0, reasons: [], candidates: [] },
  })
  expect(io.rpc).toHaveBeenCalledWith('gridex_apply_negative_ack_to_latest_send_v1', expect.objectContaining({
    p_company_id: companyId, p_outbound_request_id: 'outbound', p_outbound_message_id: 'original', p_status: 'application_rejected',
  }))
  expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'negative_aperak', inboundEdielMessageId: expect.any(String) })
  expect(tables.customer_operation_tasks).toMatchObject([{ company_id: companyId, customer_id: customerId, status: 'open',
    task_type: 'ediel_negative_aperak', priority: 'urgent', metadata: { inboundEdielMessageId: result.inboundEdielMessageId } }])
  expect(tables.customer_operation_tasks[0].description).toMatch(kept ? /ändras inte/ : /kontrollera ordningen i meddelandet/)
  expect(tables.customer_operation_tasks[0].description).not.toMatch(/BGM|APERAK|PRODAT|ERC/)
  for (const row of tables.supplier_switch_requests) {
    expect(row.status).toBe(row.company_id === companyId && !kept ? 'rejected' : status)
    if (kept) expect(row.failed_at).toBeNull()
  }
  for (const row of tables.ediel_messages.filter(row => row.direction === 'outbound')) {
    expect(row.ack_outcome).toBe(row.company_id === companyId ? 'negative' : undefined)
  }
})

import { supplierReplyForOperator } from '@/lib/customer-operations/supplierReplyForOperator'
it.each(companies)('visar avtalsinformation utan fri text för handläggaren i %s', () => {
  const values = [{code:'current_supplier_binding_period',message:'secret'}, {code:'current_supplier_termination_fee'}]
  expect(supplierReplyForOperator(values)).toMatch(/bindningstid.*brytavgift.*stoppar inte/)
  expect(supplierReplyForOperator(values)).not.toContain('secret')
  expect(supplierReplyForOperator([{code:'unknown',message:'secret'}])).not.toContain('secret')
})
