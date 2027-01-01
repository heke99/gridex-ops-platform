import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import PlatformAnalyticsPage from '@/app/admin/platform/analytics/page'

const state = vi.hoisted(() => ({
  fetch: null as typeof fetch | null,
  authorize: vi.fn(),
  usage: [] as unknown[],
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('http://127.0.0.1', 'synthetic', {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: (...args) => state.fetch!(...args) },
  }) }
})
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: state.authorize }))
vi.mock('@/lib/tenant/usageStats', () => ({ listTenantUsageStats: () => state.usage }))
vi.mock('@/app/admin/platform/analytics/actions', () => ({
  rebuildPlatformAnalyticsAction: vi.fn(),
  runPlatformForecastReceiptAction: vi.fn(),
}))

const id = (n: number) => '52993000-0000-4000-8000-' + String(n).padStart(12,'0')
type Company = { id: string; name: string; status: string; created_at: string }
type Stats = {
  openIssues:number; failedEdiel:number; unresolvedEdiel:number; customers:number;
  meteringPoints:number; customerBlockers:number; missingValues:number;
}
const empty: Stats = { openIssues:0, failedEdiel:0, unresolvedEdiel:0, customers:0,
  meteringPoints:0, customerBlockers:0, missingValues:0 }
const calls: Array<{ table:string; company:string|null; url:URL }> = []
let companies: Company[]
let stats: Map<string, Stats>
let missingCount: { table:string; company:string } | null
let rosterCountMissing: boolean
let omitMetricFor: string | null
let responsePageCap: number
let changeRosterOnSecondPage: boolean
let duplicateRosterRow: boolean

function seed(amount:number, values:Record<number, Partial<Stats>>, names:Record<number,string> = {}) {
  companies=Array.from({length:amount},(_,i)=>({
    id:id(i+1), name:names[i+1] ?? 'Bolag '+(i+1), status:'active',
    created_at:new Date(Date.UTC(2026,11,12,12,0,0)-i*3600_000).toISOString(),
  }))
  stats=new Map(companies.map((company,i)=>[company.id,{...empty,...values[i+1]}]))
  // Former independent usage-statistics reader exposes only the newest 250.
  state.usage=companies.slice(0,250).map(company=>({
    companyId:company.id, companyName:company.name, companyStatus:company.status,
    ...stats.get(company.id)!,
  }))
}

async function fixtureFetch(input: Parameters<typeof fetch>[0], init?: RequestInit) {
  const url=new URL(String(input))
  expect(url.origin).toBe('http://127.0.0.1')
  const table=url.pathname.split('/').at(-1) ?? ''
  const companyId=url.searchParams.get('company_id')?.replace(/^eq\./,'') ?? null
  calls.push({table,company:companyId,url})
  if(table==='companies') {
    const withCount=new Headers(init?.headers).get('prefer')?.includes('count=exact')
    const after=url.searchParams.get('id')?.replace(/^gt\./,'') ?? null
    if (after !== null && changeRosterOnSecondPage) {
      const added = { id:id(companies.length+1), name:'Nytt bolag', status:'active', created_at:'2026-12-12T14:00:00Z' }
      companies.push(added)
      stats.set(added.id,empty)
      changeRosterOnSecondPage=false
    }
    const limit=Math.min(responsePageCap,Number(url.searchParams.get('limit') ?? '1000'))
    const offset=Number(url.searchParams.get('offset') ?? '0')
    const available=companies.filter(company=>after===null || company.id>after)
    if(url.searchParams.get('order')?.startsWith('id.')) available.sort((a,b)=>a.id.localeCompare(b.id))
    const selected=available.slice(offset,offset+limit)
    if (duplicateRosterRow && selected.length > 1) selected[1]=selected[0]
    return Response.json(selected,{
      headers:withCount && !rosterCountMissing ? {'content-range':selected.length
        ? `${offset}-${offset+selected.length-1}/${available.length}` : `*/${available.length}`} : {},
    })
  }
  // En äldre databas saknar den samlade räkningen.
  if(table==='gridex_platform_company_counts_v1') return Response.json({code:'PGRST202',message:'saknas'},{status:404})
  expect(companyId).not.toBeNull()
  const values=stats.get(companyId!)
  expect(values).toBeDefined()
  if(table==='company_monthly_metrics') {
    if(companyId===omitMetricFor) return Response.json([])
    return Response.json([{ forecast_kwh:0, actual_kwh:0, metering_values_missing:values?.missingValues,
      failed_metering_requests:0 }])
  }
  expect(init?.method).toBe('HEAD')
  expect(new Headers(init?.headers).get('prefer')).toContain('count=exact')
  if(table===missingCount?.table && companyId===missingCount.company) return new Response(null,{status:400})
  if(table==='customer_blockers') expect(url.searchParams.get('status')).toBe('eq.open')
  const exact=({
    gridex_actionable_data_quality_issues_v:values?.openIssues,
    ediel_messages:url.searchParams.get('status')?.includes('failed') ? values?.failedEdiel : values?.unresolvedEdiel,
    customers:values?.customers, metering_points:values?.meteringPoints, customer_blockers:values?.customerBlockers,
  } as Record<string,number|undefined>)[table]
  expect(exact).toBeDefined()
  return new Response(null,{headers:{'content-range':`*/${exact}`}})
}

beforeEach(()=>{
  calls.length=0
  missingCount=null
  rosterCountMissing=false
  omitMetricFor=null
  responsePageCap=1000
  changeRosterOnSecondPage=false
  duplicateRosterRow=false
  state.authorize.mockReset().mockResolvedValue({email:'synthetic@example.invalid'})
  state.fetch=fixtureFetch
})

async function render() {
  return renderToStaticMarkup(await PlatformAnalyticsPage())
}
function card(html:string,label:string) {
  const value=html.match(new RegExp('>'+label+'</p><p[^>]*>([^<]+)</p>'))?.[1]
  expect(value, 'card '+label).toBeDefined()
  return value
}

it('sums registered open incidents and uses the same definition for the leading company', async()=>{
  seed(2,{1:{openIssues:7,customerBlockers:2,missingValues:4},2:{failedEdiel:12,unresolvedEdiel:2}},{1:'Alfa',2:'Beta'})
  const html=await render()
  expect(card(html,'Öppna avvikelser')).toBe('7')
  expect(card(html,'Bolag med flest öppna avvikelser')).toBe('Alfa')
  expect(card(html,'Misslyckade Ediel')).toBe('12')
  expect(card(html,'Olösta Ediel')).toBe('2')
  expect(card(html,'Kundblockerare')).toBe('2')
  expect(card(html,'Saknade mätvärden')).toBe('4')
})

it('includes the oldest company after 500 in totals and ranking before limiting presentation', { timeout: 20_000 }, async()=>{
  seed(501,{500:{openIssues:9,customers:2},501:{openIssues:99,customers:3,failedEdiel:4}}, {500:'Yngre',501:'Äldsta'})
  const html=await render()
  expect(calls.some(call=>call.table==='gridex_actionable_data_quality_issues_v' && call.company===id(501))).toBe(true)
  expect(card(html,'Öppna avvikelser')).toBe('108')
  expect(card(html,'Bolag med flest öppna avvikelser')).toBe('Äldsta')
  expect(card(html,'Kunder totalt')).toBe('5')
  expect(card(html,'Misslyckade Ediel')).toBe('4')
  expect(html).toContain('Visar 250 av 501 bolag')
  expect(calls.filter(call=>call.table==='companies')).toHaveLength(3)
  expect(calls).toHaveLength(501*7+3+1) // Ett försök att räkna alla bolag samlat.
})

it('shows a verified zero and no leading company even if Ediel alarms exist', async()=>{
  seed(2,{2:{failedEdiel:12}},{1:'Alfa',2:'Beta'})
  const html=await render()
  expect(card(html,'Öppna avvikelser')).toBe('0')
  expect(card(html,'Bolag med flest öppna avvikelser')).toBe('Inga öppna avvikelser')
  expect(card(html,'Misslyckade Ediel')).toBe('12')
})

it('preserves healthy independent counts when another source is unavailable', async()=>{
  seed(2,{1:{openIssues:7},2:{failedEdiel:2}})
  missingCount={table:'gridex_actionable_data_quality_issues_v',company:id(2)}
  omitMetricFor=id(1)
  const html=await render()
  expect(card(html,'Öppna avvikelser')).toBe('Saknas')
  expect(card(html,'Bolag med flest öppna avvikelser')).toBe('Saknas')
  expect(card(html,'Misslyckade Ediel')).toBe('2')
  expect(card(html,'Saknade mätvärden')).toBe('Saknas')
})

it('shows unavailable scope when company inventory cannot be proven complete', async()=>{
  seed(2,{1:{openIssues:7}})
  rosterCountMissing=true
  const html=await render()
  expect(html).toContain('Bolagsunderlaget kunde inte bekräftas')
  expect(calls.filter(call=>call.table!=='companies')).toHaveLength(0)
})

it('does not read platform data when the platform role guard denies access', async()=>{
  seed(1,{1:{openIssues:7}})
  state.authorize.mockRejectedValue(new Error('synthetic platform access denied'))
  await expect(render()).rejects.toThrow('platform access denied')
  expect(calls).toHaveLength(0)
})

it('continues across a PostgREST response cap below the requested roster page size', async()=>{
  seed(25,{25:{openIssues:9}})
  responsePageCap=11
  const html=await render()
  expect(calls.filter(call=>call.table==='companies')).toHaveLength(3)
  expect(card(html,'Öppna avvikelser')).toBe('9')
})

it('withholds totals when the company roster changes size during pagination', async()=>{
  seed(5,{1:{openIssues:5},5:{openIssues:15}})
  responsePageCap=2
  changeRosterOnSecondPage=true
  const html=await render()
  expect(html).toContain('Bolagsunderlaget kunde inte bekräftas')
  expect(calls.filter(call=>call.table!=='companies')).toHaveLength(0)
})

it('treats a confirmed empty roster as zero and has no leading company', async()=>{
  seed(0,{})
  const html=await render()
  expect(card(html,'Öppna avvikelser')).toBe('0')
  expect(card(html,'Kunder totalt')).toBe('0')
  expect(card(html,'Bolag med flest öppna avvikelser')).toBe('Inga öppna avvikelser')
  expect(calls.map(call=>call.table)).toEqual(['companies'])
})

it('independent: keeps a valid UUIDv7 company in the verified primary-key roster', async () => {
  seed(2,{1:{openIssues:7},2:{openIssues:11}},{1:'Alfa',2:'UUIDv7 Bolag'})
  responsePageCap=1
  const previous = companies[1].id
  const next = previous.replace('-4000-','-7000-')
  stats.set(next, stats.get(previous)!)
  stats.delete(previous)
  companies[1] = {...companies[1], id:next}
  const html=await render()
  expect(html.includes('Bolagsunderlaget kunde inte bekräftas')).toBe(false)
  expect(calls.filter(call=>call.table==='companies')).toHaveLength(2)
  expect(calls.some(call=>call.table==='companies' && call.url.searchParams.get('id')==='gt.'+companies[0].id)).toBe(true)
  expect(calls.some(call=>call.table==='gridex_actionable_data_quality_issues_v' && call.company===next)).toBe(true)
  expect(card(html,'Öppna avvikelser')).toBe('18')
  expect(card(html,'Bolag med flest öppna avvikelser')).toBe('UUIDv7 Bolag')
})

it('independent: limits fallback reads to six at a time for one company while preserving all scoped counts', async () => {
  seed(30,{30:{openIssues:9}})
  let maxRequests=0
  let requests=0
  let maxActiveCompanies=0
  const pending = new Map<string,number>()
  state.fetch = async (input,init) => {
    const company = new URL(String(input)).searchParams.get('company_id')
    if (company === null) return fixtureFetch(input,init)
    pending.set(company,(pending.get(company) ?? 0)+1)
    requests++
    maxRequests=Math.max(requests,maxRequests)
    maxActiveCompanies=Math.max(pending.size,maxActiveCompanies)
    try {
      await new Promise(resolve=>setTimeout(resolve,4))
      return await fixtureFetch(input,init)
    } finally {
      requests--
      const left = (pending.get(company) ?? 1)-1
      if (left===0) pending.delete(company)
      else pending.set(company,left)
    }
  }
  const html=await render()
  expect(card(html,'Öppna avvikelser')).toBe('9')
  expect(maxActiveCompanies).toBe(1)
  expect(maxRequests).toBe(6)
  expect(calls.filter(call=>call.company!==null)).toHaveLength(30*7)
})

it('independent: ranks ties deterministically without using other alarm types', async () => {
  seed(3,{1:{openIssues:7,failedEdiel:0},2:{openIssues:7,failedEdiel:100},3:{openIssues:3,unresolvedEdiel:200}},
    {1:'Alfa',2:'Beta',3:'Gamma'})
  const html=await render()
  expect(card(html,'Bolag med flest öppna avvikelser')).toBe('Alfa')
  const ranking=html.split('Bolag med mest avvikelser')[1]
  expect(ranking.indexOf('Alfa')).toBeLessThan(ranking.indexOf('Beta'))
  expect(ranking.indexOf('Beta')).toBeLessThan(ranking.indexOf('Gamma'))
})

it('marks the company forecast cell as Saknas when no monthly metric exists', async () => {
  seed(2,{},{1:'Alfa',2:'Beta'})
  omitMetricFor=id(1)
  const html=await render()
  const row=html.split('<tr>').find(value=>value.includes('/admin/platform/companies/'+id(1)+'/analytics'))?.split('</tr>')[0]
  expect(row).toBeDefined()
  const cells=[...(row ?? '').matchAll(/<td[^>]*>(.*?)<\/td>/g)]
  expect(cells[3]?.[1]).toBe('Saknas')
  expect(cells[4]?.[1]).toBe('Saknas')
  expect(card(html,'Prognosvolym')).toBe('Saknas')
})

it('withholds totals before count reads when the database roster cursor would not advance', async () => {
  seed(2,{1:{openIssues:7},2:{openIssues:11}})
  duplicateRosterRow=true
  const html=await render()
  expect(html).toContain('Bolagsunderlaget kunde inte bekräftas')
  expect(calls.map(call=>call.table)).toEqual(['companies'])
})
