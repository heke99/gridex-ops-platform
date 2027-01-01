import {renderToStaticMarkup} from 'react-dom/server'
import {beforeEach, expect, it, vi} from 'vitest'
import RecipientPreviewPage from '@/app/admin/ediel/certificate-trust/platform/recipients/page'

const {access,admin,rpc,from,select,eq,is,not,single}=vi.hoisted(()=>({
  access:vi.fn(),admin:vi.fn(),rpc:vi.fn(),from:vi.fn(),select:vi.fn(),eq:vi.fn(),is:vi.fn(),not:vi.fn(),single:vi.fn(),
}))
vi.mock('server-only',()=>({}))
vi.mock('next/navigation',()=>({notFound:()=>{throw Error('not_found')}}))
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminAccess:access,requirePlatformAdminActionAccess:admin}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc,from}}))
vi.mock('@/lib/ediel/security/publishedRecipientBatchReview',()=>{throw Error('no catalog')})
vi.mock('@/lib/ediel/security/publishedRecipientRegistration',()=>{throw Error('no registration')})

const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const userId=id(1),companyId=id(2),planId=id(3)
const login={userId,companyId,isAdmin:true,isPlatformAdmin:true,roles:[]}
const company={id:companyId,legal_name:'Bolag <script> AB',name:'Reservnamn',lifecycle_status:'active'}
const auth='ediel_list_ca_root_decisions_v1',read='ediel_registry_recipient_preview_v1',issuers='ediel_issuer_crl_status_v1',routes='ediel_certificate_route_reviews_v1',changed='ediel_recipient_address_changes_v1'
const root='c'.repeat(64),stamp=Date.parse('2026-12-30T20:01:02.345Z')
const selected=(n:number,inventory='candidate')=>({state:'selected',inventory,
  leaves:['candidate','refresh','unchecked'].includes(inventory)?2:0,
  route:{companyId,planId,routeId:id(100+n),ownerId:id(200+n),actorId:id(300+n),
    market:'EL',role:'Netowner',source:'verified',environment:'production',family:'PRODAT',
    receiverEdielId:String(70000+n),wire:'e'.repeat(64),address:'protected@example.invalid',subaddress:null,
    previousAddress:null,registration:inventory==='existing'?'present':'absent'}})
const fixtures=[selected(1),selected(2,'existing'),selected(3,'absent'),selected(4,'route_mismatch'),
  selected(5,'inventory'),selected(6,'refresh'),{state:'held',reason:'source',receiverEdielId:null},
  {state:'held',reason:'route',receiverEdielId:'70008'},selected(9)]
const ok=(data:unknown)=>({data,error:null})
const lists={ready:false,lists:[
  {version:'v2',sourceId:id(400),approved:true,current:true,fetchedAt:'2026-12-30T19:00:00Z',checkedAt:'2026-12-30T19:00:00Z',nextUpdate:'2026-12-31T19:00:00Z',failureCode:null,failedAt:null},
  {version:'v3',sourceId:id(401),approved:true,current:false,fetchedAt:null,checkedAt:null,nextUpdate:null,failureCode:'crl_host_not_allowed',failedAt:'2026-12-30T19:00:00Z'}]}
const moves={moves:[{receiverEdielId:'80001',key:'d'.repeat(64),certificates:1}],
  reviews:[{receiverEdielId:'80002',problem:'duplicate'},{receiverEdielId:'80003',problem:'address_and_subaddress'}]}
const routeCall=[routes,{p_actor_user_id:userId,p_company_id:companyId}]
const issuerCall=[issuers,{p_actor_user_id:userId}]
const page=(offset:number)=>({companyId,planId,offset,rootsDigest:root,hasPriorPublication:false,
  startedAtMs:stamp+offset,finishedAtMs:stamp+offset+2,total:fixtures.length,rows:fixtures.slice(offset,offset+8)})
async function screen(params:Record<string,string|string[]>={visa:'rapport'}) {
  return renderToStaticMarkup(await RecipientPreviewPage({searchParams:Promise.resolve(params)}))
}
beforeEach(()=>{
  vi.resetAllMocks()
  access.mockResolvedValue(login)
  admin.mockResolvedValue(login)
  const query={select,eq,is,not,maybeSingle:single}
  for (const fn of [from,select,eq,is,not]) fn.mockReturnValue(query)
  single.mockResolvedValue(ok(company))
  rpc.mockImplementation(async(name:string,args:{p_offset:number})=>{
    if(name===auth) return ok([{source:'private evidence'}])
    if(name===issuers) return ok(lists)
    if(name===routes) return ok(moves)
    if(name===changed) return ok([])
    if(name===read) return ok(page(args.p_offset))
    throw Error('unapproved RPC')
  })
})

it.each([{isPlatformAdmin:false,roles:['super_admin']},{isAdmin:false},{userId:''}])(
  'checks the authoritative platform guard before reading anything %j',async patch=>{
    access.mockResolvedValue({...login,...patch})
    await expect(screen()).rejects.toThrow('not_found')
    expect(rpc).not.toHaveBeenCalled()
    expect(from).not.toHaveBeenCalled()
  })
it('honours the access guard redirect without starting a query',async()=>{
  access.mockRejectedValue(Error('login'))
  await expect(screen()).rejects.toThrow('login')
  expect(rpc).not.toHaveBeenCalled()
  expect(from).not.toHaveBeenCalled()
})
it.each([ok(null),ok({}),{data:[],error:'denied'}])('checks global superadmin rights before company access %#',async response=>{
  rpc.mockResolvedValueOnce(response)
  await expect(screen()).rejects.toThrow('not_found')
  expect(rpc.mock.calls).toEqual([[auth,{p_actor_user_id:userId,p_environment:'production'}]])
  expect(from).not.toHaveBeenCalled()
  expect(admin).not.toHaveBeenCalled()
})
it('fails closed on database failure before rendering a company',async()=>{
  rpc.mockRejectedValueOnce(Error('private'))
  await expect(screen()).rejects.toThrow('not_found')
  expect(from).not.toHaveBeenCalled()
})
it.each([{}, {visa:['rapport','rapport']},{visa:'rapport',companyId:id(88)},{visa:'send'}])(
  'does not read the inventory from the entry screen or invalid controls %j',async params=>{
    const html=await screen(params as Record<string,string|string[]>)
    expect(html).toContain('Visa rapport')
    expect(html).not.toContain('70001')
    expect(rpc.mock.calls).toEqual([[auth,{p_actor_user_id:userId,p_environment:'production'}],issuerCall])
    expect(admin).not.toHaveBeenCalled()
  })
it('requires a server-selected company and never accepts one in a query',async()=>{
  access.mockResolvedValue({...login,companyId:null})
  const html=await screen({visa:'rapport',companyId})
  expect(html).toContain('Välj ett bolag')
  expect(from).not.toHaveBeenCalled()
  expect(admin).not.toHaveBeenCalled()
})
it.each([ok(null),ok({...company,id:id(44)}),{data:company,error:'private'}])(
  'never reads the inventory for an unconfirmed company %#',async result=>{
    single.mockResolvedValueOnce(result)
    const html=await screen()
    expect(html).toContain('role="alert"')
    expect(html).not.toMatch(/Bolag &lt;script|private|70001/)
    expect(admin).not.toHaveBeenCalled()
  })
it('renders two redacted pages with their own Swedish reading times for the selected company',async()=>{
  const html=await screen()
  expect(rpc.mock.calls).toEqual([
    [auth,{p_actor_user_id:userId,p_environment:'production'}],
    issuerCall,
    routeCall,
    [changed,routeCall[1]],
    [read,{p_actor_user_id:userId,p_company_id:companyId,p_plan_id:null,p_offset:0}],
    [read,{p_actor_user_id:userId,p_company_id:companyId,p_plan_id:planId,p_offset:8}],
  ])
  expect(from.mock.calls).toEqual([['companies']])
  expect(eq).toHaveBeenCalledWith('id',companyId)
  expect(not).toHaveBeenCalledWith('lifecycle_status','in','(suspended,closing,closed)')
  for(const label of ['Bolag &lt;script&gt; AB','Resultat för 9 rader','Möjliga kopplingar','Redan kontrollerade',
    'Övriga att granska','första publiceringen','Tidigare adress okänd','mellan sidorna',
    'Sida 1 av 2','Sida 2 av 2','21:01:02','2026-12-30T20:01:02.353Z',
    'Ediel-id okänt','annan väg','Certifikatet är redan kontrollerat och har ett kvitto','Sökadressen','har redan certifikat','Hämtad','giltig till','Flytta kopplingen för 80001','Nätägaren finns i två poster','80002',
    'Ediel-id 80003: adressen och underadressen skiljer sig','href="/admin/ediel/actors"',
    'Systemet får inte hämta från utfärdarens katalog ännu','Uppgifter till driften','Vägar kan inte öppnas för sändning ännu','Inget meddelande skickas','ingen rätt att skicka']) expect(html).toContain(label)
  expect(html.match(/70001/g)).toHaveLength(1)
  expect(html.match(/70009/g)).toHaveLength(1)
  expect(html.match(/<button/g)).toHaveLength(3)
  expect(html).not.toMatch(/@|private evidence|00000000-0000-|Reservnamn|<script|Godkänn|Registrera|method="post"/i)
  expect(html).not.toContain(root)
})
it('distinguishes known, changed and unknown prior addresses without showing any of them',async()=>{
  const first=selected(1),second=selected(2)
  const rows=[{...first,route:{...first.route,previousAddress:first.route.address}},
    {...second,route:{...second.route,previousAddress:'old@example.invalid'}},selected(3)]
  rpc.mockResolvedValueOnce(ok([])).mockResolvedValueOnce(ok(lists)).mockResolvedValueOnce(ok(moves)).mockResolvedValueOnce(ok([])).mockResolvedValueOnce(ok({...page(0),hasPriorPublication:true,rootsDigest:null,rows,total:3}))
  const html=await screen()
  for(const label of ['Samma adress','Ändrad adress','Tidigare adress okänd','kunde inte bekräfta någon godkänd utfärdare av certifikat']) {
    expect(html).toContain(label)
  }
  expect(html).not.toMatch(/första publiceringen|@/)
})
it('shows no partial rows, raw errors or zero totals on a failed second page',async()=>{
  rpc.mockResolvedValueOnce(ok([])).mockResolvedValueOnce(ok(lists)).mockResolvedValueOnce(ok(moves)).mockResolvedValueOnce(ok([])).mockResolvedValueOnce(ok(page(0))).mockRejectedValueOnce(Error('private'))
  const html=await screen()
  expect(html).toContain('role="alert"')
  expect(html).not.toMatch(/70001|private|Resultat för|Möjliga kopplingar/)
})
it.each(['suspended','closing','closed',null])('rejects company lifecycle %s before the inventory',async status=>{
  single.mockResolvedValueOnce(ok({...company,lifecycle_status:status}))
  const html=await screen()
  expect(html).toContain('role="alert"')
  expect(html).not.toMatch(/Bolag &lt;script|70001/)
  expect(admin).not.toHaveBeenCalled()
  expect(rpc).toHaveBeenCalledOnce()
})
it('lists grid owners with a new address, without the address or internal ids, and says when it cannot',async()=>{
  const normal=rpc.getMockImplementation()!
  const answer=(value:unknown)=>rpc.mockImplementation((name:string,args:unknown)=>name===changed?Promise.resolve(value):normal(name,args))
  answer(ok([{receiverEdielId:'80004',routeId:id(500),key:'f'.repeat(64)}]))
  const html=await screen()
  for(const label of ['Nätägare som har bytt adress (1)','Hämta nytt certifikat för 80004','den gamla adressen öppnas inte','Kör sedan certifikatkontrollen']) expect(html).toContain(label)
  expect(html).not.toMatch(/@|00000000-0000-/)
  answer({data:null,error:'private'})
  expect(await screen()).toContain('Uppgifterna om nätägare med ny adress kunde inte läsas')
})
