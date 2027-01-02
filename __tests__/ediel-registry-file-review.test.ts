import { createHash } from 'node:crypto'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach,expect,it,vi } from 'vitest'
import { parseActorRegistryXml } from '@/lib/actor-registry/parseActorRegistryXml'
import { buildRegistryFileReview, registryReviewSnapshot } from '@/lib/actor-registry/registryFileReview'
import { archiveReview, readReview, reviewAge } from '@/lib/actor-registry/registryReviewArchive'
import { approveActorFile, previewActorFile } from '@/app/admin/ediel/actors/review/actions'
import ReviewPage from '@/app/admin/ediel/actors/review/page'

const {rpc,access,table} = vi.hoisted(()=>({rpc:vi.fn(),access:vi.fn(),table:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc,from:table}}))
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminActionAccess:access,requirePlatformAdminAccess:access}))
vi.mock('next/navigation',()=>({redirect:(url:string)=>{throw Error(url)}}))

const user='admin-reviewer'
const previewId='00000000-0000-4000-8000-000000000022'
const sourceDate='2025-01-03T03:04:05Z'
const company=(id:string,name='Exempelnät',target=id)=>`<Company>
<Name>${name}</Name><Identifiers><Key Type="EdielId">${id}</Key></Identifiers>
<Roles><Role>Netowner</Role></Roles><EdielAddressing><EDIFACTDetails Type="PRODAT">
<CommunicationAddress Type="SMTP">inbox@example.invalid</CommunicationAddress>
<PartyId>${id}</PartyId><InterchangePartyId>${target}</InterchangePartyId>
</EDIFACTDetails></EdielAddressing></Company>`
const source=(content:string)=>`<CompanyListMessage><Header GeneratedAt="${sourceDate}"/><Market Code="EL" CountryCode="SE">${content}</Market><Market Code="GAS" CountryCode="SE">${company('70101')}${company('70102')}</Market></CompanyListMessage>`
const body=Buffer.from(source(company('70101')+company('70104','Älvnät','70105')))
const sha=(s:Buffer)=>createHash('sha256').update(s).digest('hex')
const receipt={previewId,sourceSha256:sha(body),generatedAt:sourceDate,receivedAt:'2025-01-04T03:04:05Z',snapshotSha256:'c'.repeat(64),planSha256:'d'.repeat(64)}
const owner={id:'owner',name:'Älvnät',company_id:null,ediel_id:'70104',org_number:null,communication_email:null,
  default_prodat_subaddress:null,default_utilts_subaddress:null,is_active:true,verified_for_customer_flow:false,environment:'production'}
const snapshot=registryReviewSnapshot.parse({
  snapshotHash:receipt.snapshotSha256,
  actors:['70101','70102','70103'].map((edielId,i)=>({actorId:String(i),edielId,name:'Tidigare namn',countryCode:'SE',
     legalName:'Tidigare namn',svkId:null,eic:null,market:null,orgNumber:null,roles:['grid_owner'],routes:[]})),
  gridOwners:[owner,{ ...owner,id:'private',company_id:'tenant',name:'Hemligt bolag',ediel_id:'80209',communication_email:'privat@example.invalid' }],
  unidentified:[{actorId:'orphan',name:'Okänt kort'}],
})
const plan=buildRegistryFileReview(parseActorRegistryXml(body.toString()),snapshot)
const archive={...receipt,reviewPlan:plan}
beforeEach(()=>{
  vi.resetAllMocks()
  access.mockResolvedValue({userId:user,companyId:'00000000-0000-4000-8000-000000000077',roles:['super_admin']})
})

it('compares in both directions, keeps gas separate, holds missing owners and keeps mandates visible',()=>{
  expect(plan.gas).toBe(2)
  expect(plan.rows.map(r=>[r.id,r.change])).toEqual([['70101','changed'],['70102','absent'],['70103','absent'],['70104','new'],['','unclear']])
  expect(plan.rows[1].holds).toContain('Finns enbart i gasdelen')
  expect(plan.rows[2].holds).toContain('Saknas i eldelen')
  expect(plan.rows[3].holds).toContain('PRODAT · mandate_required')
  expect(plan.flags).toContainEqual({id:'70104',name:'Älvnät',reason:'PRODAT · mandate_required'})
  expect(JSON.stringify(plan)).not.toMatch(/Hemligt bolag|privat@example|tenant|sourceFragment|CompanyListMessage/)
})
it('includes the last omitted actor even beyond UI page sizes and holds duplicate identities',()=>{
  const actors=Array.from({length:610},(_,n)=>({...snapshot.actors[0],actorId:String(n),edielId:String(40000+n)}))
  const result=buildRegistryFileReview(parseActorRegistryXml(source(company('70104')+company('70104'))),{...snapshot,actors})
  expect(result.rows.filter(x=>x.change==='absent')).toHaveLength(610)
  expect(result.rows.find(x=>x.id==='40609')?.change).toBe('absent')
  expect(result.rows.find(x=>x.id==='70104')?.change).toBe('unclear')
})
it('keeps test actors and duplicate ids visible as exceptions without any permission to send',()=>{
  const result=buildRegistryFileReview(parseActorRegistryXml(source(company('91999')+company('123456'))),snapshot)
  for(const id of ['91999','123456']) expect(result.rows.find(r=>r.id===id)?.holds).toContain('Testpost')
  expect(rpc).not.toHaveBeenCalled()
})
it('uses the original timestamp for the advisory warning and rejects impossible dates',()=>{
  const start=Date.parse(sourceDate)
  expect(reviewAge(sourceDate,start+7*86400000-1)).toEqual({hours:167,warn:false})
  expect(reviewAge(sourceDate,start+7*86400000)).toEqual({hours:168,warn:true})
  expect(()=>reviewAge('',start)).toThrow()
  expect(()=>reviewAge(sourceDate,start-1)).toThrow()
})
it('sends only the exact byte archive and server-built plan to the private RPC',async()=>{
  rpc.mockResolvedValueOnce({data:snapshot}).mockResolvedValueOnce({data:receipt})
  await expect(archiveReview(user,body)).resolves.toBe(previewId)
  expect(rpc.mock.calls).toEqual([
    ['ediel_registry_review_snapshot_v1',{p_actor_user_id:user}],
    ['ediel_archive_registry_preview_v1',{p_actor_user_id:user,p_source_base64:body.toString('base64'),
      p_source_sha256:sha(body),p_snapshot_sha256:snapshot.snapshotHash,p_review_plan:plan}],
  ])
})
it('rejects altered receipts, a partial snapshot and a file without electricity data',async()=>{
  rpc.mockResolvedValueOnce({data:snapshot}).mockResolvedValueOnce({data:{...receipt,sourceSha256:'e'.repeat(64)}})
  await expect(archiveReview(user,body)).rejects.toThrow('registry_review_receipt_mismatch')
  rpc.mockResolvedValueOnce({data:{...snapshot,unidentified:undefined}})
  await expect(archiveReview(user,body)).rejects.toThrow()
  rpc.mockResolvedValueOnce({data:snapshot})
  await expect(archiveReview(user,Buffer.from(source('')))).rejects.toThrow('registry_review_electricity_required')
  expect(rpc).toHaveBeenCalledTimes(4)
})
it('requires superadmin for the form, page and action without accepting an actor in the form',async()=>{
  access.mockResolvedValue({userId:user,roles:['platform_admin']})
  const form=new FormData()
  form.set('source',new File([new Uint8Array(body)],'companies.xml'))
  form.set('userId','someone-else')
  await expect(previewActorFile(form)).rejects.toThrow('/admin/ediel/actors')
  await expect(ReviewPage({searchParams:Promise.resolve({preview:previewId})})).rejects.toThrow('/no-access?konto=superadmin')
  expect(rpc).not.toHaveBeenCalled()
})
it('does not trust a stale comparison or a different receipt id',async()=>{
  rpc.mockResolvedValueOnce({data:{...archive,previewId:'00000000-0000-4000-8000-000000000033'}})
  await expect(readReview(user,previewId)).rejects.toThrow('registry_review_invalid')
  rpc.mockResolvedValueOnce({data:archive}).mockResolvedValueOnce({data:{...snapshot,snapshotHash:'d'.repeat(64)}})
  const html=renderToStaticMarkup(await ReviewPage({searchParams:Promise.resolve({preview:previewId})}))
  for(const label of ['Registret har ändrats','Kontrollera ombud','Saknas i eldelen','70103','Älvnät',receipt.sourceSha256])expect(html).toContain(label)
  expect(html).not.toMatch(/Hemligt bolag|privat@example|Godkänn och importera|CompanyListMessage/)
  expect(rpc.mock.calls[1]).toEqual(['ediel_read_registry_preview_v1',{p_actor_user_id:user,p_preview_id:previewId}])
})
it('rejects duplicate upload fields, reads file from the request and ignores a forged apply mode',async()=>{
  const form=new FormData()
  const file=new File([new Uint8Array(body)],'companies.xml')
  form.append('source',file)
  form.append('source',file)
  await expect(previewActorFile(form)).rejects.toThrow('error=file')
  expect(rpc).not.toHaveBeenCalled()
  form.set('source',file)
  form.set('importMode','apply')
  rpc.mockResolvedValueOnce({data:snapshot}).mockResolvedValueOnce({data:receipt})
  await expect(previewActorFile(form)).rejects.toThrow('preview='+previewId)
  expect(rpc).toHaveBeenCalledTimes(2)
  expect(rpc.mock.calls[1][0]).toBe('ediel_archive_registry_preview_v1')
})

it('preserves legal prefixes instead of treating different legal parties as equal',()=>{
  const actors=parseActorRegistryXml(source(company('70101').replace('</Identifiers>','<Key Type="OrgNo">SE12345</Key></Identifiers>')))
  const result=buildRegistryFileReview(actors,{...snapshot,actors:[{...snapshot.actors[0],orgNumber:'12345'}]})
  expect(result.rows[0].changed).toContain('Organisationsnummer')
  expect(result.rows[0].after[0].Organisationsnummer).toBe('SE12345')
})
it('never proposes the last duplicate or a name-only association with a nameless id',()=>{
  const a=company('70104','Älvnät'),b=company('70104','Annan')
  for(const order of [a+b,b+a]){
    const result=buildRegistryFileReview(parseActorRegistryXml(source(order)),snapshot)
    expect(result.owners).toEqual([])
    expect(result.rows.find(row=>row.id==='70104')?.holds).toContain('Flera rader med samma id')
  }
  const orphan={...owner,ediel_id:null}
  const result=buildRegistryFileReview(parseActorRegistryXml(source(a)),{...snapshot,gridOwners:[orphan]})
  expect(result.owners).toEqual([])
  expect(result.flags.some(x=>x.reason.includes('id saknas'))).toBe(true)
})

it('separates known market changes from missing historical market evidence and reports omitted supplier routes',()=>{
  const changed=company('70101').replace('Netowner','PowerSupplier').replace('</EdielAddressing>',
    '<EDIFACTDetails Type="PRODAT"><PartyId>70101</PartyId></EDIFACTDetails></EdielAddressing>')
  const actors=parseActorRegistryXml(source(changed))
  const result=buildRegistryFileReview(actors,{...snapshot,actors:[{...snapshot.actors[0],market:'GAS'}]})
  expect(result.rows[0].changed).toContain('Marknad')
  expect(result.rows[0].holds).toContain('Annan marknad i registret')
  expect(result.rows[0].holds.join(' ')).toContain('ofullständiga')
  expect(plan.rows[0].holds).toContain('Tidigare marknad saknar källbevis')
  expect(JSON.stringify(result)).not.toContain('EDIFACTDetails')
})

it('compares legal identity separately and never proposes test parties under a normal display name',()=>{
  const record=company('70104',owner.name)
  const incoming=(name:string)=>parseActorRegistryXml(source(record.replace('</Name>','</Name><LegalName>'+name+'</LegalName>')))
  const existing={...snapshot,actors:[{...snapshot.actors[0],edielId:'70104',name:owner.name,legalName:'Första AB'}]}
  const result=buildRegistryFileReview(incoming('Andra AB'),existing)
  expect(result.rows[0].changed).not.toContain('Namn')
  expect(result.rows[0].changed).toContain('Juridiskt namn')
  expect(result.rows[0].holds).toContain('Kontrollera juridisk identitet')
  expect(result).not.toHaveProperty('ownerPlanSha256')
  const dummy=buildRegistryFileReview(incoming('Dummy AB'),existing)
  expect(dummy.rows[0].holds).toContain('Testpost')
  expect(dummy.owners).toEqual([])
  expect(buildRegistryFileReview(parseActorRegistryXml(source(record)),existing).rows[0].after[0]['Juridiskt namn']).toBe(owner.name)
})

it('isolates malformed route details on the recorded preview',async()=>{
  const invalid=structuredClone(archive)
  invalid.reviewPlan.rows[0].after[0]['Väg PRODAT']='invalid'
  rpc.mockResolvedValueOnce({data:invalid}).mockResolvedValueOnce({data:snapshot})
  const html=renderToStaticMarkup(await ReviewPage({searchParams:Promise.resolve({preview:previewId})}))
  expect(html).toContain('Vägen kan inte läsas')
  expect(html).toContain('70103')
})

const decision = {
  status:'file_approved', published:false, decisionId:'00000000-0000-4000-8000-000000000033',
  approvedAt:'2025-01-05T05:04:03Z', generatedAt:sourceDate, previewId,
  sourceSha256:receipt.sourceSha256,snapshotSha256:receipt.snapshotSha256,planSha256:receipt.planSha256,
}
const approvalForm=()=>{
  const form=new FormData()
  for (const key of ['previewId','sourceSha256','snapshotSha256','planSha256'] as const) form.set(key,receipt[key])
  return form
}
const original={sourceBase64:body.toString('base64').match(/.{1,76}/g)?.join('\n'),sourceSha256:receipt.sourceSha256}
const renderReview=async (data:unknown)=>{
  rpc.mockResolvedValueOnce({data:archive}).mockResolvedValueOnce({data:snapshot}).mockResolvedValueOnce({data})
  return renderToStaticMarkup(await ReviewPage({searchParams:Promise.resolve({preview:previewId})}))
}
// Records every filter, so that the receipt can only come from the shared, committed audit row.
function savedRows(rows:Record<string,unknown>) {
  const asked:unknown[][]=[]
  table.mockImplementation((name:string)=>{
    const query:Record<string,unknown>={}
    const reply=async()=>{const row=rows[name] as {data:unknown};return Array.isArray(row.data)||!row.data?row:{...row,data:[row.data]}}
    query.in=(...args:unknown[])=>{asked.push([name,'in',...args]);return reply()}
    for (const step of ['select','is','eq','order','limit']) query[step]=(...args:unknown[])=>{asked.push([name,step,...args]);return query}
    query.maybeSingle=async()=>rows[name]
    return query
  })
  return asked
}
const audit={id:'00000000-0000-4000-8000-000000000044',actor_user_id:'00000000-0000-4000-8000-000000000045',
  created_at:'2026-12-31T11:22:33Z',metadata:{sourceSha256:receipt.sourceSha256}}
const current={...archive,generatedAt:'2026-12-27T15:52:55Z',receivedAt:'2026-12-27T16:00:00Z'}
const reload=async(drift=false)=>{
  rpc.mockResolvedValueOnce({data:current}).mockResolvedValueOnce({data:drift?{...snapshot,snapshotHash:'d'.repeat(64)}:snapshot})
    .mockResolvedValueOnce({data:null})
  return renderToStaticMarkup(await ReviewPage({searchParams:Promise.resolve({preview:previewId})}))
}
const simulate='Visa vad som ändras'
it('offers a comparison when the file has no committed changes',async()=>{
  const asked=savedRows({audit_logs:{data:null,error:null}})
  const html=await reload()
  expect(html).toContain(simulate)
  expect(html).not.toContain('Registerändringarna är genomförda')
  expect(asked).toEqual(expect.arrayContaining([['audit_logs','is','company_id',null],
    ['audit_logs','eq','action','registry_electricity_source_committed'],
    ['audit_logs','eq','metadata->>sourceSha256',receipt.sourceSha256]]))
})
it('shows time, person and receipt after a reload and offers no new comparison',async()=>{
  const asked=savedRows({audit_logs:{data:audit,error:null},user_profiles:{data:{id:audit.actor_user_id,full_name:'Prov Person',email:null},error:null}})
  const html=await reload(true)
  expect(html).toContain('Registerändringarna är genomförda')
  expect(html).toMatch(/2026-12-31 12:22:33[^<]*av Prov Person/)
  expect(html).toContain('Kvitto '+audit.id)
  expect(html).not.toContain(simulate)
  expect(html).not.toContain('Registret har ändrats')
  expect(asked).toContainEqual(['user_profiles','in','id',[audit.actor_user_id]])
})
it('shows the receipt without a selected company and does not read any profile',async()=>{
  access.mockResolvedValue({userId:user,companyId:null,roles:['super_admin']})
  const asked=savedRows({audit_logs:{data:audit,error:null}})
  const html=await reload(true)
  expect(html).toContain('Kvitto '+audit.id)
  expect(html).toContain('välj ett bolag för att se namnet')
  expect(html).not.toContain(simulate)
  expect(asked.some(([name])=>name==='user_profiles')).toBe(false)
})
it('keeps the receipt when the name is unavailable',async()=>{
  savedRows({audit_logs:{data:audit,error:null},user_profiles:{data:null,error:{message:'private'}}})
  const html=await reload(true)
  expect(html).toContain('Kvitto '+audit.id)
  expect(html).toContain('en administratör (namnet kunde inte hämtas)')
})
it.each([{data:null,error:{message:'private'}},{data:{...audit,metadata:{sourceSha256:'e'.repeat(64)}},error:null}])(
  'offers no comparison when the receipt cannot be verified %#',async reply=>{
    savedRows({audit_logs:reply})
    const html=await reload()
    expect(html).toContain('Det går inte att se om ändringarna redan är sparade')
    expect(html).not.toContain(simulate)
    expect(html).not.toMatch(/private|är genomförda/)
  })
it('offers a single source decision for all companies and roles and never offers to publish or send',async()=>{
  const html=await renderReview(null)
  expect(html.match(/Godkänn hela filen/g)).toHaveLength(1)
  expect(html).toContain('alla bolag och roller')
  expect(html).toContain(receipt.planSha256)
  expect(html).not.toContain('Godkänn och importera')
  expect(html).not.toContain(original.sourceBase64!.slice(0,40))
  const approved=await renderReview(decision)
  expect(approved).toContain('Filen godkändes')
  expect(approved).toContain('Det här kvittot gäller bara filen. Genomförda registerändringar har ett separat kvitto.')
  expect(approved).not.toContain('Registret har inte ändrats')
  expect(approved).toContain(decision.decisionId)
  expect(approved).not.toContain('Godkänn hela filen')
  expect(rpc.mock.calls.at(-1)).toEqual(['ediel_registry_file_decision_v1',{p_actor_user_id:user,p_preview_id:previewId}])
})
it('reloads original bytes and recomputes the plan on the server for exactly one approval, without an import',async()=>{
  const form=approvalForm()
  form.set('actorUserId','someone-else')
  form.set('plan','{}')
  form.set('mode','publish')
  rpc.mockResolvedValueOnce({data:original}).mockResolvedValueOnce({data:snapshot}).mockResolvedValueOnce({data:decision})
  await expect(approveActorFile(form)).rejects.toThrow('/admin/ediel/actors/review?preview='+previewId)
  expect(rpc.mock.calls).toEqual([
    ['ediel_registry_review_source_v1',{p_actor_user_id:user,p_preview_id:previewId}],
    ['ediel_registry_review_snapshot_v1',{p_actor_user_id:user}],
    ['ediel_approve_registry_preview_v1',{p_actor_user_id:user,p_preview_id:previewId,p_source_sha256:receipt.sourceSha256,
      p_snapshot_sha256:receipt.snapshotSha256,p_plan_sha256:receipt.planSha256,p_recomputed_plan:plan}],
  ])
})
it('denies a second hash, missing fields and an unauthorized attempt without reading the file',async()=>{
  const form=approvalForm()
  form.append('planSha256',receipt.planSha256)
  await expect(approveActorFile(form)).rejects.toThrow('error=decision')
  form.delete('planSha256')
  await expect(approveActorFile(form)).rejects.toThrow('error=decision')
  access.mockResolvedValueOnce({userId:user,roles:['platform_admin']})
  await expect(approveActorFile(approvalForm())).rejects.toThrow('/admin/ediel/actors')
  expect(rpc).not.toHaveBeenCalled()
})
it('halts before approval if the stored bytes or the current snapshot differ',async()=>{
  rpc.mockResolvedValueOnce({data:{...original,sourceBase64:Buffer.from('other').toString('base64')}})
  await expect(approveActorFile(approvalForm())).rejects.toThrow('error=decision')
  rpc.mockResolvedValueOnce({data:original}).mockResolvedValueOnce({data:{...snapshot,snapshotHash:'f'.repeat(64)}})
  await expect(approveActorFile(approvalForm())).rejects.toThrow('error=decision')
  expect(rpc.mock.calls.map(c=>c[0])).not.toContain('ediel_approve_registry_preview_v1')
})
it('keeps the comparison visible but withholds approval if the decision cannot be verified',async()=>{
  const html=await renderReview({...decision,planSha256:'7'.repeat(64)})
  expect(html).toContain('Jämförelse per Ediel-id')
  expect(html).toContain('Filbeslutet kan inte bekräftas')
  expect(html).toContain('GX-AKTOR-FILBESLUT')
  expect(html).toContain('Upprepa inte åtgärden')
  expect(html).not.toMatch(/Godkänn hela filen|Filen godkändes|Visa vad som ändras/)
  rpc.mockResolvedValueOnce({data:original}).mockResolvedValueOnce({data:snapshot})
    .mockResolvedValueOnce({data:{...decision,published:true}})
  await expect(approveActorFile(approvalForm())).rejects.toThrow('error=decision')
})

it('counts electricity rows only once across overlapping roles and includes test rows only as warnings', async()=>{
  const included=company('91109').replace('<Role>Netowner</Role>', '<Role>PowerSupplier</Role><Role>BalanceResponsible</Role><Role>SystemSupplier</Role>')
  const outside=company('70299').replace('Netowner','SystemSupplier')
  const rows=parseActorRegistryXml(source(company('70298')+included+outside))
  const result=buildRegistryFileReview(rows,snapshot)
  expect(result.electricity).toBe(3)
  expect(result.gas).toBe(2)
  expect(result.roleScope).toEqual({included:2,outside:1,narrowed:1,owners:1,suppliers:1,balancing:1,test:1})
  expect(result.rows.find(row=>row.id==='91109')?.holds).toContain('Testpost')
  rpc.mockResolvedValueOnce({data:{...archive,reviewPlan:result}}).mockResolvedValueOnce({data:snapshot}).mockResolvedValueOnce({data:null})
  const html=renderToStaticMarkup(await ReviewPage({searchParams:Promise.resolve({preview:previewId})}))
  expect(html).toContain('2 av 3 elposter')
  expect(html).toContain('1 utanför urvalet')
  expect(html).toContain('Testposter i urvalet 1')
  expect(html).toContain('Godkänn hela filen som underlag')
  expect(html).toContain('Flera roller kan finnas på samma post')
})

it('retains an older copy without a role summary for reading only',async()=>{
  const past=structuredClone(archive)
  delete past.reviewPlan.roleScope
  rpc.mockResolvedValueOnce({data:past}).mockResolvedValueOnce({data:snapshot}).mockResolvedValueOnce({data:null})
  const html=renderToStaticMarkup(await ReviewPage({searchParams:Promise.resolve({preview:previewId})}))
  expect(html).toContain('70104')
  expect(html).toContain('saknar rollurval')
  expect(html).not.toContain('Godkänn hela filen')
  expect(rpc.mock.calls.map(([name])=>name)).toEqual([
    'ediel_read_registry_preview_v1','ediel_registry_review_snapshot_v1','ediel_registry_file_decision_v1',
  ])
})

it('shows a case-only change when the saved route address differs from the normalized import',()=>{
  const rows=parseActorRegistryXml(source(company('70101')))
  const route=rows[0].routes[0]
  const actor={...snapshot.actors[0],routes:[{
    messageFamily:'PRODAT',environment:'production',applicationReference:null,subaddress:null,
    communicationType:'SMTP',communicationAddress:'Inbox@example.invalid',partyId:'70101',interchangePartyId:'70101',
    partyIdQualifier:null,partyIdResponsible:null,interchangeIdQualifier:null,ediCharset:null,ediSyntax:null,
  }]}
  expect(route.communicationAddress).toBe('inbox@example.invalid')
  const result=buildRegistryFileReview(rows,{...snapshot,actors:[actor]})
  expect(result.rows[0].before[0]['Väg PRODAT']).toContain('Inbox@example.invalid')
  expect(result.rows[0].after[0]['Väg PRODAT']).toContain('inbox@example.invalid')
  expect(result.rows[0].changed).toContain('Väg PRODAT')
})

it('reviews the exact roles and both route families before one file decision',async()=>{
  expect(plan.publication?.entries).toEqual(expect.arrayContaining([
    expect.objectContaining({edielId:'70102',role:'grid_owner',status:'held',reasons:['gas_only']}),
    expect.objectContaining({edielId:'70103',role:'grid_owner',status:'held',reasons:['missing_actor']}),
  ]))
  expect(plan.publication?.routes).toHaveLength(8)
  expect(plan.publication?.routes.find(r=>r.edielId==='70104'&&r.family==='PRODAT'))
    .toMatchObject({status:'held',reason:'mandate_required',routeSha256:null})
  const html=await renderReview(null)
  expect(html).toContain('Omprövning av roller och vägar')
  expect(html).toContain('Saknas i filen')
  expect(html).toContain('Bara gas')
  expect(html).not.toContain('Hemligt bolag')
  expect(html).not.toContain('80209')
  expect(html).not.toContain('routeSha256')
  expect(html.match(/Godkänn hela filen/g)).toHaveLength(1)
})
it('previews older files and test-only sources without allowing a publication decision',async()=>{
  const past=structuredClone(archive)
  delete past.reviewPlan.publication
  const testBody=Buffer.from(source(company('91109')))
  const testPlan=buildRegistryFileReview(parseActorRegistryXml(testBody.toString()),snapshot)
  expect(testPlan.publication).toBeUndefined()
  for (const data of [past,{...archive,reviewPlan:testPlan}]) {
    rpc.mockResolvedValueOnce({data}).mockResolvedValueOnce({data:snapshot}).mockResolvedValueOnce({data:null})
    const html=renderToStaticMarkup(await ReviewPage({searchParams:Promise.resolve({preview:previewId})}))
    expect(html).toContain('Jämförelse per Ediel-id')
    expect(html).toContain('saknar underlag för omprövning')
    expect(html).not.toContain('Godkänn hela filen')
  }
  rpc.mockResolvedValueOnce({data:{sourceBase64:testBody.toString('base64'),sourceSha256:sha(testBody)}}).mockResolvedValueOnce({data:snapshot})
  const form=approvalForm()
  form.set('sourceSha256',sha(testBody))
  await expect(approveActorFile(form)).rejects.toThrow('error=decision')
  expect(rpc.mock.calls.map(([name])=>name)).not.toContain('ediel_approve_registry_preview_v1')
})
