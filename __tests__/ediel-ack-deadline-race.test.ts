import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkAckDeadlines } from '@/lib/ediel/sla/checkAckDeadlines'
const io=vi.hoisted(()=>({calls:[] as Array<{table:string,op:string,args:unknown[]}>,matched:true,event:vi.fn()}))
vi.mock('@/lib/ediel/db',()=>({createEdielMessageEvent:io.event}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{from(table:string){
  let updating=false
  let sourceRead=false
  const query:Record<string,unknown>={}
  for(const op of ['select','in','not','or','order','limit','eq','lte','update']) query[op]=(...args:unknown[])=>{io.calls.push({table,op,args});if(op==='update') updating=true;if(op==='in'&&args[0]==='id') sourceRead=true;return query}
  query.maybeSingle=async()=>({data:table==='ediel_messages'?{id:'source',company_id:'tenant-a',environment:'test',message_family:'PRODAT'}:null,error:null})
  query.then=(resolve:(value:unknown)=>unknown)=>sourceRead&&table==='ediel_messages'?resolve({data:[{id:'source',company_id:'tenant-a',environment:'test',message_family:'PRODAT'}],error:null}):resolve({data:table==='ediel_sla_timers'?(updating?(io.matched?[{id:'timer'}]:[]):[{id:'timer',company_id:'tenant-a',ediel_message_id:'source',timer_type:'contrl_due',status:'open',due_at:'2026-09-30T12:30:00Z'}]):[],error:null})
  return query
}}}))
beforeEach(()=>{io.calls=[];io.matched=true;vi.clearAllMocks();io.event.mockResolvedValue(null)})
describe('timer sweep concurrency guard',()=>{
  it('uses a tenant/status compare and swap rather than overwriting a concurrent resolution',async()=>{
    io.matched=false
    const result=await checkAckDeadlines({actorUserId:'actor',companyId:'tenant-a',now:'2026-09-30T13:00:00Z'})
    expect(result.updated).toBe(0)
    expect(io.calls).toContainEqual({table:'ediel_sla_timers',op:'eq',args:['company_id','tenant-a']})
    expect(io.calls).toContainEqual({table:'ediel_sla_timers',op:'eq',args:['status','open']})
    expect(io.calls).toContainEqual({table:'ediel_messages',op:'lte',args:['message_sent_at','2026-09-30T13:00:00Z']})
    expect(io.event).not.toHaveBeenCalled()
  })
  it('reserves separate active and expired read budgets', async () => {
    await checkAckDeadlines({ actorUserId: 'actor', now: '2026-09-30T13:00:00Z', limit: 7 })
    expect(io.calls).toContainEqual({ table: 'ediel_sla_timers', op: 'in', args: ['status', ['open', 'warning', 'critical']] })
    expect(io.calls).toContainEqual({ table: 'ediel_sla_timers', op: 'in', args: ['status', ['expired']] })
    expect(io.calls).toContainEqual({ table: 'ediel_sla_timers', op: 'order', args: ['updated_at', { ascending: true }] })
  })
  it('rejects invalid caller time before reading or updating timers',async()=>{
    await expect(checkAckDeadlines({actorUserId:'actor',now:'invalid'})).rejects.toThrow('ack_deadline_now_invalid')
    expect(io.calls).toEqual([])
  })
})
