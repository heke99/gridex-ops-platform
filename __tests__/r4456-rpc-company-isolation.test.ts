// r4456: 24.3
// Bolag A får aldrig läsa eller ändra bolag B:s data genom att skicka med B:s id.
// Provet styrs av katalogen: varje funktion i public som samling 11–14 eller en senare migrering
// skapar eller ändrar, och som authenticated eller service_role får köra, anropas som bolag A med ett
// verkligt id från bolag B och med ett id som inte finns. Utfallen ska vara lika in i felkod och text,
// inget från B får synas och ingen rad hos B får ändras. En ny funktion utan fall gör provet rött.
import { readdirSync, readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyPendingMigrations, createIsolationDatabase } from './helpers/companyIsolationDatabase'
import { checkCollectionFunctions, checkCollectionTables } from './helpers/collectionAccess'
import { IsolationProbe, isEmpty, outcomeKey, SESSION, UNKNOWN_ID, type Outcome, type Role, type Signature } from './helpers/companyIsolationProbe'
import { registryRpcs, checkRegistryRpc } from './helpers/registryRpcIsolation'
import { argumentsFor, CASES, estimatedInvoice } from './helpers/rpcCompanyCases'
import { CHANGED_IN_PLACE, CROSS_COMPANY, WEAK_CONTROL, WITHOUT_ID } from './helpers/rpcCompanyExceptions'
import { COMPANY, MEMBER, PLATFORM_ADMIN, fixedId, type Row, type SeedGraph } from './helpers/twoCompanySeedGraph'

// Filerna däremellan, 20261230–20270102, fanns redan före samling 11.
const inScope = (file: string) => /^\d{14}_.*\.sql$/.test(file) && (file.startsWith('20261229') || file >= '20270103')
/** Funktioner som en migrering skapar eller hämtar ur katalogen för att ändra. */
function namedInMigrations(): string[] {
  const names = new Set<string>()
  for (const file of readdirSync('supabase/migrations').filter(inScope)) {
    const sql = readFileSync(`supabase/migrations/${file}`, 'utf8').replace(/--[^\n]*/g, '')
    for (const match of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:"?public"?\.)?"?(\w+)"?\s*\(|'public\.(\w+)\s*\(/gi)) names.add(match[1] ?? match[2])
  }
  return [...names]
}
const NAMES = [...new Set([...namedInMigrations(), ...CHANGED_IN_PLACE])].sort()

type Run = { role: Role; result: Awaited<ReturnType<IsolationProbe['probe']>> }
let db: PGlite, probe: IsolationProbe, graph: SeedGraph
let surface: Signature[] = []
const done = new Map<string, Promise<Run[]>>()

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyPendingMigrations(db)
  await db.exec(`select pg_catalog.set_config('search_path', 'public, extensions', false)`)
  graph = await createIsolationDatabase(db)
  probe = await IsolationProbe.create(db, graph)
  await probe.captureBaseline()
  surface = await probe.signatures(NAMES)
  for (const name of registryRpcs) expect(surface.filter(item => item.name === name), name).toHaveLength(1)
}, 600_000)
afterAll(async () => { await db?.close() })

function run(name: string): Promise<Run[]> {
  const known = done.get(name)
  if (known) return known
  const started = (async () => {
    const runs: Run[] = []
    if (registryRpcs.includes(name)) {
      const signatures = surface.filter(item => item.name === name)
      return [{role:'service_role' as const, result:await checkRegistryRpc(db, probe, signatures, name)}]
    }
    for (const signature of surface.filter(item => item.name === name)) {
      const roles: Role[] = [...(signature.service ? ['service_role' as const] : []), ...(signature.authenticated ? ['authenticated' as const] : [])]
      for (const entry of [CASES[name] ?? {}].flat()) for (const role of entry.as ? [entry.as] : roles) {
        runs.push({ role, result: await probe.probe(signature, entry, argumentsFor(signature, entry), role) })
      }
    }
    return runs
  })()
  done.set(name, started)
  return started
}

const nothingFromB = (outcome: Outcome) => {
  expect(outcome.touchedB, 'ändrade rader hos bolag B').toEqual([])
  expect(outcome.leaked, `uppgift från bolag B i svaret: ${outcome.error ?? outcome.result.slice(0, 300)}`).toBe(false)
}

describe('bolagsgränsen i databasfunktionerna', () => {
  it('kontrollerar samlingens 130 nya funktioner och utlösare för tre roller', () => checkCollectionFunctions(db))
  it('kontrollerar samlingens 19 nya tabeller i båda riktningarna för tre roller', () => checkCollectionTables(db, graph), 60_000)

  it('reserverar fullmaktsjobbet för tjänsten och journalför bara det utgångna bolagets fullmakt', async () => {
    const { rows } = await db.query(`select rolname, has_function_privilege(oid,
      'public.gridex_expire_overdue_powers_of_attorney_v1(integer)', 'execute') as job,
      has_function_privilege(oid,'public.gridex_poa_validity_end_v1(date,date)','execute') as calendar
      from pg_roles where rolname in ('anon','authenticated','service_role') order by 1`)
    expect(rows).toEqual([
      { rolname: 'anon', job: false, calendar: false },
      { rolname: 'authenticated', job: false, calendar: true },
      { rolname: 'service_role', job: true, calendar: true },
    ])
    const dates = await db.query(`select public.gridex_poa_validity_end_v1('2026-03-30','2026-03-29')
        = timestamptz '2026-03-29 22:00:00+00' as summer,
      public.gridex_poa_validity_end_v1('2026-10-25',null) = timestamptz '2026-10-25 23:00:00+00' as winter,
      public.gridex_poa_validity_end_v1(null,null) is null as unlimited`)
    expect(dates.rows).toEqual([{ summer: true, winter: true, unlimited: true }])
    for (const side of ['A', 'B'] as const) {
      const current = graph.value('powers_of_attorney', side, 'id')
      const other = graph.value('powers_of_attorney', side === 'A' ? 'B' : 'A', 'id')
      await db.exec('begin')
      try {
        await db.exec('set local session_replication_role = replica')
        await db.query(`update public.powers_of_attorney set status='signed', legal_bundle_version_document_id=null, legal_text_version_id=null,
          valid_from=current_date-10,
          valid_to=case when id=$1 then current_date-2 else current_date+2 end,valid_until=null,expires_at=null`, [current])
        await db.exec('set local session_replication_role = origin')
        const before = await db.query('select to_jsonb(p) as data from public.powers_of_attorney p where id=$1', [other])
        expect(before.rows).toHaveLength(1)
        const events = async () => (await db.query(`select company_id,power_of_attorney_id from public.power_of_attorney_events
          where event_type='expired' and payload->>'source'='customer_operations_cron' order by id`)).rows
        expect(await events()).toEqual([])
        await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: 'service_role' })])
        await db.exec('set local role service_role')
        for (const expired of [1, 0]) {
          const result = await db.query('select public.gridex_expire_overdue_powers_of_attorney_v1(1) as outcome')
          expect(result.rows).toEqual([{ outcome: { expired } }])
        }
        await db.exec('reset role')
        expect(await events()).toEqual([{ company_id: COMPANY[side], power_of_attorney_id: current }])
        expect((await db.query('select status from public.powers_of_attorney where id=$1', [current])).rows).toEqual([{ status: 'expired' }])
        expect((await db.query('select to_jsonb(p) as data from public.powers_of_attorney p where id=$1', [other])).rows).toEqual(before.rows)
      } finally { await db.exec('rollback') }
    }
  }, 120_000)
  it('omfattar de ändrade funktionerna och har inga undantag för annat', () => {
    const present = new Set(surface.map(item => item.name))
    expect(CHANGED_IN_PLACE.filter(name => !present.has(name))).toEqual([])
    expect(present.size).toBeGreaterThanOrEqual(254)
    const listed = [CASES, CROSS_COMPANY, WEAK_CONTROL, WITHOUT_ID].flatMap(list => Object.keys(list))
    expect(listed.filter(name => !present.has(name))).toEqual([])
  })

  it('gridex_metering_period_attribution_mode_v1 läser bara det angivna bolagets läge för tjänsten', async () => {
    const name = 'gridex_metering_period_attribution_mode_v1'
    expect(surface.filter(item => item.name === name)).toEqual([{
      name, names: ['p_company_id'], types: ['uuid'], returnsSet: false, authenticated: false, service: true,
    }])
    const access = await db.query(`select rolname, has_function_privilege(oid,
      'public.gridex_metering_period_attribution_mode_v1(uuid)', 'execute') as allowed
      from pg_roles where rolname in ('anon','authenticated','service_role') order by rolname`)
    expect(access.rows).toEqual([
      { rolname: 'anon', allowed: false }, { rolname: 'authenticated', allowed: false }, { rolname: 'service_role', allowed: true },
    ])
    await db.exec('begin')
    try {
      await db.exec('set local role service_role')
      for (const [a, b] of [['aktiv', 'logg'], ['logg', 'aktiv']]) {
        await db.query(`insert into public.metering_period_attribution_settings(company_id, mode)
          values ($1,$2),($3,$4) on conflict (company_id) do update set mode = excluded.mode`, [COMPANY.A, a, COMPANY.B, b])
        const modes = await db.query(`select public.gridex_metering_period_attribution_mode_v1($1) as a,
          public.gridex_metering_period_attribution_mode_v1($2) as b,
          public.gridex_metering_period_attribution_mode_v1($3) as missing`, [COMPANY.A, COMPANY.B, UNKNOWN_ID])
        expect(modes.rows).toEqual([{ a, b, missing: 'logg' }])
      }
    } finally { await db.exec('rollback') }
  })

  it('har inga oprövade namn som får köras', async () => {
    const { rows } = await db.query<{ name: string }>(`select distinct proname as name from pg_proc where pronamespace='public'::regnamespace and proname=any($1::text[])
      and prorettype not in ('trigger'::regtype,'event_trigger'::regtype) and (has_function_privilege('authenticated',oid,'execute') or has_function_privilege('service_role',oid,'execute')) order by 1`, [NAMES])
    expect(rows.map(row => row.name)).toEqual([...new Set(surface.map(item => item.name))].sort())
  })

  it('normaliserar bara den angivna namntexten oavsett bolag, utan uppslag eller skrivningar', async () => {
    const name = 'gridex_grid_owner_name_key'
    const signatures = surface.filter(item => item.name === name)
    expect(signatures).toHaveLength(1)
    expect(signatures[0]).toMatchObject({ names: ['p_name'], types: ['text'], returnsSet: false, service: true })
    // Samma rena SQL-uttryck som granskas innan registret installeras.
    const { rows } = await db.query(`select p.provolatile, p.prosecdef, l.lanname, p.prorettype::regtype::text as result,
      encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') as digest
      from pg_proc p join pg_language l on l.oid = p.prolang
      where p.oid = 'public.gridex_grid_owner_name_key(text)'::regprocedure`)
    expect(rows).toEqual([{ provolatile: 'i', prosecdef: false, lanname: 'sql', result: 'text',
      digest: 'b4597732d33dd066a4c6883db44b62948e56769c894a4ea9b2cf99c23c9118ef' }])
    const runs = await run(name)
    expect(runs.map(r => r.role).sort()).toEqual(signatures[0].authenticated ? ['authenticated', 'service_role'] : ['service_role'])
    for (const { result: { own } } of runs) {
      expect(own.error).toBeNull()
      expect(own.writes).toEqual([])
      nothingFromB(own)
    }
    const names = [null, ' Test-EL AB ', 'Test EL Aktiebolag', COMPANY.A, COMPANY.B, UNKNOWN_ID]
    const expected = ['', 'testel', 'testel', ...[COMPANY.A, COMPANY.B, UNKNOWN_ID].map(id => id.replaceAll('-', ''))]
    for (const side of ['A', 'B'] as const) {
      for (const { role } of runs) {
        await db.exec('begin read only')
        try {
          const claims = { role, sub: MEMBER[side], aud: 'authenticated', aal: 'aal2', session_id: SESSION[side] }
          await db.query("select set_config('request.jwt.claims', $1, true), set_config('row_security', 'on', true)", [JSON.stringify(claims)])
          await db.exec(`set local role ${role}`)
          const res = await db.query<{ key: string }>(`select public.gridex_grid_owner_name_key(x) as key
            from unnest($1::text[]) with ordinality as n(x, ord) order by ord`, [names])
          expect(res.rows.map(r => r.key)).toEqual(expected)
        } finally { await db.exec('rollback') }
      }
    }
  })

  it('låter bara service_role hämta ur kön för inkommande post', async () => {
    const claim = 'public.claim_inbound_processing_jobs(text,integer,text,interval)'
    const { rows } = await db.query(`select r.rolname as role, has_function_privilege(r.oid,'${claim}','execute') as allowed
      from pg_roles r where r.rolname in ('anon','authenticated','service_role') order by 1`)
    expect(rows).toEqual([{ role: 'anon', allowed: false }, { role: 'authenticated', allowed: false }, { role: 'service_role', allowed: true }])
    const everyone = await db.query(`select 1 from pg_proc p, aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='${claim}'::regprocedure and a.grantee=0`)
    expect(everyone.rows, 'PUBLIC ska inte ha körrätt').toEqual([])
  })

  it('nekar båda bolagens handläggare tillgång till startkön och knyter varje tjänstejobb till rätt bolag', async () => {
    const claim = 'public.canonical_claim_company_provisioning_jobs'
    const { rows } = await db.query(`select r.rolname as role,
      has_function_privilege(r.oid,'${claim}(text,integer,integer)','execute') as allowed
      from pg_roles r where r.rolname in ('anon','authenticated','service_role') order by 1`)
    expect(rows).toEqual([{ role: 'anon', allowed: false }, { role: 'authenticated', allowed: false }, { role: 'service_role', allowed: true }])
    const sql = `select id, company_id, lease_token from ${claim}('provisioning-isolation', 20, 300)`
    for (const side of ['A', 'B'] as const) {
      await db.exec('begin')
      try {
        const claims = { sub: MEMBER[side], role: 'authenticated', aud: 'authenticated', aal: 'aal2', session_id: SESSION[side] }
        await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)])
        await db.exec('set local role authenticated')
        await expect(db.query(sql)).rejects.toMatchObject({ code: '42501' })
      } finally { await db.exec('rollback') }
    }
    await db.exec('begin')
    try {
      await db.exec('set local role service_role')
      const jobs = (await db.query<{ id: string; company_id: string; lease_token: string }>(sql)).rows
      await db.exec('reset role')
      expect(jobs.map(job => job.company_id).sort()).toEqual([COMPANY.A, COMPANY.B].sort())
      expect(new Set(jobs.map(job => job.lease_token)).size).toBe(jobs.length)
      for (const job of jobs) {
        expect(job.lease_token).toBeTruthy()
        const stored = await db.query(`select id, company_id, lease_token from public.company_provisioning_jobs
          where id=$1 and status='processing' and locked_by='provisioning-isolation'`, [job.id])
        expect(stored.rows).toEqual([job])
      }
      await db.exec('set local role service_role')
      expect((await db.query(sql)).rows).toEqual([])
    } finally { await db.exec('rollback') }
  }, 120_000)

  it('märker även automatiskt skapade uppdrags-id med rätt bolag', () => {
    for (const side of ['A', 'B'] as const) {
      expect(graph.value('customer_operation_jobs', side, 'operation_id')).toBe(fixedId(side, 'public.customer_operation_jobs.operation_id'))
    }
  })

  it('öppnar bara eget manuellt mejl, loggar läsningen och nekar även eget mejl när uppdraget avslutats', async () => {
    const name = 'gridex_read_manual_mail_v1'
    const calls = await run(name)
    expect(calls.map(call => call.role)).toEqual(['authenticated'])
    const { own, probes, company } = calls[0].result
    const id = graph.value('manual_inbound_messages', 'A', 'id')
    nothingFromB(own)
    expect(own.error).toBeNull()
    expect(JSON.parse(own.result)).toMatchObject({ id, company_id: COMPANY.A, body_text: 'Provbrev ' + id, attachments: [] })
    expect(own.writes).toHaveLength(2)
    const journal = own.writes.map(row => {
      expect(row).toMatch(/^\+public\.audit_logs /)
      return JSON.parse(row.slice('+public.audit_logs '.length))
    })
    expect(journal).toEqual(expect.arrayContaining([
      expect.objectContaining({ company_id: COMPANY.A, actor_user_id: MEMBER.A, action: 'manual_mail_read_authorized', entity_type: 'manual_inbound_message', entity_id: id }),
      expect.objectContaining({
        company_id: COMPANY.A, actor_user_id: MEMBER.A, action: 'protected_identity.document_viewed',
        entity_type: 'customer_protected_identity', entity_id: graph.value('customer_protected_identities', 'A', 'id'),
        metadata: expect.objectContaining({ rule: 'R19', resource_type: 'customer_protected_identity' }),
      }),
    ]))
    expect(probes.map(item => item.label)).toEqual(['manual_inbound_messages.id'])
    const denied = (out: Outcome) => {
      nothingFromB(out)
      expect(out).toMatchObject({ error: null, result: 'null', writes: [] })
    }
    denied(probes[0].foreign)
    denied(probes[0].unknown)
    expect(company).not.toBeNull()
    denied(company!)
    const signature = surface.find(item => item.name === name)!
    const entry = [CASES[name]].flat()[0]
    const split = await probe.probe(signature, {
      ...entry,
      prepare: graph => `${entry.prepare!(graph)};
        update public.manual_inbound_attachment_decisions set superseded_at=null,superseded_by=null
        where manual_inbound_message_id='${id}'`,
    }, argumentsFor(signature, entry), 'authenticated')
    denied(split.own)
    const revoked = await probe.probe(signature, {
      ...entry,
      prepare: graph => `${entry.prepare!(graph)};
        update public.company_memberships set status='revoked',is_active=false
        where company_id='${COMPANY.A}' and user_id='${MEMBER.A}'`,
    }, argumentsFor(signature, entry), 'authenticated')
    denied(revoked.own)
  }, 120_000)

  it('köar ett giltigt omtag endast med bolagets egen mejllogg', async () => {
    const calls = await run('gridex_queue_company_email_v1')
    expect(calls.map(call => call.role)).toEqual(['service_role'])
    const { own, probes } = calls[0].result
    expect(own.error).toBeNull()
    expect(JSON.parse(own.result)).toMatchObject({ company_id: COMPANY.A, status: 'queued', idempotency_key: 'prov-utskick' })
    expect(own.writes.filter(row => row.startsWith('+public.tenant_email_outbox '))).toHaveLength(1)
    expect(probes).toHaveLength(1)
    for (const result of [probes[0].foreign, probes[0].unknown]) {
      expect(result.error).toContain('company_email_scope')
      expect(result.writes).toEqual([])
    }
  }, 120_000)

  it('listar och dokumenterar M08 enbart med rätt bolag och behörighet', async () => {
    const mail = graph.value('inbound_email_messages', 'A', 'id')
    const review = graph.value('ediel_rule_reviews', 'A', 'id')
    const lists = await run('gridex_m08_report_options_v1')
    expect(lists.map(x => x.role)).toEqual(['authenticated', 'authenticated'])
    const [member, admin] = lists.map(x => x.result)
    expect(member.own).toMatchObject({ error: null, result: '[]', writes: [] })
    expect(admin.own.error).toBeNull()
    expect(JSON.parse(admin.own.result)).toEqual([{ id: mail, received_at: '<tid>' }])
    expect(admin.own.writes).toEqual([])
    for (const { probes } of [member, admin]) {
      expect(probes.map(p => p.label)).toEqual(['companies.id'])
      for (const out of [probes[0].foreign, probes[0].unknown]) {
        expect(out).toMatchObject({ error: null, result: '[]', writes: [] })
      }
    }

    const saves = await run('gridex_ediel_rule_review_act_v1')
    expect(saves.map(x => x.role)).toEqual(['service_role', 'service_role'])
    const [denied, allowed] = saves.map(x => x.result)
    expect(denied.own.error).toContain('ediel_rule_review_report_unavailable')
    expect(denied.own.writes).toEqual([])
    expect(allowed.own.error).toBeNull()
    expect(JSON.parse(allowed.own.result)).toEqual({ result: 'documented', id: review, status: 'action_required' })
    for (const table of ['ediel_rule_reviews', 'ediel_rule_review_events']) {
      const rows = allowed.own.writes.filter(row => row.startsWith('+public.' + table + ' '))
      expect(rows).toHaveLength(1)
      expect(rows[0]).toContain(String(mail))
    }
    expect(allowed.probes.map(p => p.label)).toEqual(['inbound_email_messages.id', 'ediel_rule_reviews.id', 'alla'])
    for (const { label, foreign, unknown } of allowed.probes) {
      for (const out of [foreign, unknown]) {
        expect(out.error).toContain(label === 'inbound_email_messages.id'
          ? 'ediel_rule_review_report_unavailable' : 'ediel_rule_review_not_found')
        expect(out.writes).toEqual([])
      }
    }
  }, 120_000)

  // Namnen är kända före databasen. Ett namn som rollerna inte får köra har inga körningar att pröva.
  it.each(NAMES)('%s', async name => {
    const signatures = surface.filter(item => item.name === name)
    const capway = name === 'gridex_resume_capway_review_v1' || name === 'gridex_save_capway_codes_v1'
    const purchase = name === 'gridex_reserve_manual_capway_purchase_v1'
    const batch = name === 'gridex_portal_retention_preview_batch_v1'
    const meterExchange = name === 'ediel_record_initial_meter_exchange_v1'
    if (capway || purchase || batch || meterExchange) {
      expect(signatures).toHaveLength(1)
      expect(signatures[0]).toMatchObject({ authenticated: false, service: true })
    }
    if (signatures.length === 0) return
    const runs = await run(name)
    if (meterExchange) {
      const { own, probes, company } = runs[0].result
      expect(probes.map(p => p.label).sort()).toEqual(['alla', 'ediel_inbound_cases.id', 'ediel_messages.id'])
      expect(company!.error).toMatch(/^42501 ediel_tenant_actor_forbidden/)
      // A correctly scoped but unverified original may not create any receipt.
      expect(own).toMatchObject({ error: null, result: 'false', writes: [] })
      expect(company!.writes).toEqual([])
      for (const out of probes.flatMap(p => [p.foreign, p.unknown])) {
        expect(out.error).toMatch(/^42501 ediel_meter_exchange_source_not_in_company/)
        expect(out.writes).toEqual([])
      }
    }
    if (capway) {
      const { own, probes, company } = runs[0].result
      const codes = name === 'gridex_save_capway_codes_v1'
      expect(probes.map(p => p.label)).toEqual(codes
        ? ['billing_provider_connections.id']
        : ['invoice_export_items.id', 'customer_invoices.id', 'customer_operation_tasks.id', 'alla'])
      expect(own.error).toBeNull()
      expect(own.result).toBe(codes ? 'true' : '"<tid>"')
      expect(own.writes.some(row => row.startsWith(codes ? '+public.billing_provider_connections ' : '+public.invoice_export_items '))).toBe(true)
      expect(company!.error).toMatch(/^42501 capway_(codes|review)_forbidden/)
      for (const out of [company!, ...probes.flatMap(p => [p.foreign, p.unknown])]) {
        expect(out.error).not.toBeNull()
        expect(out.writes).toEqual([])
      }
    }
    if (purchase) {
      const { own, probes, company } = runs[0].result
      expect(probes.map(p => p.label)).toEqual(['invoice_export_items.id', 'invoice_export_runs.id', 'alla'])
      expect(own.error).toBeNull()
      expect(own.result).toBe('true')
      expect(own.writes.some(row => row.startsWith('+public.invoice_export_items ') && row.includes('manual_purchase_reconciliation'))).toBe(true)
      expect(company!.error).toMatch(/^42501 invoice_purchase_actor_forbidden/)
      for (const out of probes.flatMap(p => [p.foreign, p.unknown])) {
        expect(out).toMatchObject({ error: null, result: 'false', writes: [] })
      }
    }
    if (batch) {
      const { own, probes } = runs[0].result
      expect(probes.map(p => p.label)).toEqual(['companies.id'])
      expect(own.error).toBeNull()
      expect(own.writes).toEqual([])
      expect(JSON.parse(own.result)).toMatchObject([{ companyId: COMPANY.A, runId: '<nytt id>', mode: 'dry_run', ok: true }])
      for (const out of [probes[0].foreign, probes[0].unknown]) {
        expect(out.error).toBeNull()
        expect(out.writes).toEqual([])
        expect(JSON.parse(out.result)).toEqual([
          { companyId: '<prövat>', runId: '<nytt id>', mode: 'dry_run', ok: false, errorCode: 'retention_preview_denied' },
        ])
      }
    }
    if (name === 'ediel_register_ai_list_trial_v1' || name === 'gridex_close_marked_test_company_v1') {
      // Only a platform administrator may act, even when the caller belongs to the target company.
      expect(runs.map(r => r.role)).toEqual(['service_role'])
      const {own,probes,company} = runs[0].result
      expect(probes.length).toBeGreaterThan(0)
      const denial = name === 'ediel_register_ai_list_trial_v1' ? 'ai_list_superadmin_required' : 'platform_admin_required'
      for (const result of [own, company!, ...probes.flatMap(p => [p.foreign,p.unknown])]) {
        expect(result.error).toContain('42501 ' + denial)
        expect(result.writes).toEqual([])
        nothingFromB(result)
      }
      return
    }
    if (name === 'gridex_prepare_manual_contract_binding') {
      expect(signatures).toHaveLength(1)
      const [signature] = signatures
      expect(signature).toMatchObject({ authenticated: false, service: true,
        names: ['p_company_id', 'p_payload', 'p_pricing_snapshot', 'p_actor_user_id'] })
      const entry = [CASES[name]].flat()[0]
      const denied = await probe.probe(signature, entry, argumentsFor(signature, entry), 'authenticated')
      for (const out of [denied.own, denied.probes[0].foreign, denied.probes[0].unknown, denied.company!]) {
        expect(out.error).toMatch(/^42501 /)
        expect(out.writes).toEqual([])
        nothingFromB(out)
      }
      // Avtals-id:t tas bort före publicering och används först i reservationen.
      // Provbolagen saknar publiceringsunderlag. Samma avslag ska nås för samtliga id.
      expect(runs.map(r => r.role)).toEqual(['service_role'])
      const { own, probes, company } = runs[0].result
      expect(probes.map(p => p.label)).toEqual(['customer_contracts.id'])
      // En handläggare i bolag A stoppas redan av rätten när bolag B anges.
      for (const out of [own, probes[0].foreign, probes[0].unknown, company!]) {
        expect(out.error).toMatch(out === company ? /^42501 contract_permission_denied:contracts\.create/ : /^23514 one_off_publication_refused /)
        expect(out.result).toBe('null')
        expect(out.writes).toEqual([])
        nothingFromB(out)
      }
      expect(outcomeKey(probes[0].foreign)).toBe(outcomeKey(probes[0].unknown))
      expect(outcomeKey(own)).toBe(outcomeKey(probes[0].unknown))
      const { rows } = await db.query<{ prosrc: string }>(`select prosrc from pg_proc
        where oid='public.gridex_prepare_manual_contract_binding(uuid,jsonb,jsonb,uuid)'::regprocedure`)
      expect(rows[0].prosrc).not.toMatch(/customer_contracts/i)
      expect(rows[0].prosrc.match(/v_intended_contract_id/g)).toHaveLength(2)
      expect(rows[0].prosrc).toContain("p_payload := coalesce(p_payload,'{}'::jsonb) - 'intended_contract_id';")
      expect(rows[0].prosrc).toMatch(/insert into gridex_one_off_offer_binding\.reservations\(offer_id,company_id,intended_contract_id\)\s+values \(v_offer_id,p_company_id,v_intended_contract_id\)/)
      return
    }
    // De interna stegen läser sitt bolag ur en enda källrad. Ett B-id betyder
    // därför en B-körning för tjänsten. En inloggad användare får aldrig ens
    // starta steget, oavsett vilket id som skickas in.
    if ([
      'gridex_legacy_internal_offer_pricing_snapshot', 'gridex_publication_price_options_json_v1',
      'gridex_seed_publication_price_option_template_v2', 'gridex_sync_internal_offer_to_canonical',
      'gridex_sync_public_offer_to_canonical',
    ].includes(name)) {
      expect(signatures).toHaveLength(1)
      const [signature] = signatures
      expect(signature).toMatchObject({ authenticated: false, service: true })
      expect(signature.names).not.toContain('p_company_id')
      const entry = [CASES[name]].flat()[0]
      const denied = await probe.probe(signature, entry, argumentsFor(signature, entry), 'authenticated')
      for (const out of [denied.own, denied.probes[0].foreign, denied.probes[0].unknown]) {
        expect(out.error).toMatch(/^42501 /)
        expect(out.writes).toEqual([])
        nothingFromB(out)
      }
      expect(runs.map(r => r.role)).toEqual(['service_role'])
      const { own, probes } = runs[0].result
      expect(probes).toHaveLength(1)
      const [{ foreign, unknown }] = probes
      nothingFromB(own)
      for (const out of [own, foreign, unknown]) expect(out.writes).toEqual([])
      if (name === 'gridex_legacy_internal_offer_pricing_snapshot') {
        expect(JSON.parse(own.result).legacy_source.offer_id).toBe(graph.id('contract_offers', 'A'))
        expect(JSON.parse(foreign.result).legacy_source.offer_id).toBe('<prövat>')
        expect(unknown.error).toContain('internal_contract_offer_not_found')
      } else if (name === 'gridex_publication_price_options_json_v1') {
        expect(JSON.parse(own.result)).toMatchObject([{ customer_name: 'Avtalsprov-A' }])
        expect(JSON.parse(foreign.result)).toMatchObject([{ customer_name: 'Avtalsprov-B' }])
        expect(unknown).toMatchObject({ error: null, result: '[]' })
      } else {
        expect(own.error).not.toBeNull()
        expect(foreign.error).toBe(own.error)
        nothingFromB(foreign)
        if (name === 'gridex_seed_publication_price_option_template_v2') {
          expect(own.error).toContain('PUBLICATION_SOURCE_OFFER_MISMATCH')
          expect(unknown.error).toContain('PUBLICATION_VERSION_NOT_FOUND')
        } else {
          expect(own.error).toContain(name === 'gridex_sync_public_offer_to_canonical'
            ? 'Exakt prisversion saknas för avtalet.' : 'legal_requirement_rule_missing:private:variable_monthly:internal')
          expect(unknown).toMatchObject({ error: null, result: 'null' })
        }
      }
      return
    }
    if (name in CROSS_COMPANY) {
      for (const { role, result: { own, company } } of runs) if (company) {
        nothingFromB(company)
        expect(isEmpty(company), 'en vanlig handläggare får inte använda funktionen').toBe(true)
      } else if (role === 'authenticated') {
        nothingFromB(own)
        expect(isEmpty(own), 'en funktion utan bolagsgräns får inte ge en inloggad användare något').toBe(true)
      }
      return
    }
    const strong = new Set<string>(), weak = new Set<string>()
    let accepted = false
    for (const { result: { own, probes, company } } of runs) {
      accepted ||= own.error === null
      nothingFromB(own)
      for (const { label, foreign, unknown } of probes) {
        nothingFromB(foreign)
        expect(outcomeKey(foreign), `${label} från bolag B ska ge samma utfall som ett id som inte finns`).toBe(outcomeKey(unknown))
        if (label !== 'alla') (outcomeKey(own) === outcomeKey(unknown) ? weak : strong).add(label)
      }
      if (company) {
        nothingFromB(company)
        expect(isEmpty(company), `bolag A med bolag B angivet: ${company.error ?? company.result.slice(0, 300)}`).toBe(true)
      }
    }
    const open = [...weak].filter(label => !strong.has(label))
    if (strong.size + weak.size === 0) {
      if (!(name in WITHOUT_ID)) expect.fail('Funktionen saknar fall med ett id från bolag B. Lägg till ett i CASES eller skriv skälet i WITHOUT_ID.')
      if (!WITHOUT_ID[name].startsWith('!')) expect(accepted, 'anropet med egna värden ska lyckas').toBe(true)
    } else if (name in WEAK_CONTROL) expect(open, 'undantaget i WEAK_CONTROL behövs inte längre').not.toEqual([])
    else expect(open, 'egna id ska ge ett annat utfall än okända id').toEqual([])
  }, 120_000)
})

// Fallen ovan byter ett id i taget. Här prövas de lägen som de inte når i de elva funktionerna från 20270120649101 och 20270120650001.
describe('bolagsprövningen i tjänstens egna funktioner', () => {
  const call = async (name: string, args: Row, prepare = '') => {
    const signature = surface.find(item => item.name === name)!
    await db.exec('begin')
    try {
      if (prepare) await db.exec(`set local session_replication_role = replica; ${prepare}; set local session_replication_role = origin`)
      return (await probe.call(signature, 'service_role', args, [])).error
    } finally { await db.exec('rollback') }
  }
  it('kräver aktiv superadmin före avtalsreparation med och utan bolag', async () => {
    const name = 'gridex_apply_public_contract_backfill_v1'
    const denied = '42501 PUBLICATION_BACKFILL_SUPER_ADMIN_REQUIRED  '
    for (const company of [COMPANY.A, COMPANY.B, null]) {
      const args = { p_company_id: company, p_offer_id: UNKNOWN_ID, p_channel: 'website', p_publication_version_id: null }
      for (const actor of [MEMBER.A, MEMBER.B, UNKNOWN_ID]) {
        expect(await call(name, { ...args, p_actor_user_id: actor })).toBe(denied)
      }
      const admin = { ...args, p_actor_user_id: PLATFORM_ADMIN }
      expect(await call(name, admin, `update public.admin_users set role='platform_admin' where user_id='${PLATFORM_ADMIN}'`)).toBe(denied)
      expect(await call(name, admin, `update public.admin_users set is_active=false where user_id='${PLATFORM_ADMIN}'`)).toBe(denied)
      expect(await call(name, { ...args, p_actor_user_id: null })).toContain('22023 PUBLICATION_BACKFILL_ACTOR_REQUIRED')
      expect(await call(name, admin)).toBeNull()
    }
  }, 120_000)

  const messageOf = (side: 'A' | 'B') => String(graph.value('ediel_messages', side, 'id'))
  /** Brevet saknar bolag, och B är den tekniska mottagaren. */
  const technicalB = () => `update public.ediel_messages set company_id=null,direction='inbound',environment='test',raw_payload='PROV' where id='${messageOf('B')}';
    delete from gridex_ediel_technical_ack.sources where source_message_id='${messageOf('B')}';
    insert into gridex_ediel_technical_ack.sources(source_message_id,company_id,environment,payload_sha256,observed_at,status,evidence)
      values ('${messageOf('B')}','${COMPANY.B}','test',encode(sha256(convert_to('PROV','UTF8')),'hex'),now(),'ready','{}')`
  const syntax = { p_company_id: COMPANY.A, p_actor_user_id: MEMBER.A, p_phase: 'prepare' }

  const recipientChecks = ['ediel_registry_recipient_comparison_v1','ediel_registry_recipient_candidates_v1']
  const issuerReview = [
    ...recipientChecks,
    'ediel_record_ca_root_decision_v1', 'ediel_list_ca_root_decisions_v1',
    'ediel_revoke_ca_root_decision_v1', 'ediel_ca_recipient_review_v1',
  ]
  const registryReview = [
    'ediel_preview_registry_changes_v1','ediel_confirm_registry_changes_v1','ediel_commit_registry_changes_v1',
    'ediel_registry_review_snapshot_v1', 'ediel_archive_registry_preview_v1',
    'ediel_read_registry_preview_v1', 'ediel_registry_review_source_v1',
    'ediel_registry_file_decision_v1', 'ediel_approve_registry_preview_v1',
  ]
  it.each([...registryReview, ...issuerReview])('%s nekar båda bolagens handläggare även via tjänsten', async name => {
    const signatures = surface.filter(item => item.name === name)
    expect(signatures).toHaveLength(1)
    const signature = signatures[0]
    const denied = issuerReview.includes(name)
      ? '42501 ca_root_super_admin_required'
      : '42501 ediel_registry_preview_super_admin_required'
    const byId = signature.names.includes('p_preview_id')
    await db.exec('begin')
    try {
      for (const actor of [MEMBER.A, MEMBER.B]) {
        const byDecision = signature.names.includes('p_decision_id')
        for (const id of byId || byDecision || recipientChecks.includes(name) ? [COMPANY.A, COMPANY.B, UNKNOWN_ID] : [null]) {
          const hashes = { p_source_sha256: '0'.repeat(64), p_snapshot_sha256: '1'.repeat(64) }
          const args: Row = { p_actor_user_id: actor }
          if (byId) args.p_preview_id = id
          if (signature.names.includes('p_records')) Object.assign(args, { p_recomputed_plan: {}, p_records: [] })
          if (signature.names.includes('p_binding')) args.p_binding = 'a'.repeat(64)
          if (recipientChecks.includes(name)) Object.assign(args, {
            p_company_id:id, p_route_id:UNKNOWN_ID, p_receiver:'70101', p_family:'PRODAT', p_snapshot:null, p_expected:null,
          })
          if (signature.names.includes('p_environment')) args.p_environment = 'test'
          if (name === 'ediel_ca_recipient_review_v1') args.p_receiver = '70101'
          if (name === 'ediel_record_ca_root_decision_v1') Object.assign(args, {
            p_version: 'v3', p_verified_sha256: '1'.repeat(64), p_source_reference: 'Prov',
            p_verified_at: '2026-12-27T00:00:00Z', p_independent: true, p_candidates: [],
          })
          if (byDecision) Object.assign(args, {
            p_decision_id: id, p_version: 'v3', p_root_sha256: '1'.repeat(64), p_reason: 'Prov',
          })
          if (name === 'ediel_archive_registry_preview_v1') Object.assign(args, hashes, { p_source_base64: 'QQ==', p_review_plan: {} })
          if (name === 'ediel_approve_registry_preview_v1') Object.assign(args, hashes, { p_plan_sha256: '2'.repeat(64), p_recomputed_plan: {} })
          for (const role of ['authenticated', 'service_role'] as const) {
            const result = await probe.call(signature, role, args, [])
            nothingFromB(result)
            expect(result.error).toMatch(role === 'service_role' ? new RegExp('^' + denied + ' *$') : /^42501 /)
            expect(result.writes).toEqual([])
            expect(result.result).toBe('null')
          }
        }
      }
    } finally { await db.exec('rollback') }
  }, 120_000)

  it('reserverar aktörsregistret och vägkontrollen för tjänsten', async () => {
    const names = [
      'gridex_ediel_platform_recipient_trust_propose_v1', 'gridex_ediel_platform_recipient_trust_overview_v1',
      'gridex_ediel_platform_recipient_trust_review_v1', 'gridex_ediel_platform_recipient_trust_decide_v1',
      ...registryReview, ...issuerReview,
      'ediel_apply_actor_registry_v1', 'ediel_verify_registry_el_actor_v1', 'ediel_verify_registry_grid_owner_v1',
      'gridex_confirm_safe_blank_route_subaddresses', 'gridex_recalculate_actor_readiness',
      'gridex_actor_readiness_backfill', 'gridex_apply_actor_auto_send_readiness',
      'gridex_backfill_grid_owner_verification', 'gridex_complete_grid_owner_readiness',
      'ediel_verified_grid_owner_routes_v1', 'ediel_open_verified_grid_owner_route_v1',
      'ediel_verify_imported_grid_owners_v1', 'ediel_verified_grid_owner_switch_v1', 'ediel_verified_intake_grid_owners_v1',
    ].sort()
    const { rows } = await db.query(`select p.proname as name, has_function_privilege('anon',p.oid,'execute') as anon,
      has_function_privilege('authenticated',p.oid,'execute') as member,
      has_function_privilege('service_role',p.oid,'execute') as service
      from pg_proc p where p.pronamespace='public'::regnamespace and p.proname=any($1::text[]) order by 1`, [names])
    expect(rows).toEqual(names.map(name => ({ name, anon: false, member: false, service: true })))
  })

  it('nekar handläggare i båda bolagen att läsa eller ändra plattformens förtroendeutgåvor', async () => {
    const prefix = 'gridex_ediel_platform_recipient_trust_'
    const denied = '42501 ediel_certificate_trust_config_actor_not_authorized'
    for (const actor of [MEMBER.A, MEMBER.B]) {
      const by = { p_actor_user_id: actor }
      expect(await call(prefix + 'overview_v1', by)).toContain(denied)
      expect(await call(prefix + 'propose_v1', { ...by, p_scope: {}, p_original_register: new TextEncoder().encode('prov'), p_materials: {} })).toContain(denied)
      for (const proposal of [COMPANY.A, COMPANY.B, '80000000-0000-4000-8000-000000000033']) {
        const target = { ...by, p_proposal_id: proposal }
        expect(await call(prefix + 'review_v1', target)).toContain(denied)
        for (const decision of ['approve', 'reject']) {
          expect(await call(prefix + 'decide_v1', { ...target, p_decision: decision, p_review_sha256: '0'.repeat(64) })).toContain(denied)
        }
      }
    }
  }, 120_000)

  it('nekar båda bolagens handläggare att importera eller verifiera en global aktör via tjänsten', async () => {
    for (const actor of [MEMBER.A, MEMBER.B]) {
      const args = { p_actor_user_id: actor, p_actor_id: '80000000-0000-4000-8000-000000000002' }
      const refusal = '42501 ediel_registry_platform_actor_required'
      expect(await call('ediel_apply_actor_registry_v1', { p_actor_user_id: actor, p_source_base64: 'QQ==',
        p_source_sha256: '0'.repeat(64), p_source_kind: 'companies_xml', p_source_filename: 'test.xml', p_records: [] })).toContain(refusal)
      expect(await call('ediel_verify_registry_el_actor_v1', { ...args, p_route_id: null })).toContain(refusal)
      expect(await call('ediel_verify_registry_grid_owner_v1', args)).toContain(refusal)
      for (const apply of [false, true]) {
        expect(await call('ediel_verify_imported_grid_owners_v1', {
          p_actor_user_id: actor, p_ui_run_id: '80000000-0000-4000-8000-000000000003',
          p_apply: apply, p_preview_digest: apply ? '1'.repeat(64) : null,
        })).toMatch(/^42501 /)
      }
    }
  })

  it.each(['ediel_verified_grid_owner_switch_v1', 'ediel_verified_intake_grid_owners_v1'])(
    '%s ger ingen nätägare i något bolag när underlaget saknas', async name => {
      const signature = surface.find(item => item.name === name)!
      const empty = name === 'ediel_verified_grid_owner_switch_v1' ? 'null' : '[]'
      await db.exec('begin')
      try {
        for (const company of [COMPANY.A, COMPANY.B]) {
          for (const owner of [graph.value('grid_owners', 'A', 'id'), graph.value('grid_owners', 'B', 'id'), UNKNOWN_ID, null]) {
            const args = { p_company_id: company, p_grid_owner_id: owner }
            const result = await probe.call(signature, 'service_role', args, [])
            expect(result).toEqual({ error: null, result: empty, writes: [], touchedB: [], leaked: false })
            const denied = await probe.call(signature, 'authenticated', args, [])
            expect(denied.error).toMatch(/^42501 /)
            expect(denied.writes).toEqual([])
          }
        }
      } finally { await db.exec('rollback') }
    }, 120_000,
  )

  it.each([
    ['ediel_capture_technical_syntax_ack_basis_v2', 'p_message_id', {}],
    ['ediel_require_technical_syntax_ack_basis_v2', 'p_message_id', {}],
    ['ediel_record_technical_syntax_facet_v2', 'p_source_message_id', { p_source_payload_hash: 'a'.repeat(64), p_facts_text: '{}' }],
  ])('%s skiljer inte ut ett brev utan bolag som ett annat bolag tar emot', async (name, key, more) => {
    const foreign = await call(name, { ...syntax, ...more, [key]: messageOf('B') }, technicalB())
    expect(foreign).toBe(await call(name, { ...syntax, ...more, [key]: UNKNOWN_ID }, technicalB()))
    expect(foreign).toContain('ediel_technical_ack_current_actor_required')
    // Bolagets eget brev utan sparat underlag ger som förut felet som koden känner igen.
    expect(await call(name, { ...syntax, ...more, [key]: messageOf('A') }, `delete from gridex_ediel_technical_ack.sources; update public.ediel_messages set company_id=null,direction='inbound',environment='test' where id='${messageOf('A')}'`))
      .toMatch(/ediel_historical_technical_ack_basis_unavailable|ediel_technical_ack_basis_required/)
  }, 120_000)

  it('läser kvittensstatus utan angivet bolag bara för den som har läsrätt', async () => {
    const read = (source: string, company: string | null, actor: string, prepare = '') => call('ediel_read_business_ack_status_v1', { p_source_message_id: source, p_actor_user_id: actor, p_company_id: company }, prepare)
    const missing = await read(UNKNOWN_ID, null, MEMBER.A)
    expect(missing).toContain('ediel_business_ack_status_source_required')
    expect(await read(messageOf('B'), null, MEMBER.A)).toBe(missing)
    expect(await read(messageOf('B'), COMPANY.A, MEMBER.A, technicalB())).toBe(missing)
    // I det angivna bolaget syns det fortfarande att läsrätten saknas.
    expect(await read(messageOf('B'), COMPANY.B, MEMBER.A, `update public.ediel_messages set direction='outbound'`)).toContain('ediel_business_ack_status_reader_required')
  }, 120_000)

  it('behåller felet för bolagets eget brev som inte går att dela', async () => {
    const mail = (side: 'A' | 'B') => String(graph.value('inbound_email_messages', side, 'id'))
    const split = (id: string) => call('gridex_ediel_split_interchange_child_v1', { p_parent_id: id, p_company_id: COMPANY.A, p_raw_payload: 'UNH+1', p_unh_message: 'UNH+1' })
    expect(await split(mail('A'))).toContain('ediel_split_parent_not_splittable')
    expect(await split(mail('B'))).toContain('ediel_split_parent_missing')
  }, 120_000)

  it('kräver plattformens administratör för ombudets avtal och status', async () => {
    const relation = String(graph.value('tenant_counterparty_relations', 'A', 'id'))
    const status = { p_company_id: COMPANY.A, p_relation_id: relation, p_enabled: false, p_reason: 'Prov' }
    const agreement = { p_company_id: COMPANY.A, p_relation_id: relation, p_edi_agreement_reference: 'PROV', p_edi_agreement_signed_on: '2026-12-01', p_mandate_roles: [], p_mandate_scope: null, p_svk_approved_on: null, p_svk_approval_reference: null }
    for (const actor of [MEMBER.A, null]) {
      expect(await call('gridex_admin_set_ediel_transport_agent_status_v1', { ...status, p_actor_user_id: actor })).toBe('42501 agent_evidence_forbidden  ')
      expect(await call('gridex_admin_set_ediel_transport_agent_agreement_v1', { ...agreement, p_actor_user_id: actor })).toBe('42501 agent_evidence_forbidden  ')
    }
    expect(await call('gridex_admin_set_ediel_transport_agent_status_v1', { ...status, p_actor_user_id: MEMBER.A, p_enabled: true })).toContain('agent_activation_forbidden')
    expect(await call('gridex_admin_set_ediel_transport_agent_status_v1', { ...status, p_actor_user_id: PLATFORM_ADMIN, p_enabled: false }, `update public.tenant_counterparty_relations set is_enabled=false`)).toBeNull()
  }, 120_000)

  it('nekar en person utanför bolaget i alla funktioner för uppskattad förbrukning', async () => {
    const names = ['gridex_save_estimate_settings_v1', 'gridex_save_annual_consumption_v1', 'gridex_read_estimate_basis_v1', 'gridex_request_annual_consumption_v1',
      'gridex_save_consumption_estimate_v1', 'gridex_save_estimate_correction_v1', 'gridex_open_final_estimate_corrections_v1', 'gridex_store_billing_underlay']
    const { rows } = await db.query<{ name: string }>(`select proname as name from pg_proc where pronamespace='public'::regnamespace and proname=any($1::text[]) and 'p_actor_user_id'=any(proargnames) order by 1`, [names])
    expect(rows.map(row => row.name)).toEqual([...names].sort())
    for (const name of names) {
      const signature = surface.find(item => item.name === name)!
      const entry = [CASES[name] ?? {}].flat()[0]
      const args = { ...argumentsFor(signature, entry)((table, column = 'id') => graph.value(table, 'A', column), graph), p_actor_user_id: MEMBER.B }
      expect(await call(name, args, entry.prepare?.(graph)), name).toMatch(/^42501 (billing_underlay_actor|estimate_settings|annual_consumption)_forbidden/)
    }
  }, 120_000)

  it('visar inte om ett mätvärde finns i ett annat bolag när en uppskattning rättas', async () => {
    const correct = (value: unknown) => call('gridex_save_estimate_correction_v1', { p_company_id: COMPANY.A, p_original_underlay_id: graph.value('billing_underlays', 'A', 'id'),
      p_value_ids: [value], p_value_key: 'a'.repeat(64), p_actual_kwh: 1, p_amounts: [], p_basis: {}, p_actor_user_id: MEMBER.A }, estimatedInvoice)
    const foreign = await correct(graph.value('normalized_metering_values', 'B', 'id'))
    expect(foreign).toContain('estimate_correction_values_incomplete')
    expect(foreign).toBe(await correct(UNKNOWN_ID))
  }, 120_000)

  it('låter medlemmar och plattformens konto starta månadskörningen och spara prövningar, men inte andra', async () => {
    const inactive = `update public.company_memberships set is_active=false where user_id='${MEMBER.A}'`
    const month = (actor: string, prepare = '') => call('gridex_begin_monthly_billing_run_v1', { p_company_id: COMPANY.A, p_period_month: '2026-11', p_actor_user_id: actor, p_lock_token: '70000000-0000-4000-8000-000000000001' }, prepare)
    const review = (actor: string | null, prepare = '') => call('gridex_ediel_rule_review_record_v1', { p_company_id: COMPANY.A, p_actor_user_id: actor, p_review: { environment: 'test', ruleId: 'KQ7', subjectType: 'prov_rad', subjectKey: 'PROV', status: 'watch', inputRefs: {}, outcome: {}, ruleEdition: 'PROV-1' } }, prepare)
    for (const actor of [MEMBER.A, PLATFORM_ADMIN]) { expect(await month(actor)).toBeNull(); expect(await review(actor)).toBeNull() }
    expect(await review(null), 'larm och tidsstyrda körningar saknar handläggare').toBeNull()
    for (const [actor, prepare] of [[MEMBER.B, ''], [MEMBER.A, inactive]]) {
      expect(await month(actor, prepare)).toContain('monthly_billing_actor_forbidden')
      expect(await review(actor, prepare)).toContain('ediel_rule_review_forbidden')
    }
  }, 120_000)
})
