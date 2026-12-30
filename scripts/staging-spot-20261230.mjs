// Only the four new TEST dates may be claimed. No reclaim or overwrite. The existing job and publication RPCs are
// independent transactions. Require an exclusive writer window before triggering.
import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { isDeepStrictEqual as same } from 'node:util'

const source = 'elprisetjustnu', yesterday = '2026-12-28', priorDay = '2026-12-29', today = '2026-12-30'
const project = 'pqzxwhesganzwyhfmswt', origin = 'https://' + project + '.supabase.co'
const priorPins = {
  SE1:'e1fdac6b43444e5d81f63a1b6df47ba3e3d4758268e99051761d85d82b15529b',
  SE2:'ff2083f7c75c7e0ad2969a000937846d8909eab67a7a8017b18f4ff2ccc8473c',
  SE3:'641e02baa1605adfd564241dfb4ed39550c2948f0af7be7eb58a3546532db41f',
  SE4:'c5e5885a06da7643158f4d6d836a1f570c8b3c0877294382b2333f0027accc8b',
}
const rawPins = {"SE1": "7337d552490d5d0936ee9fb9f876a6b2408125ca2d57b921d93ce887f8bc3690", "SE2": "8fa78efede1315ce7afabeb614fbc6a14950a34e7862f6e0bcb4a0a4c48eecc9", "SE3": "f8462546713c2321a1e9971f97f949180563642b4fa271367bffd2c78ed2221a", "SE4": "3cb4c886bc932cd8446a9836fe4b8020c613adcc58afad770d73ce5df90dcf3b"}
const oldPins = {
  SE1:'570584f628330e3ff949dea366be55b3df24c18e081c6588c982c6551c08427e',
  SE2:'a3d999cf068c0b82389aeb38063b2598209f3ff0a91e4f628a0fbab0fb1b0b16',
  SE3:'3bd1fbc2a5c38132b7d522cb867cdf94de5945a631dc40676830919fb2a81791',
  SE4:'a24998faced16b733bb9851875c7dc9a1f4b7d87175d71dd976f16f92ff0349f',
}
const areas = Object.keys(rawPins)
const payloadPin = '001a7d52bcb29508d78226a3224f0a03691aff1f6e4bbd67d4475e73a48e1d1b'
const dailyPin = '699b8d1f63d80172569317b5a828fad23aab5b407b7edb31410d7a8cf06756a2'
const priorPayload = {"SE1": "570584f628330e3ff949dea366be55b3df24c18e081c6588c982c6551c08427e", "SE2": "a3d999cf068c0b82389aeb38063b2598209f3ff0a91e4f628a0fbab0fb1b0b16", "SE3": "3bd1fbc2a5c38132b7d522cb867cdf94de5945a631dc40676830919fb2a81791", "SE4": "a24998faced16b733bb9851875c7dc9a1f4b7d87175d71dd976f16f92ff0349f"}
const periods = {latest_complete_day:1, rolling_7_days:7, rolling_30_days:30}
const sha = data => createHash('sha256').update(data).digest('hex')
const iso = data => new Date(data).toISOString()
const quarters = (date, q) => iso(Date.parse(date + 'T00:00:00+01:00') + q*900000)
const dates = Array.from({length:32}, (_, i) => iso(Date.UTC(2026, 10, 29 + i)).slice(0,10))
const validId = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
const requireOk = value => { if (!value) throw new Error('invariant') }
const file = process.env.RUNNER_TEMP + '/spot-30-' + process.env.GITHUB_RUN_ID + '.json'
const ds = 'spot_price_daily_summaries', iv = 'spot_price_intervals'
const jobs = 'spot_price_import_jobs', market = 'market_price_previews'
let phase = 'scope'
// Exclude UTC :15 cron and both adjacent margins. A single run remains
// bound to the UTC hour when the first response was fetched.
function startWindow(time) {
  const d = new Date(time)
  return d.toISOString().startsWith(today+'T') && (
    (d.getUTCHours()===0 && d.getUTCMinutes()>=30) ||
    (d.getUTCHours()===1 && d.getUTCMinutes()<=22) ||
    (d.getUTCHours()===2 && d.getUTCMinutes()>=45) ||
    (d.getUTCHours()>=4 && d.getUTCHours()<=21))
    && d.getUTCMinutes()>=18 && d.getUTCMinutes()<53
}
const activeHour=Math.floor(Date.now()/3600000)
let closesAt = 0
function inWindow(start=false) {
  const now=Date.now()
  requireOk(iso(now+3600000).slice(0,10)===today)
  if(start) requireOk(startWindow(now) && Math.floor(now/3600000)===activeHour)
  if(closesAt) requireOk(now < closesAt-18000 && now >= closesAt-51*60000)
  else requireOk(start)
}
function validateDay(raw, date, area) {
  requireOk(Array.isArray(raw) && raw.length === 96)
  const intervals = raw.map(({time_start:a, time_end:b, SEK_per_kWh:sek, EUR_per_kWh:eur, EXR:exr}, q) => {
    requireOk(same(Object.keys(raw[q]).sort(),['EUR_per_kWh','EXR','SEK_per_kWh','time_end','time_start']))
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
      && startWindow(row.fetched) && Math.floor(row.fetched/3600000)===activeHour && (i===0 || row.fetched>input[i-1].fetched)
      && Math.floor(row.fetched/3600000)===Math.floor(input[0].fetched/3600000) && row.fetched <= Date.now() && Date.now()-row.fetched < 600000)
    validateDay(JSON.parse(row.raw),today,area)
  }
  closesAt = Math.floor(input[0].fetched/3600000)*3600000 + (new Date(input[0].fetched).getUTCHours()===1 ? 39 : 69)*60000
  inWindow()
}
function jsonType(res) {
  return res.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/json'
}
// Two independent reads of the run and its original creation time. Read main
// last, just before collection and again immediately before the first claim.
// The release freeze still has to cover the whole operation and readback.
const main = 'b057941a3e2684038d3148a634c66ef3762b3bdb'
const repo = 'heke99/gridex-ops-platform'
const api = 'https://api.github.com/repos/' + repo
const token = process.env.SPOT_RUN_READ_TOKEN
delete process.env.SPOT_RUN_READ_TOKEN

async function github(path) {
  inWindow(true)
  requireOk(token && token.trim()===token)
  const url=api+path
  const started=Date.now()
  const res=await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000),
    headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+token,
      'X-GitHub-Api-Version':'2022-11-28','Cache-Control':'no-cache, no-store'}})
  requireOk(res.status===200 && res.url===url && !res.redirected && jsonType(res))
  const data=await res.json()
  const stamp=Date.parse(res.headers.get('date'))
  const age=res.headers.get('age')
  requireOk((age===null || age==='0') && stamp>=started-5000 && stamp<=Date.now()+5000
    && Date.now()>=started && Date.now()-started<10000)
  inWindow(true)
  return data
}
async function checkRunAndMain(expectedCreation) {
  const env=process.env
  const run=await github('/actions/runs/'+env.GITHUB_RUN_ID)
  requireOk(Number.isSafeInteger(run.id) && String(run.id)===env.GITHUB_RUN_ID && run.run_attempt===1 && run.repository?.id===1190539955 && run.head_repository?.id===1190539955 && run.id!==52509299305
    && run.repository?.full_name===repo && run.actor?.login==='heke99' && run.event==='push'
    && run.status==='in_progress' && run.path==='.github/workflows/gridex-staging-spot-20261230.yml'
    && 'refs/heads/'+run.head_branch===env.GITHUB_REF && /^[a-f0-9]{40}$/.test(env.GITHUB_SHA)
    && run.head_sha===env.GITHUB_SHA)
  const created=Date.parse(run.created_at)
  requireOk(iso(created).replace('.000Z','Z')===run.created_at && startWindow(created)
    && Math.floor(created/3600000)===activeHour && created<=Date.now() && (expectedCreation===null || run.created_at===expectedCreation))
  const ref=await github('/git/ref/heads/codex/gridex-staging-spot-20261230')
  requireOk(ref.ref===env.GITHUB_REF && ref.url===api+'/'+env.GITHUB_REF.replace('refs/','git/refs/')
    && ref.object?.type==='commit' && ref.object.sha===env.GITHUB_SHA && ref.object.url===api+'/git/commits/'+env.GITHUB_SHA)
  const head=await github('/git/ref/heads/main')
  requireOk(head.ref==='refs/heads/main' && head.url===api+'/git/refs/heads/main'
    && head.object?.type==='commit' && head.object.sha===main && head.object.url===api+'/git/commits/'+main)
  inWindow(true)
  return run.created_at
}

async function collect() {
  requireOk(!process.env.STAGING_KEY && !process.env.STAGING_URL && !process.env.STAGING_PROJECT)
  phase='check queued run and main before collection'
  const created=await checkRunAndMain(null)
  const input = []
  for (const area of areas) {
    phase = 'fetch ' + area
    inWindow(true)
    const url = 'https://www.elprisetjustnu.se/api/v1/prices/2026/12-30_' + area + '.json'
    const res = await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)})
    requireOk(res.status===200 && res.url===url && !res.redirected && jsonType(res))
    const bytes = Buffer.from(await res.arrayBuffer())
    requireOk(sha(bytes) === rawPins[area])
    inWindow(true)
    input.push({area,raw:bytes.toString('utf8'),fetched:Date.now()})
    await wait(700)
  }
  checkReceipts(input)
  await writeFile(file,JSON.stringify({created,input}),{flag:'wx',mode:0o600})
  console.log('Four new provider responses matched the approved bytes.')
}

function preview(days, area, period, generated) {
  const n = periods[period]
  const rows = days.filter(x=>x.price_area===area).reverse().slice(0,n)
  requireOk(rows.length===n && rows.every((x,j)=>x.price_date===dates[days.length/4-1-j]))
  const asOf = iso(Math.max(...rows.flatMap(x =>
    [x.provider_fetched_at,x.verified_at,x.locked_at,x.updated_at].map(t=>Date.parse(t)||0))))
  const checksum = sha(JSON.stringify(rows.map(x=>[x.id,x.price_date,x.source_checksum,x.average_sek_per_kwh,
    x.covered_duration_minutes,x.expected_duration_minutes])))
  return {
    p_provider:source,p_price_area:area,p_reference_period:period,p_period_start:rows.at(-1).price_date,p_period_end:rows[0].price_date,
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
  const {input,created} = JSON.parse(await readFile(file,'utf8'))
  requireOk(typeof created==='string' && Array.isArray(input) && Date.parse(created)<=input[0].fetched)
  checkReceipts(input)
  async function rest(path, method='GET', data) {
    inWindow()
    if (method!=='GET' && method!=='HEAD') checkReceipts(input)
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
  const {daily,ledger,prices,data}=await state(124,72,11904,true)
  const sixth = stamp => Date.parse(stamp)>=Date.parse(priorDay+"T20:18:00Z") && Date.parse(stamp)<Date.parse(priorDay+"T20:21:36Z")
  const fifth = stamp => Date.parse(stamp)>=Date.parse(priorDay+'T11:18:20.471Z') && Date.parse(stamp)<Date.parse(priorDay+'T11:20:24Z')
  // The bootstrap and three earlier revalidations have independent, fixed time ranges.
  const bootstrap = stamp => Date.parse(stamp)>=Date.parse(yesterday+'T08:18:00Z') && Date.parse(stamp)<Date.parse(yesterday+'T08:30:00Z')
  const rechecked = stamp => Date.parse(stamp)>=Date.parse(yesterday+'T10:18:00Z') && Date.parse(stamp)<Date.parse(yesterday+'T10:19:47.638Z')
  const renewed = stamp => Date.parse(stamp)>=Date.parse(yesterday+'T13:18:00Z') && Date.parse(stamp)<Date.parse(yesterday+'T13:53:00Z')
  // The fourth run began at 16:48:23Z. The independent final read was at 16:50:31Z.
  const fourth = stamp => Date.parse(stamp)>=Date.parse(yesterday+'T16:48:23Z') && Date.parse(stamp)<Date.parse(yesterday+'T16:50:32Z')
  const originals = []
  for (const [i,d] of daily.entries()) {
    const date=dates[Math.floor(i/4)], area=areas[i%4], j=ledger[i]
    const payload = Array.from({length:96},(_,q)=>{
      const r=data[Math.floor(i/4)*384+q*4+i%4], x=r.source_payload
      requireOk(r.source===source && r.price_area===area && r.resolution==='quarter_hour' && validId(r.id)
        && (date===priorDay ? (fifth(r.created_at) && iso(r.updated_at)===j.result_summary.previous_revalidation.result_summary.provider_fetched_at &&
          Date.parse(r.created_at)>=Date.parse(r.updated_at)) : bootstrap(r.created_at) && r.updated_at===r.created_at)
        && iso(r.time_start)===iso(x.time_start) && iso(r.time_end)===iso(x.time_end)
        && r.sek_per_kwh===x.SEK_per_kWh && r.eur_per_kwh===x.EUR_per_kWh && r.exchange_rate===x.EXR
        && Object.keys(x).length===5)
      return {SEK_per_kWh:x.SEK_per_kWh,EUR_per_kWh:x.EUR_per_kWh,EXR:x.EXR,time_start:x.time_start,time_end:x.time_end}
    })
    if(date!==priorDay) originals.push(JSON.stringify(payload))
    const values=validateDay(payload,date,area)
    requireOk(validId(d.id) && d.source===source && d.price_area===area && d.price_date===date && d.status==='verified'
      && d.locked_at===null && same(d.quality_issues,[]) && d.resolution==='quarter_hour'
      && d.interval_count===96 && d.expected_interval_count===96 && d.covered_duration_minutes===1440 && d.expected_duration_minutes===1440
      && iso(d.period_start)===quarters(date,0) && iso(d.period_end)===quarters(date,96)
      && Object.entries(values).every(([key,v])=>d[key]===v))
    requireOk(validId(j.id) && validId(j.correlation_id) && j.provider===source && j.price_area===area && j.calendar_date===date
      && j.source_checksum===d.source_checksum && j.status==='completed')
    const base={backfill:true,interval_count:96,expected_interval_count:96,covered_duration_minutes:1440,expected_duration_minutes:1440}
    if(date===priorDay) {
      const first=j.result_summary.previous_revalidation
      const fetched=first.result_summary.provider_fetched_at
      const stamp=iso(d.provider_fetched_at)
      requireOk(fifth(j.created_at) && fifth(d.created_at) && [first.started_at,first.completed_at,fetched].every(fifth)
        && first.attempt_count===1 && first.correlation_id!==j.correlation_id
        && Date.parse(first.started_at)>=Date.parse(j.created_at) && Date.parse(first.completed_at)>=Date.parse(first.started_at)
        && Date.parse(d.created_at)>=Date.parse(fetched) && Date.parse(first.completed_at)>=Date.parse(fetched)
        && same(first,{attempt_count:1,started_at:first.started_at,completed_at:first.completed_at,correlation_id:first.correlation_id,
           result_summary:{...base,raw_sha256:oldPins[area],provider_fetched_at:fetched}})
        && same(j.result_summary,{...base,raw_sha256:oldPins[area],provider_fetched_at:stamp,revalidated_at:stamp,previous_revalidation:first})
        && j.attempt_count===2 && j.completed_at===j.updated_at && d.provider_fetched_at===d.verified_at && d.verified_at===d.updated_at
        && [j.started_at,j.completed_at,d.provider_fetched_at].every(sixth)
        && Date.parse(j.started_at)>=Date.parse(stamp)-5000 && Date.parse(j.completed_at)>=Math.max(Date.parse(j.started_at),Date.parse(stamp))
        && sha(JSON.stringify(payload))===priorPayload[area])
      continue
    }
    requireOk(bootstrap(j.created_at) && bootstrap(d.created_at))
    const times=[j.started_at,j.completed_at,j.updated_at,d.provider_fetched_at,d.verified_at,d.updated_at]
    if(date===yesterday) {
      const prior=j.result_summary.previous_revalidation
      requireOk(j.attempt_count===4 && times.every(fourth)
        && j.completed_at===j.updated_at && d.provider_fetched_at===d.verified_at && d.verified_at===d.updated_at
        && Date.parse(j.completed_at)>=Date.parse(d.provider_fetched_at)
        && same(j.result_summary,{...base,revalidated_at:iso(d.provider_fetched_at),raw_sha256:priorPins[area],previous_revalidation:prior}))
      const correlations=new Set([j.correlation_id])
      let item=prior
      for(const [attempt,window] of [[3,renewed],[2,rechecked]]) {
        const stamp=item.result_summary.revalidated_at
        const nested=attempt===3 ? {previous_revalidation:item.result_summary.previous_revalidation} : {}
        requireOk(validId(item.correlation_id) && !correlations.has(item.correlation_id)
          && [item.started_at,item.completed_at,stamp].every(window)
          && Date.parse(item.completed_at)>=Math.max(Date.parse(item.started_at),Date.parse(stamp))
          && same(item,{attempt_count:attempt,started_at:item.started_at,completed_at:item.completed_at,correlation_id:item.correlation_id,
            result_summary:{...base,revalidated_at:iso(stamp),raw_sha256:priorPins[area],...nested}}))
        correlations.add(item.correlation_id)
        item=item.result_summary.previous_revalidation
      }
    } else {
      requireOk(j.attempt_count===1 && same(j.result_summary,base) && times.every(bootstrap))
    }
  }
  requireOk(sha(originals.join(''))===payloadPin && sha(daily.slice(0,120).map(x=>x.source_checksum).join(''))===dailyPin)
  for (const list of [daily,ledger,prices,data]) requireOk(new Set(list.map(x=>x.id)).size===list.length)
  const current=prices.filter(p=>p.status==='active')
  const archived=prices.filter(p=>p.status==='superseded')
  requireOk(current.length===12 && archived.length===60 && current.every(p=>sixth(p.generated_at) && sixth(p.created_at))
    && Math.min(...current.map(p=>Date.parse(p.stale_after)))===Date.parse(priorDay+'T23:20:30.168Z'))
  const prev=prices.filter(p=>fifth(p.generated_at))
  requireOk(prev.length===12 && Math.min(...prev.map(p=>Date.parse(p.stale_after)))===Date.parse(priorDay+'T14:19:47.220Z'))
  for(const [valid,time] of [[bootstrap,'11:26:38.456'],[rechecked,'13:19:06.562'],[renewed,'16:37:19.803'],[fourth,'19:49:35.028']]) {
    const rows=prices.filter(p=>valid(p.generated_at))
    requireOk(rows.length===12 && Math.min(...rows.map(p=>Date.parse(p.stale_after)))===Date.parse(yesterday+'T'+time+'Z'))
  }
  const targets=[]
  for(const [i,area] of areas.entries()) {
    const previous=ledger[116+i].result_summary.previous_revalidation.result_summary
    const priorTime=previous.previous_revalidation.result_summary.revalidated_at
    const originalTimes=new Set()
    for(const period of Object.keys(periods)) {
      const match=x=>x.price_area===area && x.reference_period===period
      const group=prices.filter(match)
      requireOk(group.length===6)
      const [old,mid,third,last,five,p]=group
      requireOk(sixth(p.generated_at) && sixth(p.created_at) && p.created_at===p.updated_at
        && p.status==='active' && Date.parse(p.stale_after)<Date.now())
      verifyPreview(p,preview(daily,area,period,Date.parse(p.generated_at)))
      for(const [row,next,valid,asOf] of [[old,mid,bootstrap,iso(old.source_as_of)],[mid,third,rechecked,priorTime],[third,last,renewed,previous.revalidated_at],[last,five,fourth,ledger[116+i].result_summary.revalidated_at],
        [five,p,fifth,ledger[120+i].result_summary.previous_revalidation.result_summary.provider_fetched_at]]) {
        requireOk(valid(row.generated_at) && valid(row.created_at) && valid(row.source_as_of)
          && row.updated_at===next.created_at && Date.parse(row.source_as_of)<Date.parse(next.source_as_of))
        const args=preview(row===five ? daily : daily.slice(0,120),area,period,Date.parse(row.generated_at))
        args.p_source_as_of=args.p_metadata.source_as_of=asOf
        verifyPreview(row,args,'superseded')
      }
      originalTimes.add(old.source_as_of)
      targets.push({area,period,p})
    }
    requireOk(originalTimes.size===1)
  }

  const correlations=new Set()
  for (const j of ledger) {
    for(let item=j;item;item=item.result_summary.previous_revalidation) {
      requireOk(validId(item.correlation_id) && !correlations.has(item.correlation_id))
      correlations.add(item.correlation_id)
    }
  }
  requireOk(correlations.size===136)
  // Read every job, summary and publication before each mutation. Include the
  // entire quarter history at reservation, after import and on final readback.
  // PostgREST operations are not a cross-request transaction. Independent
  // confirmation of an exclusive TEST window is mandatory outside this job.
  const key=p=>[p.price_area,p.reference_period,p.created_at].join('|')
  async function guard(full=false) {
    const snapshot=await state(ledger.length,prices.length,data.length,full,daily.length)
    requireOk(same(snapshot.daily,daily) && same(snapshot.ledger,ledger)
      && same(snapshot.prices,prices.slice().sort((x,y)=>key(x)<key(y)?-1:1)))
    if(full) requireOk(same(data,snapshot.data))
    for (const list of [daily,ledger,prices,data]) requireOk(new Set(list.map(x=>x.id)).size===list.length)
  }
  function recent(stamp) {
    const n=Date.parse(stamp)
    return n>=input[0].fetched-5000 && n<=Date.now()+5000
  }
  const jobsNew=areas.map(price_area=>({id:randomUUID(),provider:source,price_area,calendar_date:today,status:'queued'}))
  phase='reserve four new TEST jobs'
  await guard(true)
  phase='check queued run and main before first write'
  await checkRunAndMain(created)
  phase='reserve four new TEST jobs'
  inWindow(true)
  const reserved=await rest(jobs+'?select='+jobSelect,'POST',jobsNew)
  requireOk(Array.isArray(reserved) && reserved.length===4)
  for(const expected of jobsNew) {
    const row=reserved.find(r=>r.id===expected.id)
    requireOk(validId(row.correlation_id) && recent(row.created_at) && same(row,{...expected,attempt_count:0,
      correlation_id:row.correlation_id,created_at:row.created_at,updated_at:row.created_at,started_at:null,
      completed_at:null,result_summary:{},source_checksum:null}))
    requireOk(!correlations.has(row.correlation_id))
    correlations.add(row.correlation_id)
    ledger.push(row)
  }
  for(const [a,area] of areas.entries()) {
    phase='claim '+area
    await guard()
    const old=ledger[124+a]
    const claimed=await rest('rpc/gridex_claim_spot_price_import_job','POST',{
      p_provider:source,p_price_area:area,p_calendar_date:today,p_company_id:null,p_force:false})
    requireOk(Array.isArray(claimed) && claimed.length===1)
    const c=claimed[0]
    requireOk(c.id===old.id && c.claimed===true && c.status==='running' && c.attempt_count===1
      && validId(c.correlation_id) && !ledger.some(j=>j.correlation_id===c.correlation_id))
    const row=(await get(jobs,1,jobFilter+'&id=eq.'+old.id,jobSelect))[0]
    requireOk(recent(row.started_at) && Date.parse(row.started_at)>=Date.parse(row.created_at)
      && same(row,{...old,status:'running',attempt_count:1,started_at:row.started_at,updated_at:row.started_at,correlation_id:c.correlation_id}))
    requireOk(!correlations.has(row.correlation_id))
    correlations.add(row.correlation_id)
    ledger[124+a]=row
  }

  const intervals=[],summaries=[]
  const coverage={interval_count:96,expected_interval_count:96,covered_duration_minutes:1440,expected_duration_minutes:1440}
  for(const {area,raw,fetched} of input) {
    const rows=JSON.parse(raw)
    const result=validateDay(rows,today,area)
    const stamp=iso(fetched)
    for(const x of rows) {
      intervals.push({source,price_area:area,time_start:iso(x.time_start),time_end:iso(x.time_end),
        sek_per_kwh:x.SEK_per_kWh,eur_per_kwh:x.EUR_per_kWh,exchange_rate:x.EXR,
        resolution:'quarter_hour',source_payload:x,updated_at:stamp})
    }
    summaries.push({source,price_area:area,price_date:today,period_start:quarters(today,0),period_end:quarters(today,96),
      ...coverage,...result,resolution:'quarter_hour',quality_issues:[],status:'verified',
      provider_fetched_at:stamp,verified_at:stamp,updated_at:stamp})
  }
  intervals.sort((x,y)=>x.time_start.localeCompare(y.time_start)||x.price_area.localeCompare(y.price_area))
  async function add(table,expected,sortKey) {
    const result=await rest(table+'?select=*','POST',expected)
    requireOk(Array.isArray(result) && result.length===expected.length)
    result.sort((x,y)=>sortKey(x).localeCompare(sortKey(y)))
    for(const [i,r] of result.entries()) {
      requireOk(validId(r.id) && recent(r.created_at))
      const normalized={...r}
      delete normalized.id
      delete normalized.created_at
      if(table===ds) {
        requireOk(r.locked_at===null)
        delete normalized.locked_at
      }
      for(const k of ['time_start','time_end','period_start','period_end','updated_at','provider_fetched_at','verified_at']) {
        if(k in expected[i]) normalized[k]=iso(r[k])
      }
      requireOk(same(normalized,expected[i]))
    }
    return result
  }
  phase='insert 384 new quarters'
  await guard()
  data.push(...await add(iv,intervals,x=>iso(x.time_start)+x.price_area))
  phase='verify quarters before daily insert'
  requireOk(same(data,await quarterRows(data.length)))
  // Daily summaries are absent until the next insert.
  await guard()
  phase='insert four verified summaries'
  daily.push(...await add(ds,summaries,x=>x.price_area))
  for(const [a,area] of areas.entries()) {
    phase='complete '+area
    await guard()
    const j=ledger[124+a]
    const filter=new URLSearchParams({id:'eq.'+j.id,provider:'eq.'+source,price_area:'eq.'+area,calendar_date:'eq.'+today,
      status:'eq.running',attempt_count:'eq.1',correlation_id:'eq.'+j.correlation_id,started_at:'eq.'+j.started_at,
      updated_at:'eq.'+j.updated_at,source_checksum:'is.null',completed_at:'is.null'})
    const finish=iso(Date.now())
    requireOk(Date.parse(finish)>=Date.parse(j.started_at))
    const patch={status:'completed',completed_at:finish,updated_at:finish,source_checksum:daily[124+a].source_checksum,
      result_summary:{...coverage,backfill:true,raw_sha256:rawPins[area],provider_fetched_at:iso(input[a].fetched)}}
    const rows=await rest(jobs+'?select='+jobSelect+jobFilter+'&'+filter,'PATCH',patch)
    requireOk(Array.isArray(rows) && rows.length===1 && iso(rows[0].completed_at)===finish
      && same(rows[0],{...j,...patch,completed_at:rows[0].completed_at,updated_at:rows[0].completed_at}))
    ledger[124+a]=rows[0]
  }
  phase='verify complete data and evidence before publication'
  await guard(true)
  for(const {area,period,p} of targets) {
    phase='publish '+area+' '+period
    await guard()
    const filter='&price_area=eq.'+area+'&reference_period=eq.'+period+'&status=eq.active'
    requireOk(same((await get(market,1,filter))[0],p))
    const args=preview(daily,area,period,Date.now())
    requireOk(args.p_source_checksum!==p.source_checksum && args.p_source_as_of===iso(input[areas.indexOf(area)].fetched)
      && args.p_period_end===today && Date.parse(args.p_source_as_of)>Date.parse(p.source_as_of))
    const receipt=await rest('rpc/gridex_publish_market_price_preview_v2','POST',args)
    requireOk(receipt.created===true && receipt.unchanged===false && receipt.source_checksum===args.p_source_checksum
      && validId(receipt.preview_id) && !prices.some(x=>x.id===receipt.preview_id))
    const row=(await get(market,1,'&id=eq.'+receipt.preview_id))[0]
    requireOk(row.id===receipt.preview_id && recent(row.created_at) && row.updated_at===row.created_at)
    requireOk(same((await get(market,1,filter))[0],row))
    verifyPreview(row,args)
    prices.push(row)
    p.status='superseded'
    p.updated_at=row.created_at
  }
  phase='final readback'
  await guard(true)
  inWindow()
  requireOk(prices.filter(p=>p.status==='superseded').length===72)
  requireOk(prices.length===84 && prices.filter(p=>p.status==='active' && Date.parse(p.stale_after)>Date.now()).length===12)
  console.log('TEST: four new verified days, 384 new quarters, twelve 180-minute previews and preserved history. Check independently.')
}

try {
  const env=process.env
  requireOk(env.GITHUB_REPOSITORY==='heke99/gridex-ops-platform' && env.GITHUB_EVENT_NAME==='push'
    && env.GITHUB_REF==='refs/heads/codex/gridex-staging-spot-20261230'
    && env.GITHUB_ACTOR==='heke99' && env.GITHUB_RUN_ATTEMPT==='1' && /^\d+$/.test(env.GITHUB_RUN_ID)
    && env.RUNNER_TEMP && env.NODE_TLS_REJECT_UNAUTHORIZED!=='0' && /^[a-f0-9]{40}$/.test(main))
  inWindow(true)
  if (process.argv[2]==='collect') await collect()
  else if (process.argv[2]==='staging') await staging()
  else requireOk(false)
} catch {
  console.error('Stopped at '+phase+'. Independently check all state before any further action.')
  process.exitCode=1
}
