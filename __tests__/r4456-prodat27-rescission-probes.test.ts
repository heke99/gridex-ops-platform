// r4456: 4.2
// Execute the version predicates verbatim with a single
// in-date pack and two matching profiles. No mandate, customer or outbox.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { functionDdl } from './helpers/canonicalPgliteSchema'
import { applyProdatEditionLocks } from './helpers/prodatEditionLocks'
import { sendCorrectionFencedEmail } from '@/lib/ediel/sources/correctionOutboundDispatch'

const db = new PGlite()
afterAll(() => db.close())
let scope: string, capability: string
beforeAll(async () => {
  const names = ['gridex_supply_rescission.scope_v1', 'gridex_supply_rescission.outbound_source_capability_v1']
  await db.exec('set check_function_bodies = off; create schema gridex_supply_rescission;' + names.map(name => functionDdl(name)).join('\n'))
  await applyProdatEditionLocks(db)
  const { rows } = await db.query<{ body: string }>('select (select prosrc from pg_proc where oid = to_regproc(name)) as body from unnest($1::text[]) with ordinality n(name, position) order by position', [names]);
  [scope, capability] = rows.map(({ body }) => body)
}, 30_000)
const id = '00000000-0000-4000-8000-000000000033'
it.each([
  ['26.A','3','2027-03-31',true],['27.A','1','2027-03-31',false],['26.A','3','2027-04-01',false],['27.A','1','2027-04-01',true],['28.A','1','2027-04-01',false],
] as const)('Z08H %s r%s on %s matches all three predicates: %s',async(version,revision,day,actual)=>{
  const profiles = ['Z08:H','Z05:L'].map(code=>({id,profile_key:['PRODAT',code,version,'r'+revision].join(':'),direction:'both'}))
  const pack = scope.match(/SELECT \* INTO pack FROM public.ediel_rule_packs WHERE (.*?)\s*;/)![1]
  const pair = scope.match(/IF (jsonb_array_length\(profiles\)<>2 .*?) THEN RETURN NULL/)![1]
  const profile = capability.match(/SELECT\(p->>'id'\)::uuid INTO profile FROM (.*?)\s*;/)![1]
  const result = await db.query(`with sample as (select $1::uuid id, jsonb_build_object('rulePackId',$1::uuid) selector,
    'PRODAT' family,'electricity' market,'active' status,$2::text guide_version,$3::text guide_revision,
    '2026-01-01'::date valid_from,null::date valid_to,$6::date send_day,gridex_ediel_source_rules.prodat_send_edition_v1($6::date) send_edition,$4::jsonb profiles,$5::jsonb s)
    select (${pack}) pack_ok,not (${pair}) pair_ok, (select (p->>'id')::uuid from ${profile}) profile_id from sample`,
    [id,version,revision,JSON.stringify(profiles),JSON.stringify({sourceGrammar:{profiles}}),day])
  expect(result.rows).toEqual([{pack_ok:actual,pair_ok:actual,profile_id:actual?id:null}])
},30000)

const mock = vi.hoisted(()=>({rpc:vi.fn()}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:mock}))
vi.mock('@/lib/email/sendEdielEmail',()=>({sendEdielEmail:async (_:unknown,entry:{beforeProviderCall:(arg:object)=>Promise<void>})=>entry.beforeProviderCall({})}))
vi.mock('@/lib/ediel/transport/outboundAttempt',()=>({
  assertEdielAdmissionDateCurrent:vi.fn(),
  createGenericEdielAttemptGate:()=>({entry:{beforeProviderCall:()=>{throw Error('reached_generic_gate')}},fail:(e:Error)=>{throw e}}),
}))
it.each(['H','LK'])('Z08%s archived callback reaches the same gate in both editions, and no other edition does',async subtype=>{
  for(const key of ['26.A:r3','27.A:r1','28.A:r1']){
    mock.rpc.mockResolvedValue({data:subtype==='H'?{scoped:true,proceed:true,eventId:'test'}:{scoped:false,unscopedReason:'canonical_lk_exemption'}})
    const context={message:{message_code:'Z08',raw_payload:'synthetic',rule_profile_key:'PRODAT:Z08:'+subtype+':'+key},payload:Buffer.from('synthetic')}
    await expect(sendCorrectionFencedEmail({} as Parameters<typeof sendCorrectionFencedEmail>[0],context as Parameters<typeof sendCorrectionFencedEmail>[1]))
      .rejects.toThrow(subtype==='H'?'outbound_dispatch_witness_missing':!key.startsWith('28')?'reached_generic_gate':'outbound_dispatch_scope_mismatch')
  }
})
