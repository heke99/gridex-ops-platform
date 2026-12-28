// Single-use staging revalidation. The existing job and publication RPCs are
// independent transactions. Require an exclusive writer window before triggering.
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { isDeepStrictEqual as same } from 'node:util'

const source = 'elprisetjustnu', today = '2026-12-28'
const project = 'pqzxwhesganzwyhfmswt', origin = 'https://' + project + '.supabase.co'
const rawPins = {
  SE1:'e1fdac6b43444e5d81f63a1b6df47ba3e3d4758268e99051761d85d82b15529b',
  SE2:'ff2083f7c75c7e0ad2969a000937846d8909eab67a7a8017b18f4ff2ccc8473c',
  SE3:'641e02baa1605adfd564241dfb4ed39550c2948f0af7be7eb58a3546532db41f',
  SE4:'c5e5885a06da7643158f4d6d836a1f570c8b3c0877294382b2333f0027accc8b',
}
const areas = Object.keys(rawPins)
const payloadPin = '001a7d52bcb29508d78226a3224f0a03691aff1f6e4bbd67d4475e73a48e1d1b'
const dailyPin = '699b8d1f63d80172569317b5a828fad23aab5b407b7edb31410d7a8cf06756a2'
const periods = {latest_complete_day:1, rolling_7_days:7, rolling_30_days:30}
const sha = data => createHash('sha256').update(data).digest('hex')
const iso = data => new Date(data).toISOString()
const quarters = (date, q) => iso(Date.parse(date + 'T00:00:00+01:00') + q*900000)
const dates = Array.from({length:30}, (_, i) => iso(Date.UTC(2026, 10, 29 + i)).slice(0,10))
const validId = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
const requireOk = value => { if (!value) throw new Error('invariant') }
const file = process.env.RUNNER_TEMP + '/spot-revalidation-' + process.env.GITHUB_RUN_ID + '.json'
const ds = 'spot_price_daily_summaries', iv = 'spot_price_intervals'
const jobs = 'spot_price_import_jobs', market = 'market_price_previews'
let phase = 'scope'
// A job must stay within one exclusive slot, also when a runner stalls.
const slot = t => [[ '16:42','16:53','17:09' ],[ '17:18','17:53','18:09' ]]
  .map(row=>row.map(hm=>Date.parse(today+'T'+hm+':00Z'))).find(([from,,stop])=>t>=from && t<stop)
const activeSlot = slot(Date.now())
const inWindow = (start = false) => {
  const now=Date.now()
  requireOk(activeSlot && now>=activeSlot[0] && now<(start?activeSlot[1]:activeSlot[2]-18000))
}
function validateDay(raw, date, area) {
  requireOk(Array.isArray(raw) && raw.length === 96)
  const intervals = raw.map(({time_start:a, time_end:b, SEK_per_kWh:sek, EUR_per_kWh:eur, EXR:exr}, q) => {
    requireOk([sek, eur, exr].every(Number.isFinite) && exr > 0 && iso(a) === quarters(date,q) && iso(b) === quarters(date,q+1))
    return [source,area,iso(a),iso(b),sek,'quarter_hour']
  })
  const prices = intervals.map(x => x[4])
  return {
    source_checksum:sha(JSON.stringify(intervals)),
    average_sek_per_kwh:Math.round(prices.reduce((s,p)=>s+p*900000,0)/86400000*1000000)/1000000,
    min_sek_per_kwh:Math.min(...prices), max_sek_per_kwh:Math.max(...prices),
  }
}
function checkReceipts(input) {
  requireOk(Array.isArray(input) && input.length === 4)
  for (const [i, area] of areas.entries()) {
    const row = input[i]
    requireOk(row.area === area && sha(row.raw) === rawPins[area] && Number.isSafeInteger(row.fetched)
      && row.fetched >= activeSlot[0] && row.fetched < activeSlot[1] && (i===0 || row.fetched>input[i-1].fetched) && row.fetched <= Date.now() && Date.now()-row.fetched < 600000)
    validateDay(JSON.parse(row.raw),today,area)
  }
}
function jsonType(res) {
  return res.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/json'
}
async function collect() {
  requireOk(!process.env.STAGING_KEY)
  const input = []
  for (const area of areas) {
    phase = 'revalidate ' + area
    inWindow(true)
    const url = 'https://www.elprisetjustnu.se/api/v1/prices/2026/12-28_' + area + '.json'
    const res = await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)})
    requireOk(res.status===200 && res.url===url && !res.redirected && jsonType(res))
    const bytes = Buffer.from(await res.arrayBuffer())
    requireOk(sha(bytes) === rawPins[area])
    input.push({area,raw:bytes.toString('utf8'),fetched:Date.now()})
    await wait(700)
  }
  checkReceipts(input)
  await writeFile(file,JSON.stringify(input),{flag:'wx',mode:0o600})
  console.log('Four new provider responses matched the approved bytes.')
}

function preview(days, area, period, generated) {
  const n = periods[period]
  const rows = days.filter(x=>x.price_area===area).reverse().slice(0,n)
  requireOk(rows.length===n && rows.every((x,j)=>x.price_date===dates[29-j]))
  const asOf = iso(Math.max(...rows.flatMap(x =>
    [x.provider_fetched_at,x.verified_at,x.locked_at,x.updated_at].map(t=>Date.parse(t)||0))))
  const checksum = sha(JSON.stringify(rows.map(x=>[x.id,x.price_date,x.source_checksum,x.average_sek_per_kwh,
    x.covered_duration_minutes,x.expected_duration_minutes])))
  return {
    p_provider:source,p_price_area:area,p_reference_period:period,p_period_start:rows.at(-1).price_date,p_period_end:today,
    p_source_as_of:asOf,p_generated_at:iso(generated),p_stale_after:iso(generated+180*60000),
    p_price_sek_per_kwh:rows.reduce((s,x)=>s+x.average_sek_per_kwh*1440,0)/(n*1440),
    p_requested_days:n,p_included_days:n,p_fallback_used:false,p_fallback_reason:null,p_source_summary_ids:rows.map(x=>x.id),
    p_source_checksum:checksum,p_source_resolution:'quarter_hour',
    p_metadata:{requested_days:n,included_days:n,duration_weighted:true,source_resolution:'quarter_hour',source_as_of:asOf,generated_at:iso(generated)},
  }
}

function verifyPreview(p, args, status='active') {
  requireOk(validId(p.id) && p.status===status && p.source_currency==='SEK' && p.unit==='sek_per_kwh'
    && p.is_indicative===true && p.includes_vat===false && p.includes_supplier_fees===false && p.includes_grid_fees===false
    && iso(p.as_of)===args.p_source_as_of && Date.parse(p.generated_at) >= Date.parse(p.source_as_of))
  for (const [name,value] of Object.entries(args)) {
    const key = name.slice(2)
    const actual = ['source_as_of','generated_at','stale_after'].includes(key) ? iso(p[key]) : p[key]
    requireOk(same(actual,value))
  }
}

async function staging() {
  const {STAGING_PROJECT,STAGING_URL,STAGING_KEY} = process.env
  requireOk(STAGING_PROJECT===project && STAGING_URL?.replace(/\/$/,'')===origin && STAGING_KEY)
  const input = JSON.parse(await readFile(file,'utf8'))
  checkReceipts(input)
  async function rest(path, method='GET', data) {
    inWindow()
    if(method!=='GET' && method!=='HEAD') checkReceipts(input)
    const res = await fetch(origin+'/rest/v1/'+path,{method,redirect:'error',signal:AbortSignal.timeout(18000),
      headers:{apikey:STAGING_KEY,Authorization:'Bearer '+STAGING_KEY,'Content-Type':'application/json',
        Prefer:method==='GET'||method==='HEAD'?'count=exact':'return=representation'},
      body:data?JSON.stringify(data):undefined})
    const expected = method==='POST' && !path.startsWith('rpc/') ? [201] :
      method==='GET' || method==='HEAD' ? [200,206] : [200]
    requireOk(!res.redirected && res.url===new URL(origin+'/rest/v1/'+path).href && expected.includes(res.status)
      && (method==='HEAD' || jsonType(res)))
    inWindow()
    if (method==='HEAD' || method==='GET') {
      const match = /\/(\d+)$/.exec(res.headers.get('content-range')??'')
      requireOk(match)
      const count = Number(match[1])
      if (method==='HEAD') return count
      return {count, rows:await res.json()}
    }
    return res.json()
  }
  async function get(table, count, filter='', select='*', limit=count, offset=0) {
    const result = await rest(table+'?select='+select+filter+'&limit='+limit+'&offset='+offset)
    requireOk(result.count===count && Array.isArray(result.rows) && result.rows.length===limit)
    return result.rows
  }
  const jobSelect = 'id,provider,price_area,calendar_date,status,attempt_count,started_at,completed_at,correlation_id,source_checksum,result_summary,created_at,updated_at'
  const jobFilter = '&company_id=is.null&next_attempt_at=is.null&last_error_code=is.null&last_error_message=is.null'
  async function quarterRows(n) {
    const data=[]
    for(let offset=0;offset<n;offset+=960) {
      data.push(...await get(iv,n,'&order=time_start.asc,price_area.asc','*',Math.min(960,n-offset),offset))
    }
    return data
  }
  async function state(n, m, quarters, full,dailyCount=quarters/96) {
    for(const [table,count] of [[jobs,n],['spot_price_monthly_summaries',0],['spot_price_import_runs',0],[iv,quarters]]) {
      requireOk(await rest(table+'?select=id','HEAD')===count)
    }
    const daily=await get(ds,dailyCount,'&order=price_date.asc,price_area.asc')
    const ledger=await get(jobs,n,jobFilter+'&order=calendar_date.asc,price_area.asc',jobSelect)
    const prices=await get(market,m,'&order=price_area.asc,reference_period.asc,created_at.asc')
    const data=full ? await quarterRows(quarters) : []
    return {daily,ledger,prices,data}
  }
  phase='validate complete prior state'
  const {daily,ledger,prices,data}=await state(120,36,11520,true)
  // The bootstrap and two prior revalidations have independent, fixed time ranges.
  const bootstrap = stamp => Date.parse(stamp)>=Date.parse(today+'T08:18:00Z') && Date.parse(stamp)<Date.parse(today+'T08:30:00Z')
  const rechecked = stamp => Date.parse(stamp)>=Date.parse(today+'T10:18:00Z') && Date.parse(stamp)<Date.parse(today+'T10:19:47.638Z')
  const renewed = stamp => Date.parse(stamp)>=Date.parse(today+'T13:18:00Z') && Date.parse(stamp)<Date.parse(today+'T13:53:00Z')
  const originals = []
  for (const [i,d] of daily.entries()) {
    const date=dates[Math.floor(i/4)], area=areas[i%4], j=ledger[i]
    const payload = Array.from({length:96},(_,q)=>{
      const r=data[Math.floor(i/4)*384+q*4+i%4], x=r.source_payload
      requireOk(r.source===source && r.price_area===area && r.resolution==='quarter_hour' && validId(r.id)
        && bootstrap(r.created_at) && r.updated_at===r.created_at
        && iso(r.time_start)===iso(x.time_start) && iso(r.time_end)===iso(x.time_end)
        && r.sek_per_kwh===x.SEK_per_kWh && r.eur_per_kwh===x.EUR_per_kWh && r.exchange_rate===x.EXR
        && Object.keys(x).length===5)
      return {SEK_per_kWh:x.SEK_per_kWh,EUR_per_kWh:x.EUR_per_kWh,EXR:x.EXR,time_start:x.time_start,time_end:x.time_end}
    })
    originals.push(JSON.stringify(payload))
    const values=validateDay(payload,date,area)
    requireOk(validId(d.id) && d.source===source && d.price_area===area && d.price_date===date && d.status==='verified'
      && d.locked_at===null && same(d.quality_issues,[]) && d.resolution==='quarter_hour'
      && d.interval_count===96 && d.expected_interval_count===96 && d.covered_duration_minutes===1440 && d.expected_duration_minutes===1440
      && iso(d.period_start)===quarters(date,0) && iso(d.period_end)===quarters(date,96)
      && Object.entries(values).every(([key,v])=>d[key]===v))
    requireOk(validId(j.id) && validId(j.correlation_id) && j.provider===source && j.price_area===area && j.calendar_date===date
      && j.source_checksum===d.source_checksum && j.status==='completed')
    const base={backfill:true,interval_count:96,expected_interval_count:96,covered_duration_minutes:1440,expected_duration_minutes:1440}
    requireOk(bootstrap(j.created_at) && bootstrap(d.created_at))
    const times=[j.started_at,j.completed_at,j.updated_at,d.provider_fetched_at,d.verified_at,d.updated_at]
    if(date===today) {
      const prior=j.result_summary.previous_revalidation
      requireOk(same(payload,JSON.parse(input[i%4].raw)) && j.attempt_count===3 && times.every(renewed)
        && j.completed_at===j.updated_at && d.provider_fetched_at===d.verified_at && d.verified_at===d.updated_at
        && Date.parse(j.completed_at)>=Date.parse(d.provider_fetched_at)
        && same(j.result_summary,{...base,revalidated_at:iso(d.provider_fetched_at),raw_sha256:rawPins[area],previous_revalidation:prior}))
      const stamp=prior.result_summary.revalidated_at
      requireOk(prior.attempt_count===2 && validId(prior.correlation_id) && prior.correlation_id!==j.correlation_id
        && [prior.started_at,prior.completed_at,stamp].every(rechecked) && Date.parse(prior.completed_at)>=Date.parse(stamp)
        && same(prior,{attempt_count:2,started_at:prior.started_at,completed_at:prior.completed_at,correlation_id:prior.correlation_id,
          result_summary:{...base,revalidated_at:iso(stamp),raw_sha256:rawPins[area]}}))
    } else {
      requireOk(j.attempt_count===1 && same(j.result_summary,base) && times.every(bootstrap))
    }
  }
  requireOk(sha(originals.join(''))===payloadPin && sha(daily.map(x=>x.source_checksum).join(''))===dailyPin)
  for (const list of [daily,ledger,prices,data]) requireOk(new Set(list.map(x=>x.id)).size===list.length)
  const current=prices.filter(p=>p.status==='active')
  const archived=prices.filter(p=>p.status==='superseded')
  requireOk(current.length===12 && archived.length===24)
  for(const [valid,time] of [[bootstrap,'11:26:38.456'],[rechecked,'13:19:06.562'],[renewed,'16:37:19.803']]) {
    const rows=prices.filter(p=>valid(p.generated_at))
    requireOk(rows.length===12 && Math.min(...rows.map(p=>Date.parse(p.stale_after)))===Date.parse(today+'T'+time+'Z'))
  }
  const targets=[]
  for(const [i,area] of areas.entries()) {
    const priorTime=ledger[116+i].result_summary.previous_revalidation.result_summary.revalidated_at
    const originalTimes=new Set()
    for(const period of Object.keys(periods)) {
      const match=x=>x.price_area===area && x.reference_period===period
      const group=prices.filter(match)
      requireOk(group.length===3)
      const [old,mid,p]=group
      requireOk(renewed(p.generated_at) && renewed(p.created_at) && p.created_at===p.updated_at
        && p.status==='active' && Date.parse(p.stale_after)<Date.now())
      verifyPreview(p,preview(daily,area,period,Date.parse(p.generated_at)))
      for(const [row,next,valid,asOf] of [[old,mid,bootstrap,iso(old.source_as_of)],[mid,p,rechecked,priorTime]]) {
        requireOk(valid(row.generated_at) && valid(row.created_at) && valid(row.source_as_of)
          && row.updated_at===next.created_at && Date.parse(row.source_as_of)<Date.parse(next.source_as_of))
        const args=preview(daily,area,period,Date.parse(row.generated_at))
        args.p_source_as_of=args.p_metadata.source_as_of=asOf
        verifyPreview(row,args,'superseded')
      }
      originalTimes.add(old.source_as_of)
      targets.push({area,period,p})
    }
    requireOk(originalTimes.size===1)
  }


  const expectedPrices=structuredClone(prices)
  const order=x=>x.price_area+'|'+x.reference_period+'|'+x.created_at
  async function guard(full=false){
    const snapshot=await state(120,expectedPrices.length,11520,full)
    requireOk(same(snapshot.daily,daily) && same(snapshot.ledger,ledger)
      && same(snapshot.prices,expectedPrices.slice().sort((x,y)=>order(x)<order(y)?-1:1)))
    if(full) requireOk(same(snapshot.data,data))
    for (const list of [daily,ledger,expectedPrices,data]) requireOk(new Set(list.map(x=>x.id)).size===list.length)
  }
  function recent(stamp) {
    const n=Date.parse(stamp)
    return n>=input[0].fetched-5000 && n<=Date.now()+5000
  }
  async function one(table, prior, scope, fields, select) {
    const criteria = new URLSearchParams(Object.entries(scope).map(([k,v])=>[k,v===null?'is.null':'eq.'+v]))
    const rows = await rest(table+'?select='+select+'&id=eq.'+prior.id+'&'+criteria,'PATCH',fields)
    requireOk(Array.isArray(rows) && rows.length===1 && rows[0].id===prior.id)
    return rows[0]
  }
  async function job(id) {
    return (await get(jobs,1,jobFilter+'&id=eq.'+id,jobSelect))[0]
  }
  inWindow(true)
  for(const [a,area] of areas.entries()) {
    phase='reserve '+area
    const j=ledger[116+a],d=daily[116+a],stamp=iso(input[a].fetched)
    await guard(a===0)
    requireOk(same(await job(j.id),j) && same((await get(ds,1,'&id=eq.'+d.id))[0],d))
    checkReceipts(input)
    if(a===0) inWindow(true)
    const result=await rest('rpc/gridex_claim_spot_price_import_job','POST',{
      p_provider:source,p_price_area:area,p_calendar_date:today,p_company_id:null,p_force:true})
    const c=result[0]
    requireOk(result.length===1 && c.id===j.id && c.claimed===true && c.status==='running' && c.attempt_count===4
      && validId(c.correlation_id) && c.correlation_id!==j.correlation_id && c.correlation_id!==j.result_summary.previous_revalidation.correlation_id)
    const running=await job(j.id)
    requireOk(same(running,{...j,status:'running',attempt_count:4,correlation_id:c.correlation_id,completed_at:null,
      started_at:running.started_at,updated_at:running.started_at}) && recent(running.started_at) && Date.parse(running.started_at)>=input[a].fetched-5000)
    ledger[116+a]=running
    await guard()
    phase='revalidate '+area+' evidence'
    const times={provider_fetched_at:stamp,verified_at:stamp,updated_at:stamp}
    const saved=await one(ds,d,{source,price_area:area,price_date:today,status:'verified',locked_at:null,
      updated_at:d.updated_at,provider_fetched_at:d.provider_fetched_at,verified_at:d.verified_at,source_checksum:d.source_checksum,
      average_sek_per_kwh:d.average_sek_per_kwh,min_sek_per_kwh:d.min_sek_per_kwh,max_sek_per_kwh:d.max_sek_per_kwh},times,'*')
    requireOk(Object.values(times).every(v=>v===stamp) && Object.keys(times).every(key=>iso(saved[key])===stamp)
      && same(saved,{...d,provider_fetched_at:saved.provider_fetched_at,verified_at:saved.verified_at,updated_at:saved.updated_at}))
    daily[116+a]=saved
    phase='complete '+area
    await guard()
    const finish=iso(Date.now())
    const summary={...j.result_summary,revalidated_at:stamp,raw_sha256:rawPins[area],
      previous_revalidation:{attempt_count:j.attempt_count,correlation_id:j.correlation_id,
        started_at:j.started_at,completed_at:j.completed_at,result_summary:j.result_summary}}
    const done=await one(jobs,j,{company_id:null,provider:source,price_area:area,calendar_date:today,status:'running',
      correlation_id:c.correlation_id,attempt_count:4,started_at:running.started_at,source_checksum:d.source_checksum},
      {status:'completed',completed_at:finish,updated_at:finish,result_summary:summary},jobSelect)
    requireOk(iso(done.completed_at)===finish && same(done,{...running,status:'completed',completed_at:done.completed_at,
      updated_at:done.completed_at,result_summary:summary}))
    ledger[116+a]=done
  }
  phase='verify complete evidence before publication'
  await guard(true)
  const published=[]
  for(const {area,period,p} of targets) {
    phase='publish '+area+' '+period
    await guard()
    const filter='&price_area=eq.'+area+'&reference_period=eq.'+period+'&status=eq.active'
    requireOk(same((await get(market,1,filter))[0],p))
    const args=preview(daily,area,period,Date.now())
    requireOk(args.p_source_checksum===p.source_checksum && args.p_price_sek_per_kwh===p.price_sek_per_kwh
      && args.p_source_as_of===iso(input[areas.indexOf(area)].fetched) && Date.parse(args.p_source_as_of)>Date.parse(p.source_as_of))
    checkReceipts(input)
    const receipt=await rest('rpc/gridex_publish_market_price_preview_v2','POST',args)
    requireOk(receipt.created===true && receipt.unchanged===false && receipt.source_checksum===p.source_checksum
      && validId(receipt.preview_id) && receipt.preview_id!==p.id)
    const current=(await get(market,1,filter))[0]
    requireOk(current.id===receipt.preview_id)
    verifyPreview(current,args)
    requireOk(recent(current.created_at) && current.created_at===current.updated_at)
    Object.assign(expectedPrices.find(row=>row.id===p.id),{status:'superseded',updated_at:current.created_at})
    expectedPrices.push(current)
    published.push(current)
  }
  phase='final readback'
  const final=await state(120,48,11520,true)
  requireOk(same(final.data,data) && same(final.ledger,ledger) && same(final.daily,daily))
  requireOk(new Set(final.prices.map(p=>p.id)).size===48)
  for (const p of archived) requireOk(final.prices.some(x=>same(x,p)))
  for (const [i,{p}] of targets.entries()) {
    const next=published[i]
    requireOk(next.created_at===next.updated_at && final.prices.some(x=>same(x,next)))
    const old=final.prices.find(x=>x.id===p.id)
    requireOk(same(old,{...p,status:'superseded',updated_at:next.created_at}))
  }
  inWindow()
  console.log('TEST: unchanged 11520 quarters, 120 daily prices, four newly checked sources, twelve 180-minute previews.')
}

try {
  const env=process.env
  requireOk(env.GITHUB_REPOSITORY==='heke99/gridex-ops-platform' && env.GITHUB_EVENT_NAME==='push'
    && env.GITHUB_REF==='refs/heads/codex/gridex-staging-spot-aterstart-20261228'
    && env.GITHUB_ACTOR==='heke99' && env.GITHUB_RUN_ATTEMPT==='1' && /^\d+$/.test(env.GITHUB_RUN_ID)
    && env.RUNNER_TEMP && env.NODE_TLS_REJECT_UNAUTHORIZED!=='0')
  inWindow(true)
  if (process.argv[2]==='collect') await collect()
  else if (process.argv[2]==='staging') await staging()
  else requireOk(false)
} catch {
  console.error('Stopped at '+phase+'. Independently check all state before any further action.')
  process.exitCode=1
}
