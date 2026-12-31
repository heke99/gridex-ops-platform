// finding: OPS-1711-75
// The signature history reads each request's communication and queue status on
// every page load, so a sent and a failed dispatch are shown differently.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, counts: true }))
// No customer in this file is protected; that answer comes from the database (ediel-r443-protected-read-mask).
vi.mock('@/lib/customers/protectedIdentity', () => ({
  protectedCustomerAccess: async () => 'none', protectedExportAccess: async () => 'none', isBillingPartner: () => true, customerFileAccess: async () => 'none', requireCustomerFileAccess: async () => undefined, protectedCustomerIds: async () => new Set<string>(),
  maskProtectedCustomers: <T>(value: T) => value, RESTRICTED_CUSTOMER_MESSAGE: 'Kunden hanteras av behörig handläggare.',
}))
vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageAccess: vi.fn(async () => ({ userId: 'u' })), isPlatformAdminContext: () => false }))
vi.mock('@/lib/tenant/entityGuards', () => ({ loadCustomerTenantContext: vi.fn(async () => ({ companyId: 'co' })), assertContractTenant: vi.fn(async () => undefined) }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentAdminAction: vi.fn(async () => false) }))
vi.mock('@/lib/tenant/governance', () => ({ canSendSignatureForCompany: vi.fn(async () => true) }))
vi.mock('@/lib/customer-contracts/autoSendSigningLink', () => ({ contractHasValidSigningSite: vi.fn(async () => true), SIGNING_LINK_SITE_REQUIRED_MESSAGE: 'x' }))
vi.mock('@/app/admin/customers/[id]/contracts/[contractId]/signature/actions', () => ({ sendContractSignatureLinkAction: vi.fn(), registerEarlyStartAction: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name:string) => ({
  data: name === 'gridex_early_start_text_v1' ? {text:'Provtext för tidig start',version:2} : [],
}), from(table: string) {
  const filters: Array<(r: Row) => boolean> = []
  const q: Record<string, unknown> = {}
  const rows = () => (db.tables[table] ?? []).filter(r => filters.every(f => f(r)))
  Object.assign(q, {
    select: () => q, order: () => q, limit: () => q,
    eq: (k: string, v: unknown) => { filters.push(r => r[k.replace('metadata->>', '')] === v); return q },
    is: () => q,
    in: (k: string, vs: unknown[]) => { filters.push(r => vs.includes(r[k === 'metadata->>signature_request_id' ? 'signature_request_id' : k])); return q },
    maybeSingle: async () => ({ data: rows()[0] ?? null, error:null }),
    single: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null, count: rows().length + (table === 'tenant_email_outbox' && !db.counts ? 1 : 0) }).then(resolve),
  })
  return q
} } }))

import { canPresentAdminAction } from '@/lib/admin/actionPresentation'
import Page from '@/app/admin/customers/[id]/contracts/[contractId]/signature/page'

const scope = { company_id: 'co', customer_id: 'cu', contract_id: 'ct', event_key: 'contract.signature_requested' }
beforeEach(() => {
  db.counts = true
  db.tables = {
    customers: [{ id: 'cu', company_id: 'co', full_name: 'Kund' }],
    customer_contracts: [{ id: 'ct', customer_id: 'cu', company_id: 'co', status: 'signed', signed_at: '2026-11-01T10:00:00Z', contract_name: 'Avtal' }],
    customer_contract_signature_requests: [
      { id: 'req-sent', customer_contract_id: 'ct', company_id: 'co', customer_id: 'cu', recipient_email: 'a@example.invalid', channel: 'email', created_at: '2026-11-02T10:00:00Z' },
      { id: 'req-failed', customer_contract_id: 'ct', company_id: 'co', customer_id: 'cu', recipient_email: 'a@example.invalid', channel: 'email', created_at: '2026-11-01T10:00:00Z' },
    ],
    communication_logs: [
      { id: 'log-1', ...scope, status: 'queued', provider_message_id: null, signature_request_id: 'req-sent' },
      { id: 'log-2', ...scope, status: 'queued', provider_message_id: null, signature_request_id: 'req-failed' },
    ],
    tenant_email_outbox: [
      { communication_log_id: 'log-1', company_id: 'co', customer_id: 'cu', email_type: 'contract.signature_requested', status: 'sent', provider_message_id: 'pm-1', sent_at: '2026-11-02T10:01:00Z' },
      { communication_log_id: 'log-2', company_id: 'co', customer_id: 'cu', email_type: 'contract.signature_requested', status: 'failed', provider_message_id: null },
    ],
  }
})

async function render() {
  vi.stubGlobal('React', React)
  return renderToStaticMarkup(await Page({ params: Promise.resolve({ id: 'cu', contractId: 'ct' }), searchParams: Promise.resolve({}) }))
}

it('shows the durable sent and failed outcomes on a fresh page load without URL parameters', async () => {
  const html = await render()
  expect(html).toContain('Skickat')
  expect(html).toContain('Misslyckat')
})

it('shows an unreadable status as such rather than as a requested dispatch', async () => {
  db.counts = false // the queue read is truncated: more rows exist than were returned
  const html = await render()
  expect(html).toContain('Leveransstatus gick inte att läsa')
  expect(html).not.toContain('Misslyckat')
})


it('NY.12 visar separat registrering med datum och hänvisning för behörig handläggare', async () => {
  Object.assign(db.tables.customers[0], { customer_type:'private' })
  Object.assign(db.tables.customer_contracts[0], {is_distance_agreement:true,requested_start_mode:'specific_date',
    requested_start_date:'2026-11-03',signature_snapshot_sha256:'a'.repeat(64),withdrawal_deadline_at:'2026-11-16'})
  expect(await render()).not.toContain('Registrera begäran')
  vi.mocked(canPresentAdminAction).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const html = await render()
  expect(html).toContain('Provtext för tidig start')
  for (const name of ['requested_on','reference','version','customer_contract_id']) expect(html).toContain('name="'+name+'"')
  expect(html).toContain('Registrera begäran')
})

it.each([
  ['blocked_tenant_state','Blockerat'],['queued','Köat'],['processing','Bearbetas'],
  ['delivery_uncertain','Osäker leverans'],['failed','Misslyckat'],['cancelled','Avbrutet'],
] as const)('does not present request.sent_at as proof of delivery when the queue is %s', async (status, label) => {
  db.tables.customer_contract_signature_requests[0].sent_at='2026-11-02T10:00:00Z'
  Object.assign(db.tables.tenant_email_outbox[0],{ status,provider_message_id:null,sent_at:null })
  const html=await render()
  expect(html).toContain('Utskick begärt')
  expect(html).toContain(label)
  expect(html).not.toContain('Skickat')
  expect(html).not.toContain('Levererat')
})

it.each([
  [null,'2026-11-02T10:01:00Z'], ['  ','2026-11-02T10:01:00Z'], ['pm-1',null], ['pm-1','invalid'],
])('holds a sent state without a stored provider receipt %s, %s', async (provider_message_id,sent_at) => {
  Object.assign(db.tables.tenant_email_outbox[0],{provider_message_id,sent_at})
  const html=await render()
  expect(html).toContain('Obekräftad leveransstatus')
  expect(html).not.toContain('Skickat')
})

it('does not connect different provider receipts or different customers and companies', async () => {
  Object.assign(db.tables.communication_logs[0],{status:'delivered',provider_message_id:'pm-other'})
  const html=await render()
  expect(html).toContain('Obekräftad leveransstatus')
  expect(html).not.toContain('Skickat')
  expect(html).not.toContain('Levererat')
  for (const patch of [{company_id:'other'},{customer_id:'other'},{contract_id:'other'},{event_key:'other'}]) {
    const row=db.tables.communication_logs[0]
    db.tables.communication_logs[0]={...row,...patch}
    const shown=await render()
    expect(shown).toContain('Obekräftad leveransstatus')
    expect(shown).not.toContain('Skickat')
    expect(shown).not.toContain('Levererat')
    db.tables.communication_logs[0]=row
  }
})

it('continues to show a matching provider delivery after an interrupted queue update', async () => {
  Object.assign(db.tables.communication_logs[0],{status:'delivered',provider_message_id:'pm-1',delivered_at:'2026-11-02T10:01:00Z'})
  Object.assign(db.tables.tenant_email_outbox[0],{status:'delivery_uncertain'})
  expect(await render()).toContain('Levererat')
})

it('requires a receipt for a sent communication without a queue row', async () => {
  db.tables.tenant_email_outbox.shift()
  Object.assign(db.tables.communication_logs[0],{status:'sent',provider_message_id:'pm-1'})
  const html=await render()
  expect(html).toContain('Obekräftad leveransstatus')
  expect(html).not.toContain('Skickat')
  db.tables.communication_logs[0].sent_at='2026-11-02T10:01:00Z'
  expect(await render()).toContain('Skickat')
})

it('does not use a foreign queue receipt or duplicate log and queue records', async () => {
  const queue=db.tables.tenant_email_outbox
  for(const field of ['company_id','customer_id','email_type','communication_log_id']){
    const row=queue[0]
    queue[0]={...row,[field]:'other'}
    expect(await render()).not.toContain('Skickat')
    queue[0]=row
  }
  for(const rows of [db.tables.communication_logs,queue]){
    rows.push({...rows[0]})
    expect(await render()).not.toContain('Skickat')
    rows.pop()
  }
})

it('requires a delivery timestamp for a positive provider callback',async()=>{
  Object.assign(db.tables.communication_logs[0],{status:'delivered',provider_message_id:'pm-1',delivered_at:null})
  const html=await render()
  expect(html).toContain('Obekräftad leveransstatus')
  expect(html).not.toContain('Levererat')
})

it('does not turn a contradictory blocked row into a delivered mail',async()=>{
  Object.assign(db.tables.communication_logs[0],{status:'delivered',provider_message_id:'pm-1',delivered_at:'2026-11-02T10:01:00Z'})
  Object.assign(db.tables.tenant_email_outbox[0],{status:'blocked_tenant_state'})
  const html=await render()
  expect(html).toContain('Obekräftad leveransstatus')
  expect(html).not.toContain('Levererat')
})

it('uses the blocked queue when the request time and return banner are present',async()=>{
  Object.assign(db.tables.customer_contract_signature_requests[0],{sent_at:'2026-11-02T10:00:00Z'})
  Object.assign(db.tables.tenant_email_outbox[0],{status:'blocked_tenant_state',sent_at:null,provider_message_id:null})
  vi.stubGlobal('React',React)
  const html=renderToStaticMarkup(await Page({params:Promise.resolve({id:'cu',contractId:'ct'}),searchParams:Promise.resolve({sent:'1'})}))
  expect(html).toContain('Blockerat')
  expect(html).toContain('Utskick begärt')
  expect(html).not.toContain('Skickat')
  expect(html).not.toContain('Levererat')
})

it.each(['blocked','cancelled','skipped','failed','bounced','complained','unrecognized'])(
  'does not override a %s log with a sent queue row',async status=>{
    for(const provider_message_id of [null,'pm-1']){
      Object.assign(db.tables.communication_logs[0],{status,provider_message_id})
      const html=await render()
      expect(html).not.toContain('Skickat')
      expect(html).not.toContain('Levererat')
      if (!provider_message_id || ['blocked','cancelled','skipped','unrecognized'].includes(status))
        expect(html).toContain('Obekräftad leveransstatus')
    }
  },
)

it.each(['blocked_tenant_state','cancelled','failed','skipped','queued','processing'])(
  'does not override a %s queue row with a sent or delivered log',async status=>{
    for(const outcome of ['sent','delivered']){
      Object.assign(db.tables.communication_logs[0],{status:outcome,provider_message_id:'pm-1',
        sent_at:'2026-11-02T10:01:00Z',delivered_at:outcome==='delivered'?'2026-11-02T10:01:11Z':null})
      Object.assign(db.tables.tenant_email_outbox[0],{status})
      const html=await render()
      expect(html).not.toContain('Skickat')
      expect(html).not.toContain('Levererat')
      expect(html).toContain('Obekräftad leveransstatus')
    }
  },
)

it.each([['blocked','Blockerat'],['cancelled','Avbrutet'],['skipped','Blockerat']])(
  'reports a %s log with a pending queue and without receipts',async(status,label)=>{
    Object.assign(db.tables.communication_logs[0],{status})
    Object.assign(db.tables.tenant_email_outbox[0],{status:'queued',provider_message_id:null,sent_at:null})
    const html=await render()
    expect(html).toContain(label)
    expect(html).not.toContain('Köat')
  },
)

it.each(['failed_at','complained_at','bounced_at'])('holds conflicting %s on a positive status',async field=>{
  Object.assign(db.tables.communication_logs[0],{status:'sent',provider_message_id:'pm-1',sent_at:'2026-11-02T10:01:00Z',
    [field]:'2026-11-02T10:02:00Z'})
  const html=await render()
  expect(html).toContain('Obekräftad leveransstatus')
  expect(html).not.toContain('Skickat')
})

it('preserves matching provider receipts and later delivery',async()=>{
  Object.assign(db.tables.communication_logs[0],{status:'sent',provider_message_id:'pm-1',sent_at:'2026-11-02T10:01:00Z'})
  expect(await render()).toContain('Skickat')
  Object.assign(db.tables.communication_logs[0],{status:'delivered',delivered_at:'2026-11-02T10:01:11Z'})
  expect(await render()).toContain('Levererat')
})

it('requires a consistent time for the same provider receipt',async()=>{
  Object.assign(db.tables.communication_logs[0],{status:'sent',provider_message_id:'pm-1',sent_at:'2026-11-02T11:01:00+01:00'})
  expect(await render()).toContain('Skickat')
  db.tables.communication_logs[0].sent_at='2026-11-02T11:00:00+01:00'
  expect(await render()).not.toContain('Skickat')
})

it('avtalet visar att mejlet väntar på ägarens godkännande och var det godkänns', async () => {
  Object.assign(db.tables.tenant_email_outbox[0],{status:'blocked_tenant_state',blocked_reason:'first_mail_owner_consent_required',provider_message_id:null,sent_at:null})
  const html=await render()
  expect(html).toContain('Väntar på godkännande')
  expect(html).toContain('Mejlet till kunden väntar på godkännande och har inte skickats.')
  expect(html).toContain('href="/admin/operations/switches#forsta-mejlet"')
  // Ett stopp av annat skäl visas som förut.
  Object.assign(db.tables.tenant_email_outbox[0],{blocked_reason:'outbound_frozen'})
  const other=await render()
  expect(other).toContain('Blockerat')
  expect(other).not.toContain('Väntar på godkännande')
})
