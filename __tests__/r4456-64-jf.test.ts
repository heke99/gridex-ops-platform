// r4456: J02, J09, J12, J13, F06, F09, F16
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { switchTimeline } from '@/lib/ediel/rulebook/r443'
import { reviewSharingProfile, type SharingProof, type SharingTransaction } from '@/lib/ediel/energySharing/profileReview'
import { reviewDelegation } from '@/lib/ediel/operations/transitions166'
import { reviewSystemCertificate } from '@/lib/ediel/operations/messages166'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { EDIEL_METERING_METHOD_EXPECTATION_CONSTRAINTS } from '@/lib/ediel/meteringMethodExpectationPolicy'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'

const scope = { companyId:'tenant', environment:'test', legalPartyId:'12345', caseId:'switch', objectId:'point' } as const

it('J02 skiljer bytestiden från kvittensen även över sommartidsbytet',()=>{
  const input = {received:'2027-03-27T17:10:00+01:00',available:'2027-03-27T16:55:00+01:00',accepted:true}
  expect(switchTimeline(input)).toMatchObject({
    T25:'2027-03-28T16:10:00.000Z',KQ7:'2027-03-27T16:25:00.000Z',separateReview:['T05','T24'],
  })
  expect(switchTimeline({...input,accepted:false}).T25).toBeNull()
  expect(switchTimeline({...input,received:'2026-12-31T22:59:59Z'}).T25).toBeNull()
})

describe('J09 behörighet per energidelningsmeddelande',()=>{
  const party = {tenant:'tenant',principal:'12345',counterpart:'54321',point:'site',reference:'case',environment:'test'} as const
  const at='2027-02-02T08:00:00Z', start='202702030000', end='202703010000'
  const out={207:'12345',208:'54321'}, incoming={207:'54321',208:'12345'}
  const schedule={217:'Z04',222:'D',302:start,323:'B71',506:'8716867000030',513:'E17'}
  const relation={209:'site',260:'ABC',325:'permission'}
  const cases: SharingTransaction[]=[
    {profile:'Z13V',at,fields:{...out,...schedule,261:'contract'}},
    {profile:'Z14V',at,fields:{...incoming,...schedule,...relation,322:'A74',326:start,508:'15:806'}},
    {profile:'Z15V',at,fields:{...incoming,...relation,322:'A75',324:'B80',327:end}},
    {profile:'Z18V',at,fields:{...out,...relation,324:'B80',327:end}},
  ]
  it.each(cases)('J09 $profile kräver egen styrkt roll, fullmakt och kvartsmätning',tx=>{
    const proof:SharingProof={scope:party,at,profile:tx.profile,direction:'E17',source:'review',edition:'P26',role:'DGI',
      purpose:'energy_sharing',quarter:true,partyAndMandateVerified:true,communicationVerified:true,permissionBasisVerified:true,
      agreement:'contract',grid:'ABC',permission:'permission',customerPurpose:'B71',requested:start,fixedEnd:null,
      relationStart:start,decisionTime:start,original:'Z13V',termination:{reason:'B80',time:end,status:'A75'},
      schedule:{frequency:'D',product:'8716867000030'},customerKind:'individual'}
    const review=(patch:Partial<SharingProof>)=>reviewSharingProfile(party,{...tx,fields:{...tx.fields,223:'S17',226:'case'}},{...proof,...patch})
    expect(review({})).toMatchObject({status:'continue_checks',canSend:false,grantAccess:false})
    for(const patch of [{role:'DDQ'},{quarter:false},{communicationVerified:false},{partyAndMandateVerified:false},
      {scope:{...party,principal:'99999'}}]) expect(review(patch).status).toBe('investigate')
  })
})

it('J12 skiljer fortsatt tillämpning från ändrad eller okänd lydelse',()=>{
  const input={checked:{...scope,at:'2027-06-01T22:00:00Z',reference:'revision'},regulation:'EIFS 2025:1',
    transfer:'decision',applicable:true,amendment:'none'} as const
  expect(reviewDelegation(scope,input)).toBe('continue_review')
  for(const amendment of ['decided','unknown'] as const) expect(reviewDelegation(scope,{...input,amendment})).toBe('held')
  expect(reviewDelegation(scope,{...input,applicable:false})).toBe('held')
})

it('J13 utfärdandet avgör, certifikatets slutdag bevaras',()=>{
  const evidence={...scope,kind:'PRODAT-system',reference:'issuer',verified:true,notBefore:'2027-01-05T00:00:00Z',
    notAfter:'2028-07-07T10:00:00Z',at:'2027-01-06T23:00:00Z'} as const
  expect(reviewSystemCertificate(scope,{...evidence,at:'2027-01-06T22:59:59Z'})).toMatchObject({nominalYears:5,notAfter:evidence.notAfter})
  expect(reviewSystemCertificate(scope,evidence)).toEqual({nominalYears:2,notBefore:evidence.notBefore,notAfter:evidence.notAfter,authorizesUse:false})
  expect(reviewSystemCertificate(scope,{...evidence,verified:false})).toBeNull()
  expect(reviewSystemCertificate(scope,{...evidence,notAfter:evidence.at})).toBeNull()
})

it.each(['','RFF+TN:NO-MATCH','RFF+TN:'])('F06 E66 med referens %s behåller mätvärdestransaktionen',ref=>{
  const msg=energyHandoffMessage('2026-11-03')
  const canonicalPolicy=resolveCanonicalEdielPolicy({family:'UTILTS',messageCode:'E66',direction:'inbound',
    referenceDate:'2026-11-03',applicationReference:'23-DDQ-E66-T',mode:'parse'})
  const raw=ref?msg.raw_payload!.replace("MEA+AAZ++KWH'",`MEA+AAZ++KWH'\n${ref}'`):msg.raw_payload!
  if(ref) expect(raw).toContain(ref)
  const result=runUtiltsRuntimeForMessage({...msg,raw_payload:recountEdifactUnt(raw)},{canonicalPolicy,guideOnly:true})
  expect(result.validation.issues.filter(issue=>issue.aperakFieldCode==='226')).toEqual([])
  expect(result.transactionDispositions.map(item=>item.disposition)).toEqual(['accepted'])
})

describe('Datum i lagrade SQL-regler',()=>{
  const db=new PGlite()
  beforeAll(async()=>{
    const schema=readFileSync('supabase/schema.sql','utf8')
    // Exekvera samma förfalloberäkning som i den installerade Z09-funktionen.
    const method=schema.split('CREATE FUNCTION gridex_method_expectations.mutate_before_requested_method_original_v1(')[1].split('CREATE FUNCTION')[0]
    const due=method.match(/due_day:=greatest\([^;]+;/)?.[0]
    if(!due) throw Error('method_due_missing')
    // Kör BRP-funktionen mot ett syntetiskt kvittensunderlag och den riktiga tabellens CHECK-villkor.
    const notices=schema.match(/CREATE TABLE public\.ediel_brp_loss_notices \([\s\S]*?\n\);/)![0]
    const outcome=schema.match(/CREATE FUNCTION public\.gridex_record_brp_loss_outcome_v1\([\s\S]*?\$_\$;/)![0]
    await db.exec(`
      create function pg_temp.method_due(accepted jsonb,cfg jsonb,day date) returns date language plpgsql as $$
        declare due_day date; begin ${due} return due_day; end $$;
      ${notices}
      create table public.metering_points(id uuid);
      create table public.customer_operation_tasks(company_id uuid,task_type text,metadata jsonb,status text,resolved_at timestamptz,updated_at timestamptz);
      create table public.audit_logs(actor_user_id uuid,actor_type text,system_actor text,company_id uuid,entity_type text,
        entity_id text,action text,previous_status text,new_status text,metadata jsonb);
      create schema gridex_brp_changes;
      create table gridex_brp_changes.events(id uuid,company_id uuid,environment text,metering_point_id uuid,received_at timestamptz);
      create function gridex_brp_changes.loss_restoration_receipt_v1(uuid,text,uuid,timestamptz)
        returns table(event_id uuid,received_at timestamptz) language sql as $$
          select id,received_at from gridex_brp_changes.events where company_id=$1 and environment=$2 and metering_point_id=$3 and received_at>$4
        $$;
      ${outcome}
    `)
  },30000)
  afterAll(async()=>{ await db.close() })
  it.each([['2027-02-08','2027-03-14'],['2027-03-14','2027-03-14'],['2027-04-04','2027-04-04']])(
    'F09 giltig %s ger bevakning %s utan ytterligare frist',async(validity,expected)=>{
      const result=await db.query<{due:string}>('select pg_temp.method_due($1,$2,$3)::text due',
        [JSON.stringify({observedAt:'2027-02-01T23:30:00Z'}),JSON.stringify(EDIEL_METERING_METHOD_EXPECTATION_CONSTRAINTS),validity])
      expect(result.rows[0].due).toBe(expected)
    })
  it('F16 svensk mottagningsdag bestämmer start och kräver rätt kvittens',async()=>{
    await db.exec(`insert into public.ediel_brp_loss_notices(company_id,environment,metering_point_id,notified_at,
      source_reference,source_sha256,restore_due_at,rule_id,edition_hash,period_mode,registered_by)
      values(gen_random_uuid(),'test',gen_random_uuid(),'2027-07-23','test',repeat('a',64),'2027-08-03',
        'BRP-BORTFALL-FRIST',repeat('b',64),'aktiv',gen_random_uuid());
      insert into gridex_brp_changes.events select gen_random_uuid(),company_id,environment,metering_point_id,
        '2027-07-30T22:02:00Z' from public.ediel_brp_loss_notices`)
    const run=(received:string)=>db.query(`select public.gridex_record_brp_loss_outcome_v1(n.company_id,n.id,
      'restored','2027-08-02',$1,e.id,n.edition_hash) from public.ediel_brp_loss_notices n cross join gridex_brp_changes.events e`,[received])
    await expect(run('2027-07-30T21:59:00Z')).rejects.toThrow('brp_loss_restoration_receipt_required')
    await run('2027-07-30T22:02:00Z')
    expect((await db.query('select restored_effective_from::text as start from public.ediel_brp_loss_notices')).rows)
      .toEqual([{start:'2027-08-01'}])
    await expect(db.exec("update public.ediel_brp_loss_notices set restored_effective_from='2027-07-31'")).rejects.toThrow('check constraint')
  })
})
