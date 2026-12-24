// r4456: KQ7, SV.02
import { beforeEach, expect, it, vi } from 'vitest'
import { createFakeSupabase } from './helpers/supabaseMock'

const io = vi.hoisted(() => ({ rpc:vi.fn(), from: vi.fn(), access: vi.fn(), writable: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: io.access, requirePlatformAdminAccess: io.access }))
vi.mock('@/lib/operations/db', () => ({ canWriteOperationTaskCompany: io.writable }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ from: io.from }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from,rpc:io.rpc } }))

import { listManualResponses } from '@/lib/ediel/operations/manualResponses'
import { closeStoppedResponse } from '@/app/admin/ediel/unresolved/manualActions'

const id = (n: number) => '13800000-0000-4000-8000-' + String(n).padStart(12, '0')
const received = '2027-01-03T22:45:00Z'
const types = ['response_stopped_by_company_status','ediel_prodat_311_unanswered','ediel_prodat_edition_expired','ediel_resend_contact']
const tables = () => ({
  ediel_manual_review_items: [1,2,3].flatMap(c => types.map((issue_type,i) => ({
    id: id(c*10+i), company_id: id(c), issue_type, status: 'open', updated_at: received,
    payload: { outboxId: id(c*1000), environment: 'production' }, ediel_message_id: id(c*100+i), description: 'private fixture',
  }))),
  ediel_messages: [1,2,3].flatMap(c => types.map((_,i) => ({
    id: id(c*100+i), company_id: id(c), environment: 'production', direction: i===1 ? 'inbound' : 'outbound',
    message_family: i ? 'PRODAT' : 'APERAK', message_code: i ? 'Z04' : 'APERAK',
    message_received_at: i===1 ? received : null, message_sent_at: null,
  }))),
  ediel_outbox: [1,2,3].map(c => ({ id:id(c*1000),company_id:id(c),ediel_message_id:id(c*100),environment:'production',
    status:'blocked_tenant_state',sent_at:null,attempts:0,locked_by:null,locked_at:null,send_attempt_count:0,current_send_attempt_id:null })),
})
let rows: ReturnType<typeof tables>
const selectCompany = (n: number) => io.access.mockResolvedValue({ companyId:id(n),userId:id(77),isPlatformAdmin:true })
function form(n: number, i=0, note='Kontrollerat mot ärende 42') {
  const values = new FormData()
  for (const [k,v] of Object.entries({ companyId:id(n),itemId:id(n*10+i),messageId:id(n*100+i),version:received,note })) values.set(k,v)
  return values
}
beforeEach(() => {
  rows = tables()
  io.from.mockReset().mockImplementation(createFakeSupabase({ tables: rows }).client.from)
  io.rpc.mockReset().mockImplementation(async (name,p) => {
    expect(name).toBe('gridex_resolve_ediel_review_v1')
    const row = rows.ediel_manual_review_items.find(r=>r.id===p.p_item && r.company_id===p.p_company &&
      r.ediel_message_id===p.p_message && r.status==='open' && r.updated_at===p.p_version)
    if (!row) return {data:false}
    Object.assign(row,{status:'resolved',reviewed_by:p.p_actor,reviewed_at:new Date().toISOString(),resolution_notes:p.p_note})
    return {data:true}
  })
  io.access.mockReset()
  selectCompany(1)
  io.writable.mockResolvedValue(true)
})
it.each([1,2,3])('scopes the list and decision to company %i without touching any message or outbox', async n => {
  selectCompany(n)
  const {items} = await listManualResponses(id(n))
  expect(items.map(i => i.id).sort()).toEqual([0,1,2].map(i => id(n*10+i)))
  expect(items.find(i => i.id===id(n*10+1))?.dueAt).toBe('2027-01-03T23:15:00.000Z')
  expect(JSON.stringify(items)).not.toContain('private fixture')
  await closeStoppedResponse(form(n))
  expect(rows.ediel_manual_review_items.filter(row => row.status==='resolved')).toEqual([expect.objectContaining({
    id:id(n*10),reviewed_by:id(77),reviewed_at:expect.any(String),resolution_notes:expect.stringContaining('ärende 42'),
  })])
  await expect(closeStoppedResponse(form(n))).rejects.toThrow()
  expect(rows.ediel_messages).toEqual(tables().ediel_messages)
  expect(rows.ediel_outbox).toEqual(tables().ediel_outbox)
})
it('refuses another role or a company change since display', async () => {
  await listManualResponses(id(1))
  selectCompany(2)
  await expect(closeStoppedResponse(form(1))).rejects.toThrow()
  await expect(listManualResponses(id(1))).rejects.toThrow()
  io.access.mockRejectedValue(new Error('forbidden'))
  await expect(closeStoppedResponse(form(1))).rejects.toThrow()
  await expect(listManualResponses(id(1))).rejects.toThrow()
  expect(rows.ediel_manual_review_items).toEqual(tables().ediel_manual_review_items)
})
it('refuses a stale, unreasoned or unrelated decision and evidence of an attempted send', async () => {
  for (const n of [1,2,3]) await expect(closeStoppedResponse(form(1,n))).rejects.toThrow()
  await expect(closeStoppedResponse(form(1,0,'   '))).rejects.toThrow()
  io.writable.mockResolvedValue(false)
  await expect(closeStoppedResponse(form(1))).rejects.toThrow()
  io.writable.mockResolvedValue(true)
  rows.ediel_outbox[0].send_attempt_count=1
  expect((await listManualResponses(id(1))).items.some(i => i.issueType==='response_stopped_by_company_status' && i.canDecide)).toBe(false)
  await expect(closeStoppedResponse(form(1))).rejects.toThrow()
  rows.ediel_outbox[0].send_attempt_count=0
  rows.ediel_manual_review_items[0].updated_at='2027-01-03T23:30:00Z'
  await expect(closeStoppedResponse(form(1))).rejects.toThrow()
  expect(rows.ediel_manual_review_items.every(i => i.status==='open')).toBe(true)
})

import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ManualResponses from '@/app/admin/ediel/unresolved/ManualResponses'
it('offers exactly the three authorized decisions and shows no internal notes',async () => {
  const render = async () => renderToStaticMarkup(React.createElement(ManualResponses,{companyId:id(1),items:await listManualResponses(id(1))}))
  const html = await render()
  expect(html).toContain('/admin/ediel/messages/'+id(101))
  expect(html).toContain('2027-01-04 00:15')
  expect(html).not.toContain('private fixture')
  expect(html.match(/<form/g)).toHaveLength(3)
  expect(html).toContain('Svar kan inte lämnas')
  io.writable.mockResolvedValue(false)
  expect(await render()).not.toContain('<form')
})

it('offers another page when open items exceed the display limit', async () => {
  for (let i=0;i<98;i++) {
    rows.ediel_manual_review_items.push({...rows.ediel_manual_review_items[1],id:id(4000+i),ediel_message_id:id(5000+i)})
    rows.ediel_messages.push({...rows.ediel_messages[1],id:id(5000+i)})
  }
  const items = await listManualResponses(id(1))
  expect(items.items).toHaveLength(100)
  expect(renderToStaticMarkup(React.createElement(ManualResponses,{companyId:id(1),items}))).toContain('?responses=2#stoppade')
})

it('forwards an explicit refusal only for 311 and requires the database decision',async()=>{
  const values = form(1,1)
  values.set('type',types[1])
  values.set('cannotReply','yes')
  io.rpc.mockResolvedValueOnce({data:false})
  await expect(closeStoppedResponse(values)).rejects.toThrow()
  expect(io.rpc).toHaveBeenCalledWith('gridex_resolve_ediel_review_v1',expect.objectContaining({p_cannot_reply:true,p_actor:id(77),p_message:id(101)}))
  expect(rows.ediel_manual_review_items.every(i=>i.status==='open')).toBe(true)
})

it.each([1,2,3])('erbjuder beslut för inkommande PRODAT i bolag %i och kräver en motivering',async n=>{
  selectCompany(n)
  const message=rows.ediel_messages.find(m=>m.id===id(n*100+2))!
  const item=rows.ediel_manual_review_items.find(i=>i.id===id(n*10+2))!
  message.direction='inbound'
  Object.assign(item,{payload:{sourceId:'ediel-header:'+message.id,priority:'urgent'}})
  const canDecide=async()=> (await listManualResponses(id(n))).items.find(i=>i.id===item.id)?.canDecide
  const values=form(n,2,' ')
  values.set('type',types[2])
  await expect(closeStoppedResponse(values)).rejects.toThrow()
  values.set('note','Transportjournalen är granskad.')
  message.message_family='CONTRL'
  expect(await canDecide()).toBe(false)
  await expect(closeStoppedResponse(values)).rejects.toThrow()
  message.message_family='PRODAT'
  expect(await canDecide()).toBe(true)
  await closeStoppedResponse(values)
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_resolve_ediel_review_v1',expect.objectContaining({
    p_company:id(n),p_item:item.id,p_message:message.id,p_note:'Transportjournalen är granskad.',p_version:received,
  }))
})
