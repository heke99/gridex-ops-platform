// Run from the repository root with Node 22. No connections or application workers.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createFullCanonicalDatabase } from '../../__tests__/helpers/fullCanonicalSchemaDatabase.ts'

const backlog = process.argv.includes('--backlog')
const path = 'quality/vaga-20270108/'
const migration = readFileSync('supabase/migrations/20270120680650_cron_read_indexes.sql', 'utf8')
const sql = readFileSync('supabase/schema.sql', 'utf8')
const crons = JSON.parse(readFileSync('vercel.json', 'utf8')).crons
const minutes = (field, maximum) => field.split(',').reduce((n, range) => {
  const [values, step = 1] = range.split('/')
  const [from, to = from] = values === '*' ? [0, maximum] : values.split('-').map(Number)
  return n + Math.floor((to - from) / step) + 1
}, 0)
function times(suffix) {
  const found = crons.filter(row => row.path.split('?')[0].endsWith('/' + suffix))
  assert.ok(found.length)
  return found.reduce((n, { schedule }) => {
    const [minute, hour, ...days] = schedule.split(' ')
    assert.equal(days.join(' '), '* * *')
    return n + minutes(minute, 59) * minutes(hour, 23)
  }, 0)
}
const ack = times('ack-deadlines'), alarm = times('alarm-mail')
const extra = times('customer-operations/cron')
const script = name => sql.split('CREATE FUNCTION ' + name + '(')[1].split(/\n\$\w*\$;/)[0]
const watch = [...script('public.ediel_actor_test_watch_sweep_v1').matchAll(/FOR r IN ([\s\S]*?) LOOP/g)]
  .map(match => match[1].replaceAll('v_limit', '100').replace('s.enforcement_changed_at', "now() - interval '1 day'"))
const withdrawal = script('public.gridex_prepare_ediel_withdrawal_sweep_v1')
const opened = script('gridex_answer_alarms.open_v1')
const cases = []
function add(name, daily, statement, ordered = true) {
  cases.push({ name, daily, statement: statement.replaceAll('public.', 'prov.'), ordered })
}
const bound = ' and company_id is not null and ediel_message_id is not null'
const timer = 'select id,company_id,ediel_message_id,timer_type,warning_at,critical_at,due_at,status,payload,updated_at from public.ediel_sla_timers where '
const active = "status in ('open','warning','critical')"
for (const [label, where] of [
  ['Aktiva frister', active + bound + ' order by due_at'],
  ['Passerade frister', "status='expired'" + bound + ' order by updated_at'],
  ['Återstående historik', "status in ('resolved','cancelled') and payload->>'expiryHistoryPending'='v1'" + bound + ' order by updated_at'],
]) {
  add(label, ack, timer + where + ' limit 200')
  add(label, extra, timer + where + ' limit 40')
}
add('Frister utan koppling', ack + extra, 'select count(*) from public.ediel_sla_timers where ' + active + ' and (company_id is null or ediel_message_id is null)')
add('Hållna meddelanden', ack, watch[0])
add('Mottagna besked', ack, watch[1])
add('Avbrutna ärenden', ack, watch[2])
add('Öppna provärenden', ack, watch[4])
add('Bevakade återtag', ack, withdrawal.split('FROM (SELECT ')[1].split(') w)')[0].replace(/^/, 'select ').replace('v_limit', '100'))
add('Obesvarade förfrågningar', times('inbound-mail/cron'), "select id,company_id,sent_at from public.outbound_requests where status in ('sent','prepared','queued') and acknowledged_at is null and company_id is not null and sent_at<now()-interval '30 minutes' order by sent_at limit 100")
add('Manuella mejl', times('manual-email/outbox/process'), "select id,company_id,request_id,attempts,recipient_resolution,queued_at from public.manual_email_outbox where status='queued' and external_delivery=true and next_attempt_at<=now() order by queued_at limit 250")
const fields = readFileSync('lib/email/emailOutbox.ts', 'utf8').match(/const QUEUE_FIELDS = "([^"]+)"/)[1]
add('Bolagets mejl', times('internal/email/outbox/process'), 'select ' + fields + " from public.tenant_email_outbox where status='queued' and dead_letter_at is null and (next_attempt_at is null or next_attempt_at<=now()) order by created_at limit 25")
add('Manuella brevlådor', times('manual-inbound/cron'), "select id,company_id,environment,imap_host,imap_port,imap_username,imap_secret_reference,imap_folder,imap_secure,from_email,metadata,locked_at,locked_by,poll_interval_minutes,last_polled_at,is_verified from public.manual_communication_mailboxes where is_active and is_verified and imap_host is not null and environment='production'", false)
add('Spärrlistor', times('crl-refresh'), 'select gridex_certificate_trust.crl_sources_v1()')
add('Gamla lås', times('ediel/outbox/process') * 4, "select id,company_id,environment,locked_at,locked_by,current_send_attempt_id from public.ediel_outbox where status='sending' and locked_at<now()-interval '10 minutes' order by updated_at,locked_at,id limit 100")
// Access paths of the alarm queries. No dispatch or lookup of the actual recipient.
add('Svarsuppgifter', 2 * alarm, opened.split('with task as materialized (')[1].split('), found as')[0], false)
add('Väntande bekräftelser', 2 * alarm, "select i.id, i.company_id,i.ediel_message_id,i.created_at from public.ediel_inbound_cases i where i.status='pending_review' and i.message_code='Z04'", false)
add('Väntande anvisningar', alarm, script('gridex_answer_alarms.covered_v1').split('notices as materialized (')[1].split('), delivered as')[0], false)
add('Mottagen anvisning', alarm, script('public.gridex_ops_alarm_mail_queue_sources_v1').split('critical) AS (')[1].split('UNION ALL')[0], false)
add('Varningar om aktörsprov', alarm, 'select t.id,t.company_id,t.created_at,t.due_at,t.assigned_to,t.metadata from public.customer_operation_tasks t where ' + script('public.gridex_actor_test_alarms_v1').split('WHERE t.task_type = ')[1].replace(/^/, 't.task_type = '), false)

function median(rows) { return rows.sort((a, b) => a - b)[Math.floor(rows.length/2)] }
async function measure(db, test) {
  const { rows } = await db.query(test.statement)
  if (!test.ordered) rows.sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  const samples = []
  for (let i = 0; i < 5; i++) {
    const explain = await db.query('explain (analyze, buffers, timing off, format json) ' + test.statement)
    const result = explain.rows[0]['QUERY PLAN'][0]
    const plan = result.Plan
    samples.push({ blocks: plan['Shared Hit Blocks'] + plan['Shared Read Blocks'], ms: result['Execution Time'] })
  }
  return { rows, blocks: median(samples.map(x => x.blocks)), ms: median(samples.map(x => x.ms)) }
}
async function run(db) {
  await db.exec(readFileSync(path + 'cron-prov.sql', 'utf8').replaceAll('ACTIVE_WINDOW', backlog ? '12000' : '1440'))
  // Check that the exact migration also works on the unmodified canonical schema.
  await db.exec('begin')
  const indexes = await db.query("select indexname from pg_indexes where schemaname='public' and left(indexname,7)='cron43_'")
  if (!indexes.rows.length) await db.exec(migration)
  assert.equal((await db.query("select count(*)::int as n from pg_indexes where schemaname='public' and left(indexname,7)='cron43_'")).rows[0].n, migration.match(/CREATE INDEX /g).length)
  await db.exec('rollback')
  await db.exec('begin')
  const tables = await db.query("select tablename from pg_tables where schemaname='prov'")
  for (const { tablename } of tables.rows) await db.exec('analyze prov.' + tablename)
  const totals = new Map()
  for (const test of cases) test.before = await measure(db, test)
  await db.exec(migration.replaceAll('public.', 'prov.'))
  for (const test of cases) {
    const { name, daily, before } = test
    const after = await measure(db, test)
    assert.deepEqual(after.rows, before.rows, name)
    const row = totals.get(name) ?? { name, daily: 0, rows: 0, before: 0, after: 0, oldMs: 0, newMs: 0 }
    row.rows += before.rows.length
    row.daily += daily
    row.before += daily * before.blocks
    row.after += daily * after.blocks
    row.oldMs += Math.round(daily * before.ms)
    row.newMs += Math.round(daily * after.ms)
    totals.set(name, row)
  }
  const ranking = Array.from(totals.values()).sort((a,b) => b.before - a.before)
  console.table(ranking)
  const top = ranking.slice(0,10)
  const sum = key => top.reduce((n, row) => n + row[key], 0)
  console.log({ before: sum('before'), after: sum('after'), oldMs: sum('oldMs'), newMs: sum('newMs') })
  // Both loads check the full answer of every query. A long backlog is a sensitivity test.
  if (!backlog) for (const entry of top) assert.ok(entry.after * 2 <= entry.before, entry.name)
  await db.exec('rollback')
}
const db = await createFullCanonicalDatabase()
try { await run(db) } finally { await db.close() }
