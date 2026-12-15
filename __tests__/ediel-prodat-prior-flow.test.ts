// masterplan: P-14, AT-P-14
import {readFileSync} from 'node:fs'
import ts from 'typescript'
import {it,expect,vi} from 'vitest'
import {msg,prior,object,alphabets,scopeRecords} from './fixtures/prodat-prior-flow'
import {loadPriorPermissionFlow} from '@/lib/ediel/prodat/loadPriorPermissionFlow'
import {assertPriorPermissionContext,type PriorScopeRecords} from '@/lib/ediel/prodat/prodatPriorPermissionFlow'
import {validateProdatPermissionMessage} from '@/lib/ediel/testing/prodatPermissionEngine'
import {assertIncomingProdatEnergyProductReview} from '@/lib/ediel/prodat/prodatEnergyProduct'
import {buildAckDraftForSource} from '@/lib/ediel/ack'
import type {EdielMessageRow} from '@/lib/ediel/types'
import {expectOwnReferencePair,expectP16bHold,p16bBlockedAperaks} from './helpers/p16bHold'
vi.mock('@/lib/ediel/core/messageBuilder',async importOriginal=>(await import('./helpers/p16bHold')).captureP16bPreflight(importOriginal))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{from:()=>{throw Error('NO_LIVE_DB')}}}))
function extract(path:string,names:string[],deps:Record<string,unknown>){const f=ts.createSourceFile(path,readFileSync(path,'utf8'),ts.ScriptTarget.Latest,true),code=f.statements.filter(s=>ts.isFunctionDeclaration(s)&&names.includes(s.name?.text??'')).map(s=>s.getText(f).replace(/^export /,'')).join('\n'),js=ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;return new Function(...Object.keys(deps),js+';return '+names[0])(...Object.values(deps))}
function resolver(rows:EdielMessageRow[],records=scopeRecords(),failure?:'null'|'error'){
 const reads:{table:string;ops:unknown[][];returned:string[]}[]=[]
 const metadata:Record<string,unknown[]>={tenant_ediel_profiles:records.profiles,tenant_actor_identifiers:records.identifiers,tenant_actor_roles:records.roles,tenant_counterparty_relations:records.relations,platform_actor_identifiers:records.actors}
 const db={from:(table:string)=>{const ops:unknown[][]=[],read={table,ops,returned:[] as string[]};reads.push(read);const q:Record<string,unknown>={then:(done:(v:unknown)=>unknown)=>{let data=((table==='ediel_messages'?rows:metadata[table]) as Record<string,unknown>[]).filter(row=>ops.every(([op,k,v])=>op==='eq'?row[String(k)]===v:op==='in'?(v as unknown[]).includes(row[String(k)]):op==='lte'?String(row[String(k)])<=String(v):op==='not'?!['cancelled','failed'].includes(String(row[String(k)])):true));const range=ops.find(o=>o[0]==='range');if(range)data=data.slice(Number(range[1]),Number(range[2])+1);read.returned=data.map(r=>String(r.id));return done({data:table==='ediel_messages'&&failure==='null'?null:data,error:table==='ediel_messages'&&failure==='error'?{message:'synthetic'}:null})}};for(const op of ['select','eq','in','not','lte','order','limit','range'])q[op]=(...v:unknown[])=>{ops.push([op,...v]);return q};return q}}
 return {reads,run:extract('app/admin/ediel/actions.part-3.ts',['resolveProdatPermissionContextForAck'],{supabaseService:db,loadPriorPermissionFlow}) as (m:EdielMessageRow)=>ReturnType<typeof loadPriorPermissionFlow>}
}
const check=async(m=msg(),rows=[prior()],records=scopeRecords(),failure?:'null'|'error')=>resolver(rows,records,failure).run(m)
it('A1 excludes another company before retrieving raw candidates',async()=>{const r=resolver([prior('Z13','CASE-ALPHA',{company_id:'OTHER'})]);const result=await r.run(msg());const read=r.reads.find(r=>r.table==='ediel_messages')!;expect(read.ops).toContainEqual(['eq','company_id',msg().company_id]);expect(read.returned).toEqual([]);expect(result).toMatchObject({kind:'internal_review'})})
it('A1 ownerless source cannot query raw candidates',async()=>{const r=resolver([prior()]);await r.run({...msg(),company_id:null});expect(r.reads).toEqual([])})
for(const li of ['PREFIX-CASE-ALPHA','case-alpha'])it('A3 exact LI rejects '+li,async()=>expect(await check(msg('Z14','Z96'),[prior('Z13',li)])).toMatchObject({kind:'internal_review'}))
it('A6 empty history is internal and never national105',async()=>{const context=await check(msg(),[]);expect(context).toMatchObject({kind:'internal_review',reason:'unmatched'});expect(()=>assertPriorPermissionContext(msg(),context,null)).toThrow('PRODAT_PERMISSION_PRIOR_REVIEW_REQUIRED')})
for(const status of ['draft','prepared','queued'] as const)it('A6 '+status+' is not dispatch evidence',async()=>expect(await check(msg(),[prior('Z13','CASE-ALPHA',{status,message_sent_at:null})])).toMatchObject({kind:'internal_review'}))
it('A4 distinct exact candidates are ambiguous',async()=>expect(await check(msg(),[prior(),prior('Z13','CASE-ALPHA',{id:'SECOND'})])).toMatchObject({kind:'internal_review',reason:'ambiguous'}))
it('A8 caller-authored success cannot qualify permission relation',()=>expect(()=>assertPriorPermissionContext(msg(),{hasMatchingPriorPermissionFlow:true,matchReason:'unchecked'},null)).toThrow('PRODAT_PERMISSION_PRIOR_REVIEW_REQUIRED'))
for(const a of alphabets)for(const reason of ['S17','S18','Z96'])it('A3 decoded own LI '+a.join('')+reason,async()=>{const li='CASE'+a.join(''),m=msg('Z14',reason,li,undefined,a),p=prior('Z13',li,{},a);if(reason==='S18')p.raw_payload=p.raw_payload!.replace('S17','S18');const c=await check(m,[p]);expect(c.kind).toBe('correlated');expect(validateProdatPermissionMessage({message:m}).outcome).toBe('positive')})
for(const patch of [{company_id:'OTHER'},{environment:'production'},{direction:'inbound'},{sender_ediel_id:'OTHER'},{receiver_ediel_id:'OTHER'},{application_reference:'27-DGI-PRODAT'}] as Partial<EdielMessageRow>[])it('A2 query excludes '+JSON.stringify(patch),async()=>{const r=resolver([prior('Z13','CASE-ALPHA',patch)]);expect((await r.run(msg())).kind).toBe('internal_review');expect(r.reads.find(r=>r.table==='ediel_messages')?.returned).toEqual([])})
for(const kind of ['owner','environment','receipt','identity','role','profile','counterparty','expired','ambiguous'] as const)it('A2 missing historical '+kind+' stops raw read',async()=>{const m=msg(),r=scopeRecords();if(kind==='owner')m.company_id=null;if(kind==='environment')m.environment=null as never;if(kind==='receipt')m.message_received_at=null;if(kind==='identity')r.identifiers=[];if(kind==='role')r.roles=[];if(kind==='profile')r.profiles=[];if(kind==='counterparty')r.actors=[];if(kind==='expired')r.identifiers[0].valid_from='2026-09-21T00:00:00Z';if(kind==='ambiguous')r.identifiers.push({...r.identifiers[0],id:'other'});const loader=resolver([prior()],r);expect(await loader.run(m)).toMatchObject({kind:'internal_review',reason:'scope_unavailable'});expect(loader.reads.filter(r=>r.table==='ediel_messages')).toEqual([])})
function represented(code: 'Z14' | 'Z15' = 'Z14') {
  const historical = code === 'Z15'
  const m = msg(code, historical ? 'S18' : 'S17')
  const p = prior(historical ? 'Z18' : 'Z13')
  if (historical) p.raw_payload = p.raw_payload!.replace('CAV+S17', 'CAV+S18')
  const r = scopeRecords()
  m.raw_payload = m.raw_payload!.replace('54321:ZZ', '77777:ZZ')
  m.receiver_ediel_id = '77777'
  p.raw_payload = p.raw_payload!.replace('54321:ZZ', '77777:ZZ')
  p.sender_ediel_id = '77777'
  r.roles.push({ ...r.roles[0], id: 'also-supplier', role_code: 'electricity_supplier' })
  r.relations = [{
    ...r.profiles[0], id: 'relation', relation_type: 'ediel_transport_agent', counterparty_actor_id: 'AGENT',
    edi_agreement_reference: 'SYNTHETIC-AGREEMENT', edi_agreement_signed_on: '2026-09-16',
    mandate_roles: ['energy_service_company'], svk_approved_on: '2026-09-17', agreement_updated_at: '2026-09-17T11:00:00Z',
  }]
  r.actors.push({ ...r.actors[0], id: 'agent-id', actor_id: 'AGENT', identifier_value: '77777' })
  return { m, p, r }
}
for (const code of ['Z14', 'Z15'] as const) {
  for (const [label,extra] of [
    ['verified', {}],
    ['unverified', { is_verified:false }],
    ['open start', { valid_from:null }],
  ] as const) {
    it(code + ' refuses another active agent Ediel ID absent from UNB before reading history: ' + label, async () => {
      const { m,p,r }=represented(code)
      const records: PriorScopeRecords = r
      records.actors.push({ ...r.actors[1],id:'second-agent-id',identifier_value:'88888',...extra })
      const loader=resolver([p],r)
      const result=await loader.run(m)
      expect(result).toMatchObject({kind:'internal_review',reason:'scope_unavailable'})
      expect(loader.reads.some(read=>read.table==='ediel_messages')).toBe(false)
      expect(JSON.stringify(result.provenance)).not.toContain('88888')
    })
  }
  it(code + ' distinguishes future agent IDs and keeps unrelated directory values out of the ACK', async () => {
    const { m,p,r }=represented(code)
    r.actors.push({ ...r.actors[1],id:'later-id',identifier_value:'88888',valid_from:'2027-03-01' })
    r.actors.push({ ...r.actors[1],id:'other-id',actor_id:'OTHER',identifier_value:'99999' })
    const loader=resolver([p],r)
    const result=await loader.run(m)
    expect(result.kind).toBe('correlated')
    const lookup=loader.reads.find(read=>read.table==='platform_actor_identifiers'&&read.ops.some(op=>op[1]==='actor_id'))
    expect(lookup?.returned).toEqual(['agent-id','later-id'])
    expect(JSON.stringify(result.provenance)).not.toMatch(/88888|99999/)
  })
  it(code + ' correlates a represented ESCO without disclosing the agreement to the ACK event', async () => {
    const { m, p, r } = represented(code)
    const loader = resolver([p], r)
    const context = await loader.run(m)
    expect(context.kind).toBe('correlated')
    expect(() => assertPriorPermissionContext(m,context,null)).not.toThrow()
    expect(JSON.stringify(context)).not.toContain('SYNTHETIC-AGREEMENT')
    const relation = loader.reads.find(read => read.table === 'tenant_counterparty_relations')!
    for (const column of ['edi_agreement_reference','edi_agreement_signed_on','mandate_roles','svk_approved_on'])
      expect(relation.ops).toContainEqual(['select',expect.stringContaining(column)])
    r.relations = []
    expect(await check(m,[p],r)).toMatchObject({kind:'internal_review',reason:'scope_unavailable'})
  })
  for (const [label, patch] of [
    ['wrong role', { mandate_roles: ['electricity_supplier'] }],
    ['unheld role', { mandate_roles: ['energy_service_company','not-held'] }],
    ['empty mandate', { mandate_roles: [] }],
    ['later edit in same millisecond', { agreement_updated_at: '2026-09-17T11:00:00.000001Z' }],
    ['later mandate edit', { agreement_updated_at: '2026-09-17T11:00:01Z' }],
    ['missing agreement', { edi_agreement_reference: ' ' }],
    ['invalid date', { edi_agreement_signed_on: '2026-02-29' }],
    ['later agreement', { edi_agreement_signed_on: '2026-09-18' }],
    ['missing approval', { svk_approved_on: null }],
    ['later approval', { svk_approved_on: '2026-09-18' }],
    ['wrong company', { company_id: 'OTHER' }],
    ['wrong environment', { environment: 'production' }],
  ] as const) it(code + ' holds before raw history for ' + label, async () => {
    const { m, p, r } = represented(code)
    Object.assign(r.relations[0],patch)
    const loader = resolver([p],r)
    const context = await loader.run(m)
    expect(context).toMatchObject({kind:'internal_review',reason:'scope_unavailable'})
    expect(loader.reads.some(read=>read.table==='ediel_messages')).toBe(false)
    expect(() => assertPriorPermissionContext(m,context,null)).toThrow('PRODAT_PERMISSION_PRIOR_REVIEW_REQUIRED')
    expect(JSON.stringify(context)).not.toContain('SYNTHETIC-AGREEMENT')
  })
  it(code + ' cannot use a second Ediel identifier for the same legal actor as its agent', async () => {
    const { m,p,r }=represented(code)
    r.relations[0].counterparty_actor_id = 'ESCO'
    r.actors[1].actor_id = 'ESCO'
    const loader = resolver([p], r)
    expect(await loader.run(m)).toMatchObject({kind:'internal_review',reason:'scope_unavailable'})
    expect(loader.reads.some(read=>read.table==='ediel_messages')).toBe(false)
  })
  for (const group of ['relations','roles','profiles','identifiers','actors'] as const) {
    it(code + ' checks microsecond bounds of ' + group + ' at creation and receipt', async () => {
      const { m,p,r }=represented(code)
      const row = r[group][0]
      Object.assign(row,{valid_from:'2026-09-17T11:00:00.000001Z'})
      expect((await check(m,[p],r)).kind).toBe('internal_review')
      Object.assign(row,{valid_from:'2026-09-17T11:00:00.000000Z',valid_to:'2026-09-20T00:00:00.000001Z'})
      expect((await check(m,[p],r)).kind).toBe('correlated')
      Object.assign(row,{valid_to:'2026-09-20T00:00:00.000000Z'})
      expect((await check(m,[p],r)).kind).toBe('internal_review')
    })
  }
  it(code + ' blocks later dispatch even within the same millisecond', async () => {
    const { m,p,r }=represented(code)
    p.message_sent_at = '2026-09-20T00:00:00.000001Z'
    expect((await check(m,[p],r)).kind).toBe('internal_review')
    p.message_sent_at = '2026-09-20T00:00:00.000000Z'
    expect((await check(m,[p],r)).kind).toBe('correlated')
  })
  for (const where of ['incoming', 'candidate']) it(code + ' cannot use DDQ on ' + where, async () => {
    const { m, p, r } = represented(code)
    const row = where === 'incoming' ? m : p
    row.application_reference = '23-DDQ-PRODAT'
    row.raw_payload = row.raw_payload!.replace('23-DGI-PRODAT',row.application_reference)
    const loader = resolver([p],r)
    expect((await loader.run(m)).kind).toBe('internal_review')
    expect(loader.reads.filter(read=>read.table==='ediel_messages').flatMap(read=>read.returned)).toEqual([])
  })
  it(code + ' requires mandate at the historical request date even when active now', async () => {
    const { m, p, r } = represented(code)
    p.raw_payload = p.raw_payload!.replace('137:202609171200','137:202609161200')
    const loader = resolver([p],r)
    expect((await loader.run(m)).kind).toBe('internal_review')
    expect(loader.reads.find(read=>read.table==='ediel_messages')?.returned).toEqual([p.id])
  })
}
for(const kind of ['source-cache','candidate-cache','wire-party','wire-market','wire-environment','headerless','ftx','later-unh'] as const)it('A3 own wire authority '+kind,async()=>{const m=msg('Z14','Z96'),p=prior();if(kind==='source-cache')m.message_code='Z04';if(kind==='candidate-cache')p.raw_payload=p.raw_payload!.replace('BGM+Z13','BGM+Z18');if(kind==='wire-party')p.raw_payload=p.raw_payload!.replace('NAD+FR+54321','NAD+FR+99999');if(kind==='wire-market')p.raw_payload=p.raw_payload!.replace('23-DGI','27-DGI');if(kind==='wire-environment')p.raw_payload=p.raw_payload!.replace('PRODAT++++1','PRODAT');if(kind==='headerless')p.raw_payload=null;if(kind==='ftx')p.raw_payload=p.raw_payload!.replace('LI:CASE-ALPHA','LI:OTHER')+"FTX+AAI+++CASE-ALPHA'";if(kind==='later-unh')p.raw_payload=p.raw_payload!.replace('LI:CASE-ALPHA','LI:OTHER').replace("UNZ+1+I'",prior().raw_payload!.slice(prior().raw_payload!.indexOf('UNH+'),prior().raw_payload!.indexOf('UNZ+'))+"UNZ+2+I'");const c=await check(m,[p]);expect(c.kind).toBe(kind==='source-cache'?'correlated':'internal_review')})
for(const which of ['first','second','both','shared'])it('A4 independent physical occurrences '+which,async()=>{const m=msg('Z14','S17','',[...object('Z14','S17','CASE-ALPHA'),...object('Z14','S17',which==='shared'?'CASE-ALPHA':'CASE-B','2')]),rows=which==='first'||which==='shared'?[prior()]:which==='second'?[prior('Z13','CASE-B')]:[prior(),prior('Z13','CASE-B',{id:'B'})];const c=await check(m,rows);expect(c.objects).toHaveLength(2);expect(c.objects.map(o=>o.source.lineIndex)).toEqual([0,1]);expect(c.objects.map(o=>o.kind)).toEqual(which==='first'?['correlated_request','internal_review']:which==='second'?['internal_review','correlated_request']:['correlated_request','correlated_request'])})
it('A4 duplicate candidate physical LI is ambiguous',async()=>{const p=prior();p.raw_payload=p.raw_payload!.replace('UNT+',"LIN+2'RFF+LI:CASE-ALPHA'UNT+");expect(await check(msg('Z14','Z96'),[p])).toMatchObject({reason:'ambiguous'})})
for(const kind of ['exact','permission','object','customer','namespace','grid','end','mode'])it('A5 Z15 response tuple '+kind,async()=>{const p=prior('Z18');const replacement:Record<string,[string,string]>={permission:['Z09:PERMISSION','Z09:OTHER'],object:['735123456789012345','735123456789012352'],customer:['UD+001','UD+002'],namespace:['001::89','001:SE1:260'],grid:['Z05:NET','Z05:XXX'],end:['202610010000','202610020000'],mode:['CAV+S17','CAV+S18']};if(kind!=='exact')p.raw_payload=p.raw_payload!.replace(...replacement[kind]);const c=await check(msg('Z15'),[p]);expect(c.kind).toBe(kind==='exact'?'correlated':'internal_review')})
it('A5 Z15C uses same-direction prior Z15 and cancelled end',async()=>{const p={...msg('Z15'),id:'prior-cancel',created_at:'2026-09-19T00:00:00Z',message_received_at:'2026-09-19T00:00:00Z'};const r=resolver([p]);expect((await r.run(msg('Z15','Z24'))).objects[0].kind).toBe('correlated_cancellation');expect(r.reads.find(r=>r.table==='ediel_messages')?.ops).toContainEqual(['in','message_code',['Z15']]);p.raw_payload=p.raw_payload!.replace('202610010000','202610020000');expect((await check(msg('Z15','Z24'),[p])).kind).toBe('internal_review')})
for(const reason of ['S17','S18'])it('A5 unsolicited Z15 '+reason+' cannot borrow state from Z14/Z13',async()=>expect(await check(msg('Z15',reason),[prior(),prior('Z14')])).toMatchObject({reason:'state_authority_unavailable'}))
for(const code of ['Z13','Z18'])it('A5 nonconsuming '+code+' has no query',async()=>{const r=resolver([]);expect(await r.run(msg(code))).toMatchObject({kind:'not_applicable'});expect(r.reads).toEqual([])})
for(const failure of ['null','error'] as const)it('A6 unavailable '+failure,async()=>expect(await check(msg(),[],scopeRecords(),failure)).toMatchObject({reason:'history_unavailable'}))
it('A6 finite deterministic paging recovers older request and reports cap',async()=>{const rows=Array.from({length:51},(_,i)=>prior('Z13','OTHER'+i,{id:'noise'+i}));const r=resolver([...rows,prior()]);expect((await r.run(msg())).kind).toBe('correlated');const reads=r.reads.filter(r=>r.table==='ediel_messages');expect(reads).toHaveLength(2);expect(reads[0].ops).toContainEqual(['order','id',{ascending:false}]);expect(await check(msg(),Array.from({length:200},(_,i)=>prior('Z13','OTHER'+i,{id:'noise'+i})))).toMatchObject({reason:'search_incomplete'})})
it('A6 insertion window and actual dispatch time cannot be bypassed',async()=>{for(const p of [prior('Z13','CASE-ALPHA',{created_at:'2026-09-21T00:00:00Z'}),prior('Z13','CASE-ALPHA',{message_sent_at:'2026-09-21T00:00:00Z'}),prior('Z13','CASE-ALPHA',{message_sent_at:null})])expect((await check(msg(),[p])).kind).toBe('internal_review')})
it('A8 source-bound evidence cannot be replayed or forged',async()=>{const m=msg(),c=await check(m);expect(()=>assertPriorPermissionContext(m,c,null)).not.toThrow();for(const changed of [{...m,company_id:'OTHER'},{...m,environment:'production' as const},{...m,raw_payload:m.raw_payload!.replace('LI:CASE-ALPHA','LI:OTHER')}])expect(()=>assertPriorPermissionContext(changed,c,null)).toThrow('PRODAT_PERMISSION_PRIOR_REVIEW_REQUIRED');expect(()=>assertPriorPermissionContext(m,{...c},null)).toThrow('PRODAT_PERMISSION_PRIOR_REVIEW_REQUIRED')})
function manual(rows:EdielMessageRow[],records:PriorScopeRecords=scopeRecords()){
 const events:unknown[]=[],drafts:unknown[]=[],r=resolver(rows,records as ReturnType<typeof scopeRecords>)
 const run=extract('app/admin/ediel/actions.part-3.ts',['resolveBackendAperakDecision'],{assertIncomingProdatEnergyProductReview,validateProdatPermissionMessage,assertPriorPermissionContext,resolveAndStoreProdatAperakErrors:()=>{throw Error('REGISTRY_BYPASS')},resolveTgtTestDataForAckAction:async()=>({testData:null,selectedRow:null}),resolveProdatPermissionContextForAck:r.run,createEdielMessageEvent:async(e:unknown)=>events.push(e)})
 const held:string[]=[]
 // A positive own APERAK for an object with both id and LI carries Z07+LI
 // (P16B resolved); any other structural failure is still held and asserted.
 return {events,drafts,held,run:async(m:EdielMessageRow)=>{const d=await run({actorUserId:'synthetic',sourceMessage:m,roleCode:'energy_service_company',fallbackOutcome:'positive'});p16bBlockedAperaks.length=0
  try{drafts.push(buildAckDraftForSource({sourceMessage:m,ackFamily:'APERAK',outcome:d.outcome,applicationErrors:d.applicationErrors}))}catch(error){if(!String(error).includes('UNSM_MESSAGE_STRUCTURE_INVALID'))throw error;expectP16bHold(m.raw_payload!);held.push(...p16bBlockedAperaks)}
  return d}}
}
for(const field of ['322','324'])it('A7 actual manual internal hold retains ready '+field+' before event/draft',async()=>{const m=msg(field==='322'?'Z14':'Z15');m.raw_payload=m.raw_payload!.replace(field==='322'?'CAV+A74':'CAV+B79','CAV+X99');const r=manual([]);await expect(r.run(m)).rejects.toMatchObject({permissionFieldAssessment:{applicationErrors:[{ercCode:'42',fieldCode:field}]}});expect(r.events).toEqual([]);expect(r.drafts).toEqual([])})
it('A8 actual manual positive follows correlation and renders the dual own-reference ERC100 (P16B resolved)',async()=>{const r=manual([prior()]);expect((await r.run(msg())).outcome).toBe('positive');expect(r.events).toHaveLength(1);expect(r.held).toEqual([]);expect(r.drafts).toHaveLength(1);expectOwnReferencePair([String((r.drafts[0] as {rawPayload?:unknown}).rawPayload)]);expect(String((r.drafts[0] as {rawPayload?:unknown}).rawPayload)).toContain('ERC+100')})
it('A8 manual null cannot bypass via submitted positive or TGT',async()=>{const run=extract('app/admin/ediel/actions.part-3.ts',['resolveBackendAperakDecision'],{assertIncomingProdatEnergyProductReview,validateProdatPermissionMessage,assertPriorPermissionContext,resolveAndStoreProdatAperakErrors:()=>{throw Error('REGISTRY')},resolveTgtTestDataForAckAction:async()=>({testData:{testCaseCode:'1.2.1'},selectedRow:null}),resolveProdatPermissionContextForAck:async()=>null,createEdielMessageEvent:()=>{throw Error('EVENT')}});await expect(run({sourceMessage:msg(),actorUserId:'synthetic',roleCode:'energy_service_company',fallbackOutcome:'positive'})).rejects.toThrow('PRODAT_PERMISSION_PRIOR_REVIEW_REQUIRED')})
it('A8 unrelated qualified national40 still builds Swedish105',()=>{const d=buildAckDraftForSource({sourceMessage:msg(),ackFamily:'APERAK',outcome:'negative',applicationErrors:[{ercCode:'40',fieldCode:'105',text:'Anläggningen kan inte identifieras',lineItemReference:'CASE-ALPHA'}]});expect(d.rawPayload).toContain('ERC+40');expect(d.rawPayload).toContain('105');expect(d.rawPayload).toContain('Anläggningen kan inte identifieras')})
it('A8 issued internal result cannot be mutated into success',async()=>{const m=msg(),c=await check(m,[]);c.kind='correlated';expect(()=>assertPriorPermissionContext(m,c,null)).toThrow('PRODAT_PERMISSION_PRIOR_REVIEW_REQUIRED')})
for(const entry of ['createAckDraftAction','createAndSendAckAction','createAndSendRecommendedAckAction'])for(const contextKind of ['unmatched','null','unchecked'])it('A8 actual '+entry+' stops '+contextKind+' before event/draft/send',async()=>{
 const m=msg(),effects:string[]=[],r=resolver([])
 const backend=extract('app/admin/ediel/actions.part-3.ts',['resolveBackendAperakDecision'],{assertIncomingProdatEnergyProductReview,validateProdatPermissionMessage,assertPriorPermissionContext,resolveAndStoreProdatAperakErrors:()=>{effects.push('registry');throw Error('REGISTRY')},resolveTgtTestDataForAckAction:async()=>({testData:{testCaseCode:'1.2.1'},selectedRow:null}),resolveProdatPermissionContextForAck:contextKind==='unmatched'?r.run:async()=>contextKind==='null'?null:{kind:'correlated',hasMatchingPriorPermissionFlow:true},createEdielMessageEvent:async()=>effects.push('event')})
 const action=extract('app/admin/ediel/actions.part-3.ts',[entry],{validateProdatPermissionMessage,requireEdielWriteActionAccess:async()=>({userId:'actor',isPlatformAdmin:true}),requireEdielSendActionAccess:async()=>({userId:'actor',isPlatformAdmin:true}),formString:(v:unknown)=>String(v??''),collectAperakApplicationErrors:()=>[],parseEdielTestSuite:()=> 'PRODAT',parseEdielTestRoleCode:()=> 'energy_service_company',requireScopedEdielMessageForAction:async()=>m,resolveBackendAperakDecision:backend,listAckMessagesForSource:async()=>[],listBusinessAckMessagesForSource:async()=>[],resolveTgtTestDataForAckAction:async()=>({testData:{testCaseCode:'1.2.1'}}),resolveRecommendedAckForInboundMessage:()=>({action:{ackFamily:'APERAK',outcome:'positive'}}),createAckDraftForMessage:async()=>effects.push('draft'),sendEdielMessage:async()=>effects.push('send'),createEdielMessageEvent:async()=>effects.push('event')})
 const form=new FormData();form.set('sourceMessageId',m.id);form.set('ackType','APERAK');form.set('outcome','positive');await expect(action(form)).rejects.toThrow('PRODAT_PERMISSION_PRIOR_REVIEW_REQUIRED');expect(effects).toEqual([])
})
it('A5 timestamp format is part of the cancelled-end identity',async()=>{const p=prior('Z18');p.raw_payload=p.raw_payload!.replace('164:202610010000:203','164:202610010000:102');expect((await check(msg('Z15'),[p])).kind).toBe('internal_review')})
it('A2 transport identifier namespace cannot be substituted',async()=>{const m=msg();m.raw_payload=m.raw_payload!.replace('12345:ZZ','12345:14');const r=resolver([prior()]);expect((await r.run(m)).kind).toBe('internal_review');expect(r.reads.filter(r=>r.table==='ediel_messages')).toEqual([])})
it('A6 business timestamp after the actual source receipt is contradictory',async()=>{const m=msg();m.raw_payload=m.raw_payload!.replace('137:202609171200','137:202609211200');expect((await check(m)).kind).toBe('internal_review')})

// R-PF-1: P43 DTM137/203 is own message time; arrival time is separate.
for(const [response,mode,request] of [['Z14','S17','Z13'],['Z15','S17','Z18'],['Z15','Z24','Z15']])for(const [chronology,ownDate] of [['earlier','202609171200'],['equal-minute','202609181200'],['later','202609191200']])it(`R-PF-1 ${request} to ${response}/${mode} ${chronology} own message chronology at actual manual boundary`,async()=>{
 const m=msg(response,mode);m.raw_payload=m.raw_payload!.replace('137:202609171200','137:202609181200')
 const p=request==='Z15'?{...msg('Z15'),id:'prior-cancel',created_at:'2026-09-19T00:00:00Z',message_received_at:'2026-09-19T12:00:00Z'}:prior(request,'CASE-ALPHA',{message_sent_at:'2026-09-19T12:00:00Z'})
 p.raw_payload=p.raw_payload!.replace('137:202609171200','137:'+ownDate)
 const r=manual([p])
 if(chronology==='later'){
  await expect(r.run(m)).rejects.toMatchObject({message:'PRODAT_PERMISSION_PRIOR_REVIEW_REQUIRED',reason:'wire_conflict',permissionFieldAssessment:{applicationErrors:[]}})
  expect(r.events).toEqual([]);expect(r.drafts).toEqual([])
 }else{
  expect((await r.run(m)).outcome).toBe('positive');expect(r.events).toHaveLength(1);expect(r.held).toEqual([]);expect(r.drafts).toHaveLength(1);expectOwnReferencePair([String((r.drafts[0] as {rawPayload?:unknown}).rawPayload)])
 }
})
it('R-PF-1 contradictory later exact LI cannot hide beside an earlier match',async()=>{
 const m=msg();m.raw_payload=m.raw_payload!.replace('137:202609171200','137:202609181200')
 const late=prior('Z13','CASE-ALPHA',{id:'later-own-date',message_sent_at:'2026-09-19T12:00:00Z'});late.raw_payload=late.raw_payload!.replace('137:202609171200','137:202609191200')
 const r=manual([prior(),late]);await expect(r.run(m)).rejects.toMatchObject({message:'PRODAT_PERMISSION_PRIOR_REVIEW_REQUIRED'});expect(r.events).toEqual([]);expect(r.drafts).toEqual([])
})
