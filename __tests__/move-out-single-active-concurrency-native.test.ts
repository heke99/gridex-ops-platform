// finding: K23
// Native concurrency proof for the shared move-out rule (20261203010000): an API
// call and a portal call for the same company, customer and site in two separate
// Postgres sessions create exactly one move-out and one case; the loser gets
// move_out_already_active. Runs only against a DISPOSABLE database given as a psql
// argv in MOVE_OUT_NATIVE_PSQL (JSON array), for example an isolated container
// with network none:
//   MOVE_OUT_NATIVE_PSQL='["docker","exec","-i","fumove-db","psql","-h","localhost","-U","postgres","-d","fumove"]'
// The test refuses a database that already has public.customers.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { moveOutSingleActiveFixtureSql, stockholmDay as day } from './helpers/moveOutSingleActiveFixture'

const argvJson = process.env.MOVE_OUT_NATIVE_PSQL
const psqlArgv: string[] = argvJson ? JSON.parse(argvJson) : []

type Result = { code: number | null; out: string; err: string }

function session(name: string): { child: ChildProcessWithoutNullStreams; send: (sql: string) => void; done: Promise<Result> } {
  const [command, ...args] = psqlArgv
  const child = spawn(command!, [...args, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], {
    env: { ...process.env, PGAPPNAME: name, PGOPTIONS: '-c statement_timeout=60000 -c lock_timeout=60000' },
  })
  let out = '', err = ''
  child.stdout.on('data', chunk => { out += chunk })
  child.stderr.on('data', chunk => { err += chunk })
  const done = new Promise<Result>(resolve => child.on('close', code => resolve({ code, out, err })))
  return { child, send: sql => child.stdin.write(`${sql}\n`), done }
}

async function run(sql: string, name = `fumove-${randomUUID()}`): Promise<Result> {
  const worker = session(name)
  worker.send(sql)
  worker.child.stdin.end()
  return worker.done
}

async function query(sql: string): Promise<string> {
  const result = await run(sql)
  if (result.code !== 0) throw new Error(result.err)
  return result.out.trim()
}

// PGAPPNAME is not forwarded through `docker exec`, so the session sets it itself.
const named = (name: string, sql: string) => `set application_name = '${name}';\n${sql}`

async function waitForLock(name: string) {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const waiting = await query(`select count(*) from pg_stat_activity where application_name = '${name}' and wait_event_type = 'Lock'`)
    if (waiting === '1') return
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error(`session ${name} never waited on the site lock`)
}

const company = randomUUID(), customer = randomUUID(), user = randomUUID(), authSession = randomUUID(), client = randomUUID()

const apiCall = (siteRef: string, key: string, offset: number) => `select public.gridex_submit_customer_move_out_v2('${JSON.stringify({
  company_id: company, customer_id: customer, api_client_id: client, idempotency_key: key,
  facility_reference: siteRef, requested_move_out_date: day(offset),
})}'::jsonb)->>'completion_reference';`
const portalCall = (siteId: string, offset: number) =>
  `select public.gridex_submit_portal_move_out_v1('${company}','${customer}','${user}','${authSession}','${randomUUID()}',`
  + `'${siteId}',null,'${day(offset)}'::date,'Flyttar')->>'receipt';`

async function newSite() {
  const siteId = randomUUID(), reference = `FAC-${siteId.slice(0, 8)}`
  await query(`insert into public.customer_sites values ('${siteId}','${company}','${customer}','${reference}')`)
  return { siteId, reference }
}

async function siteCounts(siteId: string) {
  const [completions, cases] = (await query(`select
    (select count(*) from public.customer_portal_completions where site_id = '${siteId}') || ',' ||
    (select count(*) from public.customer_cases where site_id = '${siteId}')`)).split(',').map(Number)
  return { completions, cases }
}

describe.skipIf(psqlArgv.length === 0)('move-out single active rule under concurrency (native)', () => {
  beforeAll(async () => {
    expect(await query(`select to_regclass('public.customers') is null`)).toBe('t')
    const installed = await run(moveOutSingleActiveFixtureSql())
    expect(installed.err).not.toMatch(/ERROR/)
    await query(`insert into public.customers(id, company_id, external_customer_id) values ('${customer}','${company}','CUST-N');
      insert into auth.users values ('${user}', null, null);
      insert into auth.sessions values ('${authSession}', '${user}', null);
      insert into public.customer_portal_accounts(user_id, customer_id, company_id, is_active, status, role, activated_at)
        values ('${user}','${customer}','${company}', true, 'active', 'owner', now());`)
  }, 120_000)

  afterAll(async () => {
    if (psqlArgv.length === 0) return
    await run(`drop schema if exists gridex_portal_intake cascade; drop schema if exists auth cascade;
      drop function if exists public.gridex_submit_customer_move_out_v2(jsonb), public.gridex_submit_customer_move_out_v1(jsonb),
        public.gridex_submit_portal_move_out_v1(uuid, uuid, uuid, uuid, uuid, uuid, uuid, date, text),
        public.gridex_require_no_active_move_out_v1(uuid, uuid, uuid), public.ediel_require_portal_retention_access_v1(uuid, uuid);
      drop table if exists public.customers, public.customer_portal_accounts, public.customer_sites, public.customer_contracts,
        public.customer_cases, public.customer_portal_completions, public.domain_events, public.event_outbox, public.audit_logs,
        public.permissions, public.roles, public.role_permissions cascade;`)
  })

  it.each([
    { first: 'portal', second: 'api' },
    { first: 'api', second: 'portal' },
  ] as const)('$first holds the site, $second waits on it and is refused; one move-out, one case', async ({ first, second }) => {
    const { siteId, reference } = await newSite()
    const call = (kind: 'api' | 'portal', offset: number) =>
      kind === 'api' ? apiCall(reference, `native-key-${randomUUID()}`, offset) : portalCall(siteId, offset)
    const holderName = `fumove-holder-${randomUUID().slice(0, 8)}`, waiterName = `fumove-waiter-${randomUUID().slice(0, 8)}`
    const holder = session(holderName)
    holder.send(named(holderName, `begin;\n${call(first, 14)}`))
    // The holder's command has returned (its site lock is held) once it is idle in the transaction.
    for (let attempt = 0; ; attempt += 1) {
      const state = await query(`select state from pg_stat_activity where application_name = '${holderName}'`)
      if (state === 'idle in transaction') break
      if (attempt > 300) throw new Error(`holder did not reach idle in transaction: ${state}`)
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    const waiter = session(waiterName)
    // A different date: before the fix the API inserted a second active move-out.
    waiter.send(named(waiterName, call(second, 30)))
    waiter.child.stdin.end()
    await waitForLock(waiterName)
    holder.send('commit;')
    holder.child.stdin.end()
    const [held, waited] = await Promise.all([holder.done, waiter.done])
    expect(held.code, held.err).toBe(0)
    expect(waited.code).not.toBe(0)
    expect(waited.err).toMatch(/move_out_already_active/)
    expect(await siteCounts(siteId)).toEqual({ completions: 1, cases: 1 })
  }, 60_000)

  it('simultaneous API and portal calls on 20 sites create exactly one move-out per site', async () => {
    const sites = await Promise.all(Array.from({ length: 20 }, () => newSite()))
    const results = await Promise.all(sites.flatMap(({ siteId, reference }) => [
      run(apiCall(reference, `native-race-${randomUUID()}`, 21)).then(result => ({ siteId, result })),
      run(portalCall(siteId, 45)).then(result => ({ siteId, result })),
    ]))
    for (const { siteId, reference } of sites) {
      const mine = results.filter(entry => entry.siteId === siteId).map(entry => entry.result)
      expect(mine.filter(result => result.code === 0), reference).toHaveLength(1)
      const refused = mine.filter(result => result.code !== 0)
      expect(refused, reference).toHaveLength(1)
      expect(refused[0]!.err).toMatch(/move_out_already_active/)
      expect(await siteCounts(siteId)).toEqual({ completions: 1, cases: 1 })
    }
  }, 120_000)
})
