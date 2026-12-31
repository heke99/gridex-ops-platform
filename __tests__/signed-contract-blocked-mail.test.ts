import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { sendCompanyEmail } from '@/lib/email/sendCompanyEmail'

const io = vi.hoisted(() => ({
  find: vi.fn(), tenant: vi.fn(), rpc: vi.fn(), from: vi.fn(), sender: vi.fn(), reconcile: vi.fn(),
  template: vi.fn(), prepare: vi.fn(), render: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: io.from } }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: io.tenant }))
vi.mock('@/lib/email/communicationLogs', () => ({
  communicationLogValues: (v: unknown) => v, findCommunicationLogByIdempotencyKey: io.find,
}))
vi.mock('@/lib/email/companyEmailSettings', () => ({ getEffectiveSender: io.sender }))
vi.mock('@/lib/email/emailTemplates', () => ({ getCompanyEmailTemplate: io.template }))
vi.mock('@/lib/email/emailOutbox', () => ({ prepareTenantEmail: io.prepare, reconcileSentEmailLog: io.reconcile }))
vi.mock('@/lib/email/templateRenderer', () => ({ renderEmailTemplate: io.render }))

const ownerHold='first_mail_owner_consent_required'
const confirmation='contract.confirmation_sent', cooling='contract.cooling_off_sent'
const id=(n:number)=>'10760000-0000-4000-8000-'+String(n).padStart(12,'0')
const company=id(1), customer=id(2), logId=id(3), revision=id(4), next=id(5)
const recipient='test@example.invalid'
type Row=Record<string,unknown>
let log:Row, row:Row, others:Row[], error=false
let filters:Row[]
const input=(eventKey:string)=>({
  companyId:company,customerId:customer,to:recipient,eventKey,templateKey:eventKey,
  idempotencyKey:'online_signature:'+id(6)+':'+(eventKey===confirmation?'confirmation':'cooling_off'),
  metadata:{contract_id:id(7),signature_request_id:id(6),source:'canonical_online_signature'},
})
function setup(event:string){
  log={id:logId,company_id:company,customer_id:customer,contract_id:id(7),recipient_email:recipient,
    event_key:event,template_key:event,status:'queued',metadata:{...input(event).metadata,company_email_revision:revision}}
  row={id:revision,company_id:company,customer_id:customer,communication_log_id:logId,email_type:event,
    status:'blocked_tenant_state',blocked_reason:ownerHold,attempts:0,delivery_review_id:null,
    provider_message_id:null,delivery_uncertain_at:null,sent_at:null}
}
beforeEach(()=>{
  vi.resetAllMocks()
  setup(confirmation)
  others=[];error=false;filters=[]
  io.find.mockImplementation(async()=>structuredClone(log))
  io.tenant.mockImplementation((tenant:string, table:string)=>{
    const equal:Row={}
    let choices:string[]|null=null
    const q={
      eq(k:string,v:string){equal[k]=v;return q},
      in(k:string,v:string[]){if(k!=='status')throw Error('wrong filter');choices=v;return q},
      order(){return q},
      async limit(n:number){
        filters.push({tenant,table,...equal})
        if(error && !choices) return {data:null,error:Error('hidden')}
        const rows=[row,...others].filter(x=>x.company_id===tenant &&
          Object.keys(equal).every(k=>x[k]===equal[k]) && (!choices||choices.includes(String(x.status))))
        return {error:null,data:structuredClone(rows.sort((a,b)=>String(a.status).localeCompare(String(b.status))).slice(0,n))}
      }
    }
    return q
  })
  io.from.mockImplementation(()=>{
    const q={select:()=>q,eq:()=>q,order:()=>q,limit:async()=>({data:[],error:null})}
    return q
  })
  io.sender.mockResolvedValue({from:'sender@example.invalid',mode:'test'})
  io.template.mockResolvedValue({id:id(8)})
  io.render.mockReturnValue({subject:'test',html:'<p>test</p>'})
  io.prepare.mockReturnValue({id:next})
  io.rpc.mockResolvedValue({data:{...log,metadata:{company_email_revision:next}},error:null})
})
afterEach(()=>{
  // Even an accepted rendering path can only hand a draft to the existing ledger.
  for(const [name] of io.rpc.mock.calls)expect(name).toBe('gridex_queue_company_email_v1')
  for(const [table] of io.from.mock.calls)expect(table).toBe('email_event_rules')
})
for(const event of [confirmation,cooling]){
  it.each([ownerHold,'customer_processing_restricted','outbound_frozen','other',null])(
    event+' keeps one untouched revision for %s on both attempts',async reason=>{
    setup(event)
    row.blocked_reason=reason
    const before=structuredClone([row,log])
    for(let i=0;i<2;i++)expect(await sendCompanyEmail(input(event))).toMatchObject({
      ok:false,error:reason===ownerHold?ownerHold:'email_delivery_blocked',log:{id:logId},
    })
    expect(filters.filter(q=>q.status==='blocked_tenant_state')).toEqual(Array(2).fill({
      tenant:company,table:'tenant_email_outbox',communication_log_id:logId,id:revision,status:'blocked_tenant_state',
    }))
    expect([row,log]).toEqual(before)
    expect(io.sender).not.toHaveBeenCalled()
    expect(io.prepare).not.toHaveBeenCalled()
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it(event+' prefers unresolved delivery over blocked status',async()=>{
    setup(event)
    others.push({...row,id:next,status:'delivery_uncertain'})
    expect(await sendCompanyEmail(input(event))).toMatchObject({ok:false,error:'email_delivery_uncertain_requires_reconciliation'})
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it.each([{attempts:1},{provider_message_id:'earlier'},{sent_at:'earlier'},{delivery_uncertain_at:'held'},{delivery_review_id:id(9)}])(
    event+' preserves prior attempt %o',async change=>{
      setup(event)
      Object.assign(row,change)
      expect(await sendCompanyEmail(input(event))).toMatchObject({ok:false,error:'email_delivery_uncertain_requires_reconciliation'})
      expect(io.rpc).not.toHaveBeenCalled()
  })
  it(event+' stops if blocked state cannot be verified',async()=>{
    setup(event)
    error=true
    expect(await sendCompanyEmail(input(event))).toMatchObject({ok:false,error:'mail_delivery_unverified'})
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it.each(['customerId','to','templateKey','contract_id','signature_request_id'])(event+' prevents changed %s from replacing a hold',async k=>{
    setup(event)
    const changed=input(event)
    Object.assign(k.includes('_')?changed.metadata:changed,{[k]:id(8)})
    expect(await sendCompanyEmail(changed)).toMatchObject({ok:false,error:'email_delivery_blocked'})
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it.each([false,true])(event+' identifies a hold appearing during a write (no message %s)',async missing=>{
    setup(event)
    row.status='failed'
    if(missing)io.sender.mockRejectedValue(Error('sender_missing'))
    io.rpc.mockImplementation(async()=>{row.status='blocked_tenant_state';return {data:null,error:null}})
    expect(await sendCompanyEmail(input(event))).toMatchObject({ok:false,error:ownerHold})
    expect(io.rpc).toHaveBeenCalledTimes(1)
    expect(io.rpc.mock.calls[0][0]).toBe('gridex_queue_company_email_v1')
    expect(io.rpc.mock.calls[0][1].p_outbox).toEqual(missing?null:{id:next})
  })
  it.each(['queued','processing','sent'])(event+' retains duplicate check for %s',async status=>{
    setup(event)
    row.status=status
    if(status==='sent'){log.status=status;log.sent_at='earlier'}
    expect(await sendCompanyEmail(input(event))).toMatchObject({ok:true,duplicate:true})
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it.each(['failed','stale','foreign','unrelated','none'])(event+' can recover %s',async mode=>{
    setup(event)
    log.status='failed'
    if(mode==='failed')row.status='failed'
    if(mode==='stale')row.id=id(8)
    if(mode==='foreign')row.company_id=id(8)
    if(mode==='unrelated')row.communication_log_id=id(8)
    if(mode==='none'){log.metadata={};row.status='failed'}
    expect(await sendCompanyEmail(input(event))).toMatchObject({ok:true})
    expect(io.rpc).toHaveBeenCalledTimes(1)
  })
}
it('does not change retry policy for an unrelated event',async()=>{
  setup('switch.started')
  expect(await sendCompanyEmail(input('switch.started'))).toMatchObject({ok:true})
  expect(filters).toHaveLength(1)
  expect(io.rpc).toHaveBeenCalledTimes(1)
})

for (const event of [confirmation,cooling]) {
  it.each([undefined,null,'broken',{},42])(event+' stops an ambiguous blocked revision %o',async value=>{
    setup(event)
    log.metadata={company_email_revision:value}
    expect(await sendCompanyEmail(input(event))).toMatchObject({ok:false,error:'email_delivery_blocked'})
    expect(filters.at(-1)).toEqual({tenant:company,table:'tenant_email_outbox',communication_log_id:logId,status:'blocked_tenant_state'})
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it.each([null,undefined])(event+' checks the template if the event is missing %o',async value=>{
    setup(event)
    log.event_key=value
    expect(await sendCompanyEmail(input(event))).toMatchObject({ok:false,error:'email_delivery_blocked'})
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it(event+' allows recovery for absent revision without a blocked sibling', async()=>{
    setup(event)
    log.metadata={}
    row.status='failed'
    expect(await sendCompanyEmail(input(event))).toMatchObject({ok:true})
    expect(filters.at(-1)).toEqual({tenant:company,table:'tenant_email_outbox',communication_log_id:logId,status:'blocked_tenant_state'})
    expect(io.rpc).toHaveBeenCalledTimes(1)
  })
  it(event+' never replaces a held notice even if a different message is now queued',async()=>{
    setup(event)
    others.push({...row,id:next,status:'queued'})
    expect(await sendCompanyEmail(input(event))).toMatchObject({ok:false,error:ownerHold})
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it(event+' an earlier blocked id never relabels a current queued revision',async()=>{
    setup(event)
    others.push({...row,id:next,status:'queued'})
    log.metadata={...input(event).metadata,company_email_revision:next}
    expect(await sendCompanyEmail(input(event))).toMatchObject({ok:true,duplicate:true})
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it(event+' only uses the ordinary queue RPC to retry a failed current revision',async()=>{
    setup(event)
    row.status='failed'
    others.push({...row,id:next,status:'blocked_tenant_state'})
    expect(await sendCompanyEmail(input(event))).toMatchObject({ok:true})
    expect(io.rpc.mock.calls.map(call=>call[0])).toEqual(['gridex_queue_company_email_v1'])
  })
}

// Both notices share the same request and address. A complaint is tied to
// its exact log. It must never be treated as a missing owner confirmation.
for (const held of [confirmation, cooling]) {
  const missing = held === confirmation ? cooling : confirmation
  for (const timing of ['after recovery', 'before recovery']) {
    it.each(['timestamp', 'status', 'both'])(
      'F27 holds ' + held + ' with %s complaint and sibling complaint ' + timing,
      async signal => {
        setup(held)
        const complain = (item: Row) => {
          if (signal !== 'status') item.complained_at = '2026-01-02T00:00:00Z'
          if (signal !== 'timestamp') item.status = 'complained'
        }
        const siblingId = id(31), failedRevision = id(32)
        const sibling: Row = {
          ...log, id: siblingId, event_key: missing, template_key: missing, status: 'failed',
          metadata: { ...input(missing).metadata, company_email_revision: failedRevision },
        }
        complain(log)
        const late = timing === 'after recovery'
        if (!late) complain(sibling)
        const original = structuredClone([row, log])
        const key = (event: string) => [company, event, event, customer,
          input(event).idempotencyKey.replace(/:/g, '_')].join(':')
        io.find.mockImplementation(async (tenant: string, value: string) => {
          expect(tenant).toBe(company)
          expect([key(held), key(missing)]).toContain(value)
          return structuredClone(value === key(held) ? log : sibling)
        })
        io.rpc.mockImplementation(async (name: string, args: Row) => {
          expect(name).toBe('gridex_queue_company_email_v1')
          expect(late).toBe(true)
          expect(others).toEqual([])
          expect(args).toMatchObject({
            p_company_id: company, p_expected_status: 'failed', p_outbox: { id: next },
            p_log: { id: siblingId, customerId: customer, contractId: id(7), eventKey: missing,
              templateKey: missing, recipientEmail: recipient, idempotencyKey: key(missing),
              status: 'queued', expected_revision: failedRevision,
              metadata: { signature_request_id: id(6), contract_id: id(7) } },
          })
          sibling.status = 'queued'
          sibling.metadata = { ...input(missing).metadata, company_email_revision: next }
          others.push({ ...row, id: next, communication_log_id: siblingId, email_type: missing,
            status: 'queued', blocked_reason: null })
          return { data: structuredClone(sibling), error: null }
        })
        // Reproduce the app's fixed order, including when the held item is second.
        for (let attempt = 0; attempt < 3; attempt++) {
          if (late && attempt === 2) complain(sibling)
          const before = structuredClone([sibling, others])
          for (const event of [confirmation, cooling]) {
            const result = await sendCompanyEmail({ ...input(event), legalOrCritical: true })
            if (event === held || !late || attempt === 2) {
              expect(result).toMatchObject({
                ok: false, error: 'Det finns ett leveransbesked för utskicket. Se kommunikationsloggen.',
                log: { id: event === held ? logId : siblingId },
              })
            } else {
              expect(result).toMatchObject({ ok: true, log: { id: siblingId, status: 'queued' } })
              if (attempt === 1) expect(result).toMatchObject({ duplicate: true })
            }
          }
          expect([row, log]).toEqual(original)
          if (!late || attempt > 0) expect([sibling, others]).toEqual(before)
          expect(others).toHaveLength(late ? 1 : 0)
          expect(io.rpc).toHaveBeenCalledTimes(late ? 1 : 0)
          expect(io.prepare).toHaveBeenCalledTimes(late ? 1 : 0)
          expect(io.reconcile).not.toHaveBeenCalled()
        }
        if (late) expect(io.prepare).toHaveBeenCalledWith(expect.objectContaining({
          companyId: company, customerId: customer, emailType: missing, communicationLogId: siblingId, to: recipient,
        }))
        expect(io.find.mock.calls).toEqual(Array.from({ length: 3 }, () =>
          [[company, key(confirmation)], [company, key(cooling)]]).flat())
      })
  }
}
