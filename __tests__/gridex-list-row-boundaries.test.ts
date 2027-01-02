import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { z } from 'zod'
import { readListRows } from '@/lib/db/readListRows'
import { readHistoryPermissionStates } from '@/lib/ediel/services/closeHistoryPermission'
import { requireRetentionCompanies } from '@/lib/ediel/retention/retentionHttp'
import Page from '@/app/admin/ediel/customer-record-retention/page'

const io = vi.hoisted(() => ({
  id:'00000000-0000-4000-8000-000000000001', rpc:vi.fn(), choices:vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/headers',()=>({cookies:async()=>({get:()=>({value:io.id})})}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:io.rpc}}))
vi.mock('@/lib/supabase/server',()=>({createSupabaseServerClient:async()=>({
  auth:{getUser:async()=>({data:{user:{id:io.id}}})},rpc:io.rpc,
})}))
vi.mock('@/app/admin/ediel/customer-record-retention/workspace',()=>({
  default:({choices}:{choices:unknown})=>{io.choices(choices);return null},
}))

it('logs only counts, rejects an invalid envelope and preserves order',()=>{
  const alarm=vi.spyOn(console,'error').mockImplementation(()=>{})
  try {
    expect(readListRows('example',[2,'private',0],z.number())).toEqual([2,0])
    expect(alarm).toHaveBeenCalledWith('gridex_list_rows_rejected',{list:'example',total:3,rejected:1})
    expect(()=>readListRows('example',{},z.number())).toThrow('gridex_list_invalid_response')
    expect(JSON.stringify(alarm.mock.calls)).not.toContain('private')
  } finally {alarm.mockRestore()}
})

it('requires a complete history state per requested permission and rejects duplicate states',async()=>{
  const other='00000000-0000-4000-8000-000000000002'
  const state={permissionId:io.id,closure:null,approved:false,rejected:false,answer:null,ended:false,partlyEnded:false,unhandledEnds:[]}
  io.rpc.mockResolvedValueOnce({data:[state,{...state,permissionId:other,unhandledEnds:[null]}]})
  expect([...(await readHistoryPermissionStates(io.id,[io.id,other])).values()]).toEqual([state])
  io.rpc.mockResolvedValueOnce({data:[state,{...state,approved:'yes'}]})
  expect((await readHistoryPermissionStates(io.id,[io.id])).size).toBe(0)
  io.rpc.mockResolvedValueOnce({data:[state,state,state,{...state,permissionId:other}]})
  expect((await readHistoryPermissionStates(io.id,[io.id])).size).toBe(0)
})

it('keeps only companies with complete permissions and enforces the raw cap',async()=>{
  const row={companyId:io.id,name:'Åby',status:'active',permissions:['ediel.retention.read']}
  io.rpc.mockResolvedValueOnce({data:[row,{...row,permissions:[true]}]})
  expect((await requireRetentionCompanies()).companies).toEqual([row])
  io.rpc.mockResolvedValueOnce({data:Array(1001).fill(null)})
  await expect(requireRetentionCompanies()).rejects.toThrow()
})

it('keeps valid targets only in the authorised retention class',async()=>{
  const target={targetId:io.id,recordedAt:null,tombstoned:false}
  io.rpc.mockResolvedValueOnce({data:{companyId:io.id,actorUserId:io.id,permissions:['ediel.retention.address_history']}})
    .mockResolvedValueOnce({data:[{...target,tombstoned:null},target]})
  renderToStaticMarkup(await Page())
  expect(io.choices).toHaveBeenCalledWith([expect.objectContaining({retentionClass:'customer_address_history',targets:[target]})])
})
