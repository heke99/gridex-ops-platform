// One isolated run for the empty TEST database. No month, settlement or customer operations.
import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

const areas = ['SE1', 'SE2', 'SE3', 'SE4']
const source = 'elprisetjustnu'
const expected = '43a2052a363a81a4ec06df26ebf736db87a83af4f6aef7dd463cd80d1adebeb8'
const stageRef = 'pqzxwhesganzwyhfmswt'
const origin = 'https://' + stageRef + '.supabase.co'
const file = process.env.RUNNER_TEMP + '/gridex-prices-20261228.json'
function requireOk(ok) { if (!ok) throw new Error('invariant') }
const iso = n => new Date(n).toISOString()
const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const at = (date, q) => iso(Date.parse(date + 'T00:00:00+01:00') + q * 900000)
const dates = Array.from({length: 30}, (_, i) => iso(Date.UTC(2026, 10, 29 + i)).slice(0, 10))
const scope = dates.flatMap(date => areas.map(area => ({date, area})))
function validate(input) {
  requireOk(input.length === 120 && createHash('sha256').update(input.map(x => x.raw).join('')).digest('hex') === expected)
  return scope.map(({date, area}, i) => {
    const {raw, fetched} = input[i]
    requireOk(Number.isFinite(fetched) && Date.now() >= fetched && Date.now() - fetched < 600000)
    const rows = JSON.parse(raw)
    requireOk(rows.length === 96)
    const intervals = rows.map((row, j) => {
      const {SEK_per_kWh: sek, EUR_per_kWh: eur, EXR: exr} = row
      requireOk([sek, eur, exr].every(Number.isFinite) && exr > 0)
      const time_start = at(date, j), time_end = at(date, j + 1)
      requireOk(iso(row.time_start) === time_start && iso(row.time_end) === time_end)
      return {source, price_area:area, time_start, time_end, sek_per_kwh:sek, eur_per_kwh:eur,
        exchange_rate:exr, resolution:'quarter_hour', source_payload:row}
    })
    const prices = intervals.map(x => x.sek_per_kwh)
    const average = prices.reduce((sum, p) => sum + p * 900000, 0) / 86400000
    const summary = {source, price_area:area, price_date:date, period_start:at(date,0), period_end:at(date,96),
      interval_count:96, expected_interval_count:96, covered_duration_minutes:1440, expected_duration_minutes:1440,
      average_sek_per_kwh:Math.round(average * 1000000) / 1000000, min_sek_per_kwh:Math.min(...prices),
      max_sek_per_kwh:Math.max(...prices), resolution:'quarter_hour', quality_issues:[], status:'verified',
      source_checksum:hash(intervals.map(x => [x.source,x.price_area,x.time_start,x.time_end,x.sek_per_kwh,x.resolution])), provider_fetched_at:iso(fetched)}
    return {date, area, intervals, summary, id:randomUUID()}
  })
}
async function collect() {
  const input = []
  for (const {date, area} of scope) {
    const path = date.slice(0,4) + '/' + date.slice(5) + '_' + area + '.json'
    const res = await fetch('https://www.elprisetjustnu.se/api/v1/prices/' + path,
      {redirect:'error', cache:'no-store', signal:AbortSignal.timeout(15000)})
    requireOk(res.status === 200 && res.headers.get('content-type')?.includes('application/json'))
    input.push({raw:await res.text(), fetched:Date.now()})
    await delay(700)
  }
  validate(input)
  await writeFile(file, JSON.stringify(input), {flag:'wx', mode:0o600})
  console.log('Validated 120 public days, 11520 quarters')
}
let phase = 'preflight'
async function loadStage() {
  const {STAGING_PROJECT, STAGING_URL, STAGING_KEY} = process.env
  requireOk(STAGING_PROJECT === stageRef && STAGING_URL?.replace(/\/$/,'') === origin && STAGING_KEY)
  const days = validate(JSON.parse(await readFile(file, 'utf8')))
  function windowOpen() {
    const now = new Date()
    requireOk(now.toISOString().startsWith('2026-12-28T') && now.getUTCHours() >= 8 && now.getUTCHours() < 22
      && (now.getUTCMinutes() < 12 || now.getUTCMinutes() > 17))
  }
  windowOpen()
  requireOk(new Date().getUTCMinutes() >= 18 && new Date().getUTCMinutes() <= 52)
  async function rest(path, body, method = body ? 'POST' : 'GET') {
    windowOpen()
    const res = await fetch(origin + '/rest/v1/' + path, {redirect:'error', method, signal:AbortSignal.timeout(25000),
      headers:{apikey:STAGING_KEY, Authorization:'Bearer ' + STAGING_KEY, 'Content-Type':'application/json',
        Prefer:'return=representation'}, body:body ? JSON.stringify(body) : undefined})
    requireOk(res.ok)
    return res.json()
  }
  async function empty(table, criteria = '') {
    const found = await rest(table + '?select=id&limit=1' + criteria)
    requireOk(Array.isArray(found) && found.length === 0)
  }
  async function insert(table, rows) {
    const result = await rest(table + '?select=id', rows)
    requireOk(Array.isArray(result) && result.length === rows.length && result.every(x => x.id))
  }
  const jobs = 'spot_price_import_jobs', iv = 'spot_price_intervals', ds = 'spot_price_daily_summaries'
  const previews = 'market_price_previews', months = 'spot_price_monthly_summaries', runs = 'spot_price_import_runs'
  for (const table of [jobs, iv, ds, months, runs, previews]) await empty(table)
  phase = 'reserve new dates'
  // Insert the complete set of queued jobs atomically. Never reclaim a pre-existing job.
  await insert(jobs, days.map(({id,date,area}) => ({id, provider:source, price_area:area, calendar_date:date, status:'queued'})))
  for (const day of days) {
    const {id,date,area,intervals,summary} = day
    phase = 'claim ' + date + ' ' + area
    const claimed = await rest('rpc/gridex_claim_spot_price_import_job',
      {p_provider:source,p_price_area:area,p_calendar_date:date,p_company_id:null,p_force:false})
    requireOk(claimed.length === 1 && claimed[0].id === id && claimed[0].claimed === true
      && claimed[0].attempt_count === 1 && claimed[0].status === 'running')
    const scopeFilter = '?id=eq.' + id + '&company_id=is.null&status=eq.running&attempt_count=eq.1&correlation_id=eq.' + claimed[0].correlation_id
    requireOk((await rest(jobs + scopeFilter + '&select=id')).length === 1)
    phase = 'insert ' + date + ' ' + area
    await insert(iv, intervals)
    await insert(ds, [{...summary, verified_at:iso(Date.now())}])
    const completed = iso(Date.now())
    const done = await rest(jobs + scopeFilter + '&select=id', {status:'completed',completed_at:completed,updated_at:completed,
      source_checksum:summary.source_checksum, result_summary:{backfill:true,interval_count:96,expected_interval_count:96,
        covered_duration_minutes:1440,expected_duration_minutes:1440}}, 'PATCH')
    requireOk(done.length === 1 && done[0].id === id)
  }
  phase = 'verify summaries'
  for (const table of [months, runs, previews]) await empty(table)
  const all = await rest(ds + '?select=id,price_area,price_date,source_checksum,average_sek_per_kwh,provider_fetched_at,verified_at,updated_at,locked_at,covered_duration_minutes,expected_duration_minutes,resolution&source=eq.elprisetjustnu&status=eq.verified&order=price_date.desc')
  requireOk(all.length === 120)
  for (const day of days) {
    const row = all.find(x => x.price_area === day.area && x.price_date === day.date)
    requireOk(row?.covered_duration_minutes === 1440 && row.expected_duration_minutes === 1440 &&
      row.resolution === 'quarter_hour' && row.verified_at && !row.locked_at)
    requireOk(row.source_checksum === day.summary.source_checksum && row.average_sek_per_kwh === day.summary.average_sek_per_kwh)
  }
  for (const area of areas) {
    const history = all.filter(x => x.price_area === area)
    for (const [period,n] of [['latest_complete_day',1],['rolling_7_days',7],['rolling_30_days',30]]) {
      phase = 'preview ' + area + ' ' + n
      const rows = history.slice(0,n)
      requireOk(rows.length === n && rows.every((x,j) => x.price_date === dates[29-j]))
      const asOf = iso(Math.max(...rows.flatMap(x =>
        [x.provider_fetched_at,x.verified_at,x.locked_at,x.updated_at].map(t => Date.parse(t) || 0))))
      const generated = Date.now()
      const checksum = hash(rows.map(x => [x.id,x.price_date,x.source_checksum,x.average_sek_per_kwh,x.covered_duration_minutes,x.expected_duration_minutes]))
      await empty(previews, '&price_area=eq.' + area + '&reference_period=eq.' + period)
      const result = await rest('rpc/gridex_publish_market_price_preview_v2', {
        p_provider:source, p_price_area:area, p_reference_period:period, p_period_start:rows.at(-1).price_date,
        p_period_end:rows[0].price_date, p_source_as_of:asOf, p_generated_at:iso(generated),
        p_price_sek_per_kwh:rows.reduce((s,x) => s + x.average_sek_per_kwh * 1440,0) / (n * 1440),
        p_stale_after:iso(generated + 180 * 60000), p_requested_days:n, p_included_days:n,
        p_fallback_used:false, p_fallback_reason:null, p_source_summary_ids:rows.map(x => x.id),
        p_source_checksum:checksum, p_source_resolution:'quarter_hour',
        p_metadata:{requested_days:n,included_days:n,duration_weighted:true,source_resolution:'quarter_hour',source_as_of:asOf,generated_at:iso(generated)}
      })
      requireOk(result.created === true && result.source_checksum === checksum)
    }
  }
  console.log('TEST only: 120 days, 11520 quarters, 12 indicative previews. Check staging independently.')
}
try {
  requireOk(process.env.GITHUB_REPOSITORY === 'heke99/gridex-ops-platform' && process.env.GITHUB_EVENT_NAME === 'push'
    && process.env.GITHUB_REF === 'refs/heads/codex/gridex-staging-spot-20261228' && process.env.GITHUB_RUN_ATTEMPT === '1')
  if (process.argv[2] === 'collect') await collect()
  else if (process.argv[2] === 'staging') await loadStage()
  else requireOk(false)
} catch {
  console.error('Stopped at ' + phase + '. Check state before any further action.')
  process.exitCode = 1
}
