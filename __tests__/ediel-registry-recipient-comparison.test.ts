// Boundary-only cases. Real synthetic PKIX and both authorities are exercised
// in ediel-published-recipient-pkix.test.ts. This suite must do no lookup.
import { beforeEach, expect, it, vi } from 'vitest'
import { comparePublishedRecipientRoute } from '../lib/ediel/security/publishedRecipientComparison'

const { rpc, read } = vi.hoisted(()=>({ rpc:vi.fn(), read:vi.fn() }))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/supabase/service',()=>({ supabaseService:{rpc} }))
vi.mock('@/lib/ediel/security/issuerCandidates',()=>({ readEdielIssuerEvidence:read }))
const id = (n:number) => '00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const [actor,companyId,routeId] = [1,2,3].map(id)
const selected = {companyId,routeId,receiverEdielId:'70101',family:'PRODAT' as const}
const binding = {phase:'binding' as const}
const stopped = {previewOnly:true,approved:false,sendAuthorized:false,status:'held'}
beforeEach(()=>{
  read.mockReset().mockRejectedValue(Error('Unexpected network request'))
  rpc.mockReset().mockRejectedValue(Error('Private synthetic SQL error'))
})
it.each([
  {companyId:'x'},{routeId:''},{receiverEdielId:'123456'}, {receiverEdielId:'91100'},
  {receiverEdielId:'91999'},{receiverEdielId:'91109'},{receiverEdielId:'65999'},
  {address:'wrong@example.invalid'}, {planId:id(15)}, {snapshot:{}}, {actorUserId:id(17)},
  {p_expected:{}},{approved:true},{sendAuthorized:true},
])('rejects a malformed selection before the database %#',async patch=>{
  expect(await comparePublishedRecipientRoute(actor,{...selected,...patch},binding)).toEqual(stopped)
  expect(rpc).not.toHaveBeenCalled()
  expect(read).not.toHaveBeenCalled()
})
it('refuses malformed user, empty recheck or additional caller input',async()=>{
  expect(await comparePublishedRecipientRoute('',selected,binding)).toEqual(stopped)
  expect(await comparePublishedRecipientRoute(actor,selected,{phase:'recheck',expectedSha256:''})).toEqual(stopped)
  const forged={...binding,expectedSha256:'a'.repeat(64)}
  expect(await comparePublishedRecipientRoute(actor,selected,forged)).toEqual(stopped)
  expect(rpc).not.toHaveBeenCalled()
  expect(read).not.toHaveBeenCalled()
})
it.each([
  null,{data:null},{data:{},error:{}},{data:{scope:selected}},{data:{comparison:'matches',approved:true}},
])('never exposes a private response, unvalidated result or database failure %#',async reply=>{
  if(reply) rpc.mockResolvedValueOnce(reply)
  expect(await comparePublishedRecipientRoute(actor,selected,binding)).toEqual(stopped)
  expect(rpc).toHaveBeenCalledExactlyOnceWith('ediel_registry_recipient_comparison_v1',{
    p_actor_user_id:actor,p_company_id:companyId,p_route_id:routeId,p_receiver:'70101',p_family:'PRODAT',
    p_snapshot:null,p_expected:null,
  })
  expect(read).not.toHaveBeenCalled()
})
