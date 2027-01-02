import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { previewElectricityChanges } from '@/lib/actor-registry/previewElectricityChanges'
import { buildRegistryFileReview } from '@/lib/actor-registry/registryFileReview'
import { parseActorRegistryXml } from '@/lib/actor-registry/parseActorRegistryXml'

const rpc=vi.hoisted(()=>vi.fn())
vi.mock('server-only',()=>({}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc}}))
const admin='00000000-0000-4000-8000-000000000001'
const id='00000000-0000-4000-8000-000000000002'
const xml=Buffer.from(`<CompanyListMessage><Header GeneratedAt="2026-12-27T15:52:55Z"/>
 <Market Code="EL" CountryCode="SE"><Company><Name>Provnät</Name><Key Type="EdielId">70101</Key>
 <Role>Netowner</Role><EdielAddressing><EDIFACTDetails Type="PRODAT">
 <CommunicationAddress Type="SMTP">prov@example.invalid</CommunicationAddress><PartyId>70101</PartyId>
 <InterchangePartyId>70101</InterchangePartyId></EDIFACTDetails></EdielAddressing></Company></Market></CompanyListMessage>`)
const snapshot={snapshotHash:'b'.repeat(64),actors:[],unidentified:[],gridOwners:[]}
const sourceSha256=createHash('sha256').update(xml).digest('hex')
const archive={previewId:id,generatedAt:'2026-12-27T15:52:55Z',receivedAt:'2026-12-27T16:00:00Z',
  sourceSha256,snapshotSha256:snapshot.snapshotHash,planSha256:'c'.repeat(64),
  reviewPlan:buildRegistryFileReview(parseActorRegistryXml(xml.toString('utf8')),snapshot)}
const record={actor:['Provnät',null,null,'SE','active',null,'xml_import',false,false,'created','EL',['grid_owner']],
  identifiers:[],roles:[],aliases:[],routes:[],markets:[['EL',sourceSha256]]}
const change={id:'70101',change:'new',before:null,after:record}
const receipt={previewId:id,published:false,decisionId:null,bindingSha256:'d'.repeat(64),
  recordsSha256:'f'.repeat(64),effects:[change]}
function arrange(reply:unknown,failed=false) {
  rpc.mockReset().mockImplementation(async (name:string,args:Record<string,unknown>)=>{
    expect(args.p_actor_user_id).toBe(admin)
    switch (name) {
      case 'ediel_read_registry_preview_v1': return {data:archive}
      case 'ediel_registry_review_source_v1': return {data:{sourceSha256,sourceBase64:xml.toString('base64')}}
      case 'ediel_registry_review_snapshot_v1': return {data:snapshot}
      case 'ediel_preview_registry_changes_v1':
        expect(args.p_preview_id).toBe(id)
        expect(args.p_recomputed_plan).toEqual(archive.reviewPlan)
        expect(args.p_records).toMatchObject([{edielId:'70101',market:'EL',certificates:[]}])
        return failed?{error:{message:'private detail'}}:{data:reply}
      default: throw Error('unexpected RPC '+name)
    }
  })
}
it('projects only visible fields for an archived file, without publishing or approving it', async()=>{
  arrange(receipt)
  const result=await previewElectricityChanges(admin,id)
  expect(result.effects[0].fields).toContainEqual({label:'Namn',before:[],after:['Provnät']})
  expect(JSON.stringify(result)).not.toMatch(/raw|CompanyListMessage|sourceFragment|sourceBase64|recordsSha256|p_actor_user_id/)
  expect(rpc.mock.calls.filter(([name])=>name==='ediel_preview_registry_changes_v1')).toHaveLength(1)
})
it('only shows changed fields for an existing actor',async()=>{
  arrange({...receipt,effects:[{...change,change:'changed',before:{...record,actor:['Gammalt namn',...record.actor.slice(1)]}}]})
  expect((await previewElectricityChanges(admin,id)).effects[0].fields).toEqual([
    {label:'Namn',before:['Gammalt namn'],after:['Provnät']},
  ])
})
it.each([{published:true},{decisionId:id},{previewId:admin},{effects:[]},{effects:[change,change]},
  {effects:[{...change,id:'70202'}]},{effects:[{...change,after:{...record,raw:'private'}}]},
  {effects:[{...change,change:'changed'}]},{effects:[{...change,change:'changed',before:record}]}])(
  'rejects unexpected effects or a mismatched receipt %#',async patch=>{
    arrange({...receipt,...patch})
    await expect(previewElectricityChanges(admin,id)).rejects.toThrow('registry_effects_unconfirmed')
  })
it('does not forward database errors from the simulator',async()=>{
  arrange(null,true)
  await expect(previewElectricityChanges(admin,id)).rejects.toThrow(/^registry_effects_unconfirmed$/)
})
it('displays the SQL route fields with exact endpoint and explicit empty, null and boolean values',async()=>{
  const route={
    market:'EL',environment:'production',family:'PRODAT',reference:null,address:'inbox@example.invalid',subaddress:'',
    wire:'a'.repeat(64),status:'needs_review',source:'xml_import',validFrom:null,validTo:null,verified:true,
    autoSend:false,requiresPoa:false,conflict:null,requiresMandate:null,subaddressStatus:null,type:'SMTP',
    partyId:'70101',partyQualifier:null,partyResponsible:null,interchangeId:'70101',interchangeQualifier:null,
    charset:null,syntax:null,blankReview:true,sourceSha256,
  }
  arrange({...receipt,effects:[{...change,after:{...record,routes:[route]}}]})
  const result=await previewElectricityChanges(admin,id)
  const detail=result.effects[0].fields.find(f=>f.label==='Meddelandevägar')?.after[0]
  for (const text of ['Adress inbox@example.invalid','Underadress Tomt fält','Verifierad Ja',
    'Automatisk sändning Nej','Referens Ej angivet','Status Behöver granskas','Källa Fil från Edielportalen',
    'Miljö Produktion','Kommunikationssätt E-post','Marknad El']) expect(detail).toContain(text)
  // The checksums are kept, but in their own folded field.
  expect(detail).not.toMatch(/needs_review|xml_import|kontrollsumma|a{64}/)
  expect(result.effects[0].fields.find(f=>f.label==='Kontrollsummor')?.after.join()).toContain('PRODAT inbox@example.invalid Adressens kontrollsumma '+'a'.repeat(64))
  arrange({...receipt,effects:[{...change,after:{...record,routes:[{...route,metadata:{hidden:'private'}}]}}]})
  await expect(previewElectricityChanges(admin,id)).rejects.toThrow('registry_effects_unconfirmed')
})

const held={before:[],after:[],reason:'certificate',families:[],newOwner:false}
const owner={name:'Provnät',code:'70101',edielId:'70101',country:'SE',orgNumber:null,organizationNumber:null,
  source:'xml_import',active:true,lifecycle:'active',address:'prov@example.invalid',prodatSubaddress:'',
  utiltsSubaddress:null,actor:'70101',routes:['a'.repeat(64)],actorStatus:'verified',review:false,
  reviewReason:null,status:'verified',reasons:[],scope:'EL',excluded:false,customer:true,switch:true,prodat:true,utilts:false}
const ownerReceipt=(owners:unknown)=>({...receipt,effects:[{version:2,actors:[change],
  ownerResults:{baseline:'e'.repeat(64),owners}}]})
it('shows a stopped network owner without disclosing the internal baseline',async()=>{
  arrange(ownerReceipt({'70101':held}))
  const result=await previewElectricityChanges(admin,id)
  expect(result.effects[0].fields.at(-1)?.after).toEqual(['Det saknas ett användbart certifikat för avtalsärenden.'])
  expect(JSON.stringify(result)).not.toContain('e'.repeat(64))
})
it('shows only verified owner fields and distinguishes review from send rights',async()=>{
  arrange(ownerReceipt({'70101':{before:[],after:[owner],reason:null,families:['PRODAT'],newOwner:true}}))
  const result=await previewElectricityChanges(admin,id)
  const detail=JSON.stringify(result.effects[0].fields)
  expect(detail).toContain('Kommunikationsadress prov@example.invalid')
  expect(detail).toContain('Underadress för avtalsärenden Tomt fält')
  expect(detail).toContain('Källa Fil från Edielportalen · Aktiv Ja · Livscykel Aktiv')
  const main=result.effects[0].fields.find(f=>f.label==='Nätägare')
  expect(JSON.stringify(main)).not.toMatch(/xml_import|a{64}/)
  expect(result.effects[0].fields).toContainEqual({label:'Kontrollsummor',before:[],after:['Nätägarens väg '+'a'.repeat(64)]})
  expect(detail).toContain('Sändrätten kontrolleras separat.')
})
it.each([{}, {'70102':held}, {'70101':{...held,reason:'unknown'}}, {'70101':{...held,privateData:'hidden'}},
  {'70101':{...held,families:['PRODAT']}},{'70101':{...held,reason:null,families:['UTILTS'],newOwner:true,after:[owner]}},
  {'70101':{...held,reason:null,families:['PRODAT'],newOwner:true,after:[{...owner,actor:'70202'}]}}])(
  'rejects incomplete or unbound owner results %#',async owners=>{
    arrange(ownerReceipt(owners))
    await expect(previewElectricityChanges(admin,id)).rejects.toThrow('registry_effects_unconfirmed')
  })
it('translates roles and codes but never a name, and shows a change that is only a checksum',async()=>{
  const roles=[['grid_owner','xml_import',true,'EL']], aliases=[['system','xml_import',1,false]]
  const before={...record,roles,aliases,markets:[['EL','b'.repeat(64)]]}
  arrange({...receipt,effects:[{...change,after:{...before}}]})
  const text=JSON.stringify((await previewElectricityChanges(admin,id)).effects[0].fields)
  expect(text).toContain('Roll Nätägare · Källa Fil från Edielportalen · Aktiv Ja · Marknad El')
  expect(text).toContain('Namn system · Källa Fil från Edielportalen')
  expect(text).not.toMatch(/grid_owner|xml_import/)
  arrange({...receipt,effects:[{...change,change:'changed',before,after:{...before,markets:[['EL','c'.repeat(64)]]}}]})
  expect((await previewElectricityChanges(admin,id)).effects[0].fields).toEqual([
    {label:'Kontrollsummor',before:['Källfil för El '+'b'.repeat(64)],after:['Källfil för El '+'c'.repeat(64)]}])
})
const row=(patch:Record<string,unknown>)=>({...record,roles:[['grid_owner','companies_xml',true,'EL']],routes:[route(patch)]})
const route=(patch:Record<string,unknown>)=>({
  market:'EL',environment:'production',family:'PRODAT',reference:null,address:'inbox@example.invalid',subaddress:null,
  wire:'a'.repeat(64),status:'active',source:'companies_xml',validFrom:null,validTo:null,verified:true,
  autoSend:false,requiresPoa:false,conflict:null,requiresMandate:null,subaddressStatus:null,type:'smtp',
  partyId:'70101',partyQualifier:null,partyResponsible:null,interchangeId:'70101',interchangeQualifier:null,
  charset:null,syntax:null,blankReview:null,sourceSha256,...patch,
})
const compare=async(before:unknown,after:unknown)=>{
  arrange({...receipt,effects:[{...change,change:'changed',before,after}]})
  return (await previewElectricityChanges(admin,id)).effects[0].fields
}
it.each([
  ['source','companies_xml','xml_import','Källa Fil från Edielportalen'],
  ['type','smtp','SMTP','Kommunikationssätt E-post'],
])('shows an only change of %s between codes with the same words',async(key,from,to,words)=>{
  const fields=await compare(row({[key]:from}),row({[key]:to}))
  expect(fields.map(f=>f.label)).toEqual(['Meddelandevägar'])
  expect(fields[0].before[0]).toContain(words+' ('+from+')')
  expect(fields[0].after[0]).toContain(words+' ('+to+')')
})
it('shows the code of an equal label also for a role and next to another change',async()=>{
  const before=row({}), after={...row({source:'xml_import',address:'new@example.invalid'}),
    roles:[['Netowner','companies_xml',true,'EL']]}
  const fields=await compare(before,after)
  const text=(label:string)=>fields.find(f=>f.label===label)
  expect(text('Roller')).toEqual({label:'Roller',before:['Roll Nätägare (grid_owner) · Källa Fil från Edielportalen · Aktiv Ja · Marknad El'],
    after:['Roll Nätägare (Netowner) · Källa Fil från Edielportalen · Aktiv Ja · Marknad El']})
  expect(text('Meddelandevägar')?.after[0]).toContain('(xml_import)')
  expect(text('Meddelandevägar')?.after[0]).toContain('new@example.invalid')
  // Codes with different words are shown in words only.
  const plain=await compare(row({status:'active'}),row({status:'blocked'}))
  expect(plain[0].after[0]).toContain('Status Spärrad ·')
  expect(JSON.stringify(plain)).not.toMatch(/blocked|\(active\)|companies_xml/)
})
it('shows the code when only the source of a network owner changes between equal words',async()=>{
  arrange(ownerReceipt({'70101':{before:[{...owner,source:'companies_xml'}],after:[owner],reason:null,families:['PRODAT'],newOwner:false}}))
  const field=(await previewElectricityChanges(admin,id)).effects[0].fields.find(f=>f.label==='Nätägare')
  expect(field?.before[0]).toContain('Fil från Edielportalen (companies_xml)')
  expect(field?.after[0]).toContain('Fil från Edielportalen (xml_import)')
})
it('still stops when nothing stored has changed',async()=>{
  await expect(compare(row({}),row({}))).rejects.toThrow('registry_effects_unconfirmed')
})
