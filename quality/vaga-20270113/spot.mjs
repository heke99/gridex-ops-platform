// Fyra anslutningar till PostgreSQL. Fångstens verkliga tabeller, utlösare och låsfunktion.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import ts from 'typescript'
import { createRequire } from 'node:module'
const { Client } = createRequire(import.meta.url)(process.env.GRIDEX_PG_MODULES + '/pg')
const dir = process.env.GRIDEX_SPOT_DB
assert.match(dir, /^\/dev\/shm\/gridex-spot-[a-zA-Z0-9]+$/)
const source = fs.readFileSync('__tests__/helpers/fullCanonicalSchemaDatabase.ts', 'utf8')
fs.writeFileSync(dir+'/schema.cjs', ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)
const { loadFullCanonicalSchema } = createRequire(import.meta.url)(dir + '/schema.cjs')
const clients = []
async function open() {
  const c = new Client({ user: 'postgres', host: '127.0.0.1', port: 54876, database: 'postgres',
    password: fs.readFileSync(dir+'/pass', 'utf8').trim(), ssl: false, statement_timeout: 60000 })
  clients.push(c)
  await c.connect()
  assert.equal((await c.query('show data_directory')).rows[0].data_directory, dir+'/data')
  return c
}

const migration = name => fs.readFileSync('supabase/migrations/' + name + '.sql', 'utf8')
const change = "update spot_price_intervals set sek_per_kwh=3.75 where time_start >= '2026-11-30 00:00+01'"
const lock = "select gridex_lock_spot_price_month('elprisetjustnu','SE3','2026-11',null,'Prov') as receipt"
const actor = `set role service_role; set request.jwt.claims='{"role":"service_role"}'`

async function check() {
  const db = await open(), writer = await open(), locker = await open()
  db.exec = db.query.bind(db)
  await loadFullCanonicalSchema(db)
  await db.query(migration('20270120679402_spot_month_contiguous_weighted'))
  await db.query(migration('20270120680710_spot_month_atomic_lock'))
  await locker.query(actor)
  await db.query(`
    with days as (
      select d::date as day, d::timestamp at time zone 'Europe/Stockholm' s,
        (d::date+1)::timestamp at time zone 'Europe/Stockholm' e,
        case when d::date='2026-11-30' then interval '15 minutes' else interval '1 hour' end step
      from generate_series(timestamp '2026-11-01',timestamp '2026-11-30',interval '1 day') d
    ), prices as (
      insert into spot_price_intervals(price_area,time_start,time_end,sek_per_kwh,resolution)
        select 'SE3',t,t+step,0.75,case step when interval '1 hour' then 'hourly' else 'quarter_hour' end
        from days cross join lateral generate_series(s,e-step,step) t
    ) insert into spot_price_daily_summaries(price_area,price_date,period_start,period_end,average_sek_per_kwh,
        min_sek_per_kwh,max_sek_per_kwh,expected_interval_count,status,verified_at,source_checksum,covered_duration_minutes,expected_duration_minutes)
      select 'SE3',day,s,e,0.75,0.75,0.75,extract(epoch from e-s)/extract(epoch from step),'verified',now(),'prov',1440,1440 from days;
    insert into spot_price_monthly_summaries(price_area,billing_month,average_sek_per_kwh,min_sek_per_kwh,max_sek_per_kwh)
      values('SE3','2026-11',0,0,0)`)
  const before = (await db.query('select * from spot_price_monthly_summaries')).rows[0]
  assert.equal(before.status, 'verified')
  assert.equal(+before.average_sek_per_kwh, 0.75)
  const blocked = async (client, blocker) => {
    for (let n = 0; n < 150; n++) {
      const row = (await db.query('select $1 = any(pg_blocking_pids($2)) as waiting', [blocker.processID, client.processID])).rows[0]
      if (row.waiting) return
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.fail('Den samtidiga skrivningen väntade inte på rätt anslutning')
  }
  await locker.query('begin isolation level repeatable read')
  await assert.rejects(locker.query(lock), { code: '40001' })
  await locker.query('rollback')
  const daily = await open()
  await writer.query('begin')
  assert.equal((await writer.query(change)).rowCount, 96)
  await locker.query('begin')
  const locking = locker.query(lock).catch(e => e)
  await blocked(locker, writer)
  await writer.query('commit')
  const locked = await locking
  if (locked instanceof Error) throw locked
  const receipt = locked.rows[0].receipt
  assert.equal(receipt.status, 'locked')
  assert.equal(receipt.average_sek_per_kwh, 0.85)
  assert.equal(receipt.max_sek_per_kwh, 3.75)
  assert.notEqual(receipt.source_checksum, before.source_checksum)
  const writing = writer.query(change.replace('3.75', '9')).catch(e => e)
  const dayChange = daily.query("update spot_price_daily_summaries set status='incomplete' where price_date='2026-11-30'").catch(e => e)
  await blocked(writer, locker)
  await blocked(daily, locker)
  await locker.query('commit')
  assert.equal((await writing).rowCount, 96)
  assert.equal((await dayChange).rowCount, 1)
  assert.deepEqual((await locker.query(lock)).rows[0].receipt, receipt)
  const events = await db.query("select payload->>'source_checksum' checksum from canonical_energy_flow_events where event_type='market_price.period.locked'")
  assert.deepEqual(events.rows, [{ checksum: receipt.source_checksum }])
  console.log('OK', (await db.query('show server_version')).rows[0].server_version, '0.75 -> 0.85, båda låsordningarna, ett kvitto')
}

check().catch(error => { console.error(error.message); process.exitCode = 1 })
  .finally(() => Promise.all(clients.map(client => client.end())))
