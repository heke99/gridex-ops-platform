import { describe, expect, it } from 'vitest'
import { parseActorRegistryXml } from '@/lib/actor-registry/parseActorRegistryXml'
import { buildRegistryPublicationPlan } from '@/lib/actor-registry/registryPublicationPlan'
import { registryReviewSnapshot } from '@/lib/actor-registry/registryFileReview'

const detail=(id:string,family:string,sub='')=>`<EDIFACTDetails Type="${family}"><CommunicationAddress Type="SMTP">in@example.invalid</CommunicationAddress>
<PartyId>${id}</PartyId><InterchangePartyId>${id}</InterchangePartyId>${sub?'<Subaddress>'+sub+'</Subaddress>':''}</EDIFACTDetails>`
const company=(id:string,roles=['Netowner'],name='Provkraft',routes=detail(id,'PRODAT')+detail(id,'UTILTS'))=>`<Company>
<Name>${name}</Name><Identifiers><Key Type="EdielId">${id}</Key><Key Type="OrgNo">555555-5555</Key></Identifiers>
<Roles>${roles.map(role=>'<Role>'+role+'</Role>').join('')}</Roles><EdielAddressing>${routes}</EdielAddressing></Company>`
const parse=(el:string,gas='')=>parseActorRegistryXml(`<CompanyListMessage><Header GeneratedAt="2026-04-04T12:00:00Z"/>
<Market Code="EL" CountryCode="SE">${el}</Market><Market Code="GAS" CountryCode="SE">${gas}</Market></CompanyListMessage>`)
const old=(id:string)=>({actorId:'card-'+id,edielId:id,name:'Provkraft',legalName:'Provkraft',orgNumber:'5555555555',
  svkId:null,eic:null,countryCode:'SE',market:'EL',roles:['grid_owner'],routes:[]})
const snapshot=registryReviewSnapshot.parse({snapshotHash:'a'.repeat(64),actors:[old('70101'),old('70102'),old('70103')],gridOwners:[],unidentified:[]})
const build=(el:string,gas='')=>buildRegistryPublicationPlan(parse(el,gas),snapshot)

describe('reassessment of the production electricity register',()=>{
  it('holds absent, gas-only and lost owner roles including both route families, without removing history',()=>{
    const result=build(company('70103',['PowerSupplier']),company('70102'))
    expect(result.entries).toEqual([
      {edielId:'70101',role:'grid_owner',status:'held',reasons:['missing_actor']},
      {edielId:'70102',role:'grid_owner',status:'held',reasons:['gas_only']},
      {edielId:'70103',role:'grid_owner',status:'held',reasons:['role_missing']},
      {edielId:'70103',role:'electricity_supplier',status:'candidate',reasons:[]},
    ])
    expect(result.routes).toHaveLength(6)
    expect(result.routes.every(r=>r.status==='held' && r.routeSha256===null && !!r.reason)).toBe(true)
    expect(snapshot.actors).toHaveLength(3)
  })
  it.each(['91999','91100','91109','123456','65999'])('keeps test party %s out of every role',id=>{
    const test=company(id,['Netowner','PowerSupplier','BalanceResponsible'])
    expect(()=>build(test)).toThrow('identified_actor_required')
    const result=build(test+company('70879',['PowerSupplier']))
    expect(result.entries.filter(row=>row.edielId===id)).toHaveLength(3)
    expect(result.entries.filter(row=>row.edielId===id).every(row=>row.status==='held' && row.reasons.includes('test_actor'))).toBe(true)
    expect(result.routes.every(row=>row.status==='held')).toBe(true)
  })
  it('holds duplicate or reassigned identities and previous test names without permission by address',()=>{
    const input=parse(company('70101')+company('70102')+company('70102')+company('70103'))
    const records=[{...old('70101'),orgNumber:'3333333333'},old('70102'),{...old('70103'),name:'Dummy nät'}]
    const result=buildRegistryPublicationPlan(input,{...snapshot,actors:records})
    expect(result.entries.map(r=>r.reasons)).toEqual([['legal_identity_changed'],['ambiguous_actor'],['test_actor']])
    expect(result.routes.every(r=>r.status==='held')).toBe(true)
  })
  it('does not use a gas role or an unrelated company record to substantiate an electricity entry',()=>{
    const owner={id:'owner',name:'Bolagsinternt',ediel_id:'70104',company_id:'tenant-b',org_number:null,
      communication_email:null,default_prodat_subaddress:null,default_utilts_subaddress:null,
      is_active:true,verified_for_customer_flow:true,environment:'production'}
    const input=parse(company('70101',['PowerSupplier']),company('70101')+company('70104'))
    const result=buildRegistryPublicationPlan(input,{...snapshot,gridOwners:[owner]})
    expect(result.entries.find(r=>r.edielId==='70101'&&r.role==='grid_owner')?.status).toBe('held')
    expect(JSON.stringify(result)).not.toMatch(/70104|tenant-b|Bolagsinternt/)
    const shared=buildRegistryPublicationPlan(input,{...snapshot,gridOwners:[{...owner,company_id:null}]})
    expect(shared.entries.find(r=>r.edielId==='70104')?.reasons).toEqual(['gas_only'])
  })
  it('binds subaddress and destination separately per family and never exposes recipients',()=>{
    const source=company('70101')
    const result=build(source)
    const prodat=result.routes[0]
    expect(prodat).toEqual({edielId:'70101',family:'PRODAT',status:'candidate',reason:null,routeSha256:expect.stringMatching(/^[a-f0-9]{64}$/)})
    const different=build(source.replace('in@example','new@example'))
    expect(different.routes[0].routeSha256).not.toEqual(prodat.routeSha256)
    expect(different.routes[1]).toEqual(result.routes[1])
    const sub=build(source.replace('</EDIFACTDetails>','<Subaddress>ABC</Subaddress></EDIFACTDetails>'))
    expect(sub.routes[0].routeSha256).not.toEqual(prodat.routeSha256)
    expect(JSON.stringify(result)).not.toMatch(/example|555555|sourceFragment|Provkraft|smtp/i)
    expect(build(source)).toEqual(result)
  })
  it('holds only the affected family when a separate mandate is necessary',()=>{
    const result=build(company('70101').replace('70101</InterchangePartyId>','80101</InterchangePartyId>'))
    expect(result.routes[0]).toMatchObject({status:'held',reason:'mandate_required',routeSha256:null})
    expect(result.routes[1]).toMatchObject({status:'candidate',reason:null})
  })
  it('does not use a partial or empty upload to close every route',()=>{
    expect(()=>buildRegistryPublicationPlan([],snapshot)).toThrow('electricity_required')
    const a=parse(company('70101'))[0]
    expect(()=>buildRegistryPublicationPlan([{...a,edielId:null}],snapshot)).toThrow('identified_actor_required')
  })
  it.each(['test_counterparty','ediel_portal'])('holds special role %s even with an active owner role',role=>{
    const input=parse(company('70101')+company('70102',['Netowner',role]))
    const result=buildRegistryPublicationPlan(input,{...snapshot,actors:[{...old('70101'),roles:[role,'grid_owner']}]})
    expect(result.entries.map(e=>e.reasons)).toEqual([['test_actor'],['test_actor']])
    expect(result.routes).toHaveLength(4)
    expect(result.routes.every(r=>r.status==='held')).toBe(true)
  })
  it('reassesses prior CSV balance responsible parties including lost roles',()=>{
    const input=parse(company('70101',['BalanceResponsible'])+company('70102'))
    const records=['70101','70102','70103'].map(id=>({...old(id),roles:['balance_responsible_party']}))
    const result=buildRegistryPublicationPlan(input,{...snapshot,actors:records})
    expect(result.entries.filter(row=>row.role==='balance_responsible').map(row=>row.reasons))
      .toEqual([[],['role_missing'],['missing_actor']])
  })
  it('keeps legal characters when comparing new, actor and shared owner numbers',()=>{
    const input=parse(company('70101')+company('70102')+company('70103')+company('70104'))
    for(const i of [0,3]) input[i].raw.declaredOrgNumber='X555555-5555'
    const records=[old('70101'),{...old('70102'),orgNumber:'X5555555555'},old('70103')]
    const owner={id:'owner',name:'Provkraft',ediel_id:'70103',company_id:null,org_number:'X555555-5555',
      communication_email:null,default_prodat_subaddress:null,default_utilts_subaddress:null,
      is_active:true,verified_for_customer_flow:true,environment:'production'}
    const result=buildRegistryPublicationPlan(input,{...snapshot,actors:records,gridOwners:[owner]})
    expect(result.entries.map(e=>e.reasons)).toEqual([['legal_identity_changed'],['legal_identity_changed'],['owner_identity_changed'],['legal_identity_changed']])
    expect(result.routes.every(r=>r.status==='held')).toBe(true)
    const inputXml=company('70101').replace('555555-5555','X555555-5555')
    expect(build(inputXml).entries[0].status).toBe('held')
    expect(build(inputXml.replace('X555555-','555 555-')).entries[0].status).toBe('candidate')
  })
})
