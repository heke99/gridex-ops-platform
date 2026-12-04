// Gallring av härledda kunddata (customer_monthly_metrics, normalized_metering_values,
// customer_case_attachments): kör de riktiga migrationerna 20261205100000 och
// 20261205100100 i PGlite över faktisk DDL från supabase/schema.sql och den
// faktiska audit19-hjälparen på main (92049c39, rekonstruerad från fixture +
// 20261201160200 + 20261202061100).
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const capture = readFileSync('__tests__/fixtures/audit19-move-out-pre-api60.sql', 'utf8')
const purgeMigration = readFileSync('supabase/migrations/20261205100000_customer_derived_data_purge.sql', 'utf8')
const forward = readFileSync('supabase/migrations/20261205100100_audit19_qualify_customer_data_purge_consumers.sql', 'utf8')
const helper = 'gridex_ediel_retention.audit19_source_contract_v1(text)'
const purge = 'public.gridex_purge_customer_derived_data_v1(uuid,uuid,text[],boolean)'
const setter = 'public.gridex_set_customer_data_purge_policy_v1(uuid,uuid,text,integer,text)'
const helperMainHash = '92049c39e4edad346b9937b271fce9d7f64fbd582202286fedaefd6aff2475ca'
const helperAfterHash = '25fdc80567f174b56f79e770df908601f99b1d89d98cca68293566fc2e6a1f06'
const writer = 'public.ediel_review_decision_evidence_retention_v1'
const action = 'ediel.retention.decision_original_reviewed'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const cust = (n: number) => `c0000000-0000-4000-8000-00000000000${n}`
const caseId = (n: number) => `ca000000-0000-4000-8000-00000000000${n}`
const rec = (n: number) => `d0000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`

let db: PGlite
const hash = (v: string) => createHash('sha256').update(v).digest('hex')
function definition(sql: string, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const start = new RegExp(`^CREATE(?: OR REPLACE)? FUNCTION ${escaped}\\(`, 'im').exec(sql)
  if (!start) throw new Error('Missing actual function: ' + name)
  const rest = sql.slice(start.index)
  const delimiter = /\bAS\s+(\$[^$]*\$)/i.exec(rest)
  if (!delimiter) throw new Error('Missing function delimiter')
  const end = rest.indexOf(delimiter[1] + ';', delimiter.index + delimiter[0].length)
  return rest.slice(0, end + delimiter[1].length + 1)
}
const checked = new Set(['public.customer_monthly_metrics', 'public.normalized_metering_values', 'public.customer_case_attachments',
  'public.customer_cases', 'public.audit_logs', 'public.customer_processing_restrictions'])
function table(name: string) {
  const start = schema.indexOf('CREATE TABLE ' + name + ' (')
  if (start < 0) throw new Error('Missing actual table: ' + name)
  const ddl = schema.slice(start, schema.indexOf('\n);', start) + 3)
  // Fixture-only: drop generated columns and constraints that call unrelated helpers.
  const lines = ddl.split('\n').filter(l => !(checked.has(name) ? false : /^\s+CONSTRAINT /.test(l)) && !/GENERATED ALWAYS|\b(public|private|gridex_[a-z_]+)\.[a-z_0-9]+\(/.test(l))
  return lines.join('\n').replace(/,(\s*\n\);)$/, '$1')
}
function block(tag: string) {
  const start = forward.indexOf(`DO $${tag}$`)
  const end = forward.indexOf(`$${tag}$;`, start + tag.length + 5)
  if (start < 0 || end < 0) throw new Error('Missing forward block ' + tag)
  return forward.slice(start, end + tag.length + 3)
}
function mainHelper() {
  return definition(capture, 'gridex_ediel_retention.audit19_source_contract_v1')
    .replace('"public.gridex_submit_customer_move_out_v1":"73d3c38f0cc53a4e8b11ccdae2d676666dcff528f83c5129cbdb5c07058078e8"',
      '"public.gridex_submit_customer_move_out_v1":"15cdf0d450a75302953e13f09f792b7bae989d9fa2ca34a51593a48c5c2d8568"')
    .replace('"public.gridex_publish_contract_channel":"e06f4b770cda17e95553f2297c0db310419022a3e817df01931b6359bfd36c47"',
      '"public.gridex_publish_contract_channel":"07d53d270bceab612c0acf5b3b722e85302b660703a843143b8ce6687c7ea049"')
}
async function source(signature: string) {
  return (await db.query<{ prosrc: string }>('select prosrc from pg_proc where oid=$1::regprocedure', [signature])).rows[0].prosrc
}
async function qualify() {
  return (await db.query<{ r: { writerFunction: string } }>('select gridex_ediel_retention.audit19_source_contract_v1($1) r', [action])).rows[0].r
}
async function applyForward() {
  await db.exec(block('audit19_purge_preflight'))
  const snap = /CREATE TEMPORARY TABLE gridex_audit19_purge_function_scope\b[\s\S]*?;/.exec(forward)
  await db.exec(snap![0])
  await db.exec(block('audit19_purge_slot'))
  await db.exec(block('audit19_purge_profiles_preserved'))
}
async function count(sql: string) {
  return Number((await db.query<{ n: number }>(`select count(*)::int n from ${sql}`)).rows[0].n)
}
async function fingerprint() {
  const tables = ['public.customer_monthly_metrics', 'public.normalized_metering_values', 'public.customer_case_attachments',
    'public.audit_logs', 'public.customer_data_purge_storage_queue']
  const out: Record<string, string> = {}
  for (const t of tables) {
    out[t] = (await db.query<{ h: string }>(`select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from ${t} x`)).rows[0].h
  }
  return out
}
type Dry = { mode: string; summary: unknown[]; records: { category: string; record_id: string; decision: string; reason_codes: string[] }[] }
async function run(company: string, dryRun: boolean, categories = ['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments']) {
  await db.exec('set local role service_role')
  try {
    return (await db.query<{ r: Dry & { summary: { category: string; purged: number }[] } }>(
      `select public.gridex_purge_customer_derived_data_v1($1,$2,$3::text[],$4) r`, [company, actor, categories, dryRun])).rows[0].r
  } finally { await db.exec('reset role') }
}
async function setPolicy(company: string, category: string, months: number) {
  await db.exec('set local role service_role')
  try {
    await db.query(`select public.gridex_set_customer_data_purge_policy_v1($1,$2,$3,$4,$5)`, [company, actor, category, months, 'TEST-DECISION-1'])
  } finally { await db.exec('reset role') }
}
const reasons = (r: Dry, id: string) => r.records.find(x => x.record_id === id)?.reason_codes

describe('customer derived data purge (masterplan: gallring härledda kunddata)', () => {
  beforeAll(async () => {
    expect(createHash('sha256').update(/\bAS\s+\$[^$]*\$([\s\S]*)\$[^$]*\$;\s*$/.exec(mainHelper())![1]).digest('hex')).toBe(helperMainHash)
    db = new PGlite()
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create role gridex_ediel_retention_owner nologin noinherit bypassrls;
      create schema gridex_ediel_retention authorization gridex_ediel_retention_owner;
      create schema gridex_billing_source; create schema gridex_e66_intake; create schema gridex_e66_metering_stage;
      grant usage on schema public to service_role;`)
    for (const name of ['public.companies', 'public.company_memberships', 'public.customers', 'public.customer_processing_restrictions',
      'public.customer_invoices', 'public.customer_supply_periods', 'public.customer_monthly_metrics', 'public.normalized_metering_values',
      'public.customer_cases', 'public.customer_case_attachments', 'public.billing_underlay_items', 'public.billing_adjustment_cases',
      'gridex_billing_source.correction_journal', 'gridex_e66_intake.mixed_billing_correction_holds', 'gridex_e66_metering_stage.effects',
      'public.audit_logs', 'gridex_ediel_retention.audit19_approvals_v1', 'gridex_ediel_retention.decision_evidence_policies']) {
      await db.exec(table(name))
      // Fixture-only: unrelated NOT NULL columns of supporting tables are relaxed.
      if (!checked.has(name)) await db.exec(`do $$declare c text;begin for c in select attname from pg_attribute
        where attrelid='${name}'::regclass and attnum>0 and not attisdropped and attnotnull and attname<>'id' loop
        execute format('alter table ${name} alter column %I drop not null',c);end loop;end$$`)
    }
    for (const name of ['public.gridex_customer_retention_until_v1', 'public.gridex_normalize_audit_context_v1',
      'public.gridex_guard_history_truncate_v1', 'gridex_ediel_retention.audit19_guard_v1', writer]) await db.exec(definition(schema, name))
    await db.exec(mainHelper())
    await db.exec(`alter function ${helper} owner to gridex_ediel_retention_owner;
      revoke all on function ${helper} from public,anon,authenticated,service_role;`)
    for (const name of ['audit19_owner_delete_guard_v1', 'audit_logs_normalize_context_v1', 'audit19_a9_guard_v1']) {
      const trigger = new RegExp(`^CREATE TRIGGER ${name} .*;$`, 'm').exec(schema)
      if (!trigger) throw new Error('Missing actual trigger: ' + name)
      await db.exec(trigger[0])
    }
    const truncate = /^CREATE TRIGGER gridex_history_truncate_guard .* ON public\.audit_logs .*;$/m.exec(schema)
    if (!truncate) throw new Error('Missing actual audit truncate trigger')
    await db.exec(truncate[0])
    await db.exec(purgeMigration)
    await db.exec(`insert into public.companies (id, name) values ('${A}','A'),('${B}','B');
      insert into public.company_memberships (company_id, user_id, status, is_active) values ('${A}','${actor}','active',true),('${B}','${actor}','active',true);`)
    const customers: [number, string, boolean, string][] = [
      [1, A, false, '2010-01-01'], [2, A, true, '2010-01-01'], [3, A, false, '2010-01-01'], [4, A, false, '2010-01-01'], [5, B, false, '2010-01-01'],
    ]
    for (const [n, company, hold, created] of customers) {
      await db.exec(`insert into public.customers (id, company_id, legal_hold, created_at) values ('${cust(n)}','${company}',${hold},'${created}')`)
    }
    // Kund 3: aktiv behandlingsbegränsning. Kund 4: faktura (räkenskapsinformation) som fortfarande lagras.
    await db.exec(`insert into public.customer_processing_restrictions (company_id, customer_id, reference, status, gridex_role, request_channel,
        reason_code, reason, categories, operations, effective_from, reassessment_responsible, reassessment_due, applied_by)
      values ('${A}','${cust(3)}','GDPR18-20261201-ABCDEF01','active','controller','customer','legal_claims_of_subject',
        'Kunden har aviserat rättsligt anspråk','{support_attachments}','{communications}',now(),'${actor}',current_date+30,'${actor}');
      insert into public.customer_invoices (company_id, customer_id, status, period_start, period_end, issued_at)
      values ('${A}','${cust(4)}','issued','2015-01-01','2015-01-31', now() - interval '1 year');`)
    const metric = (id: number, c: number, company: string, month: string) =>
      `insert into public.customer_monthly_metrics (id, company_id, customer_id, month) values ('${rec(id)}','${company}','${cust(c)}','${month}');`
    await db.exec(metric(1, 1, A, '2014-01-01') + metric(2, 2, A, '2014-01-01') + metric(3, 3, A, '2014-01-01')
      + metric(4, 4, A, '2015-01-01') + metric(5, 1, A, '2026-11-01') + metric(6, 5, B, '2014-01-01'))
    const nmv = (id: number, c: number, company: string, status: string) =>
      `insert into public.normalized_metering_values (id, company_id, customer_id, metering_point_id, period_start, period_end, quantity_kwh, source_type, billing_status)
       values ('${rec(id)}','${company}','${cust(c)}',gen_random_uuid(),'2014-01-01','2014-01-02',1,'test','${status}');`
    await db.exec(nmv(11, 1, A, 'credited') + nmv(12, 1, A, 'pending_match') + nmv(13, 1, A, 'credited') + nmv(14, 1, A, 'credited')
      + nmv(15, 1, A, 'credited') + nmv(16, 4, A, 'invoiced') + nmv(17, 5, B, 'credited'))
    // Kund 1 har ingen faktura → bokföringsfristen räknas från 2010 och har löpt ut.
    await db.exec(`insert into public.billing_adjustment_cases (company_id, environment, source_normalized_metering_value_id, reason, status)
        values ('${A}','production','${rec(13)}','rättelse','detected');
      insert into gridex_e66_metering_stage.effects (normalized_id) values ('${rec(14)}');`).catch(async () => {
      // Kolumnuppsättningen kommer från faktisk DDL; fyll endast nödvändiga NOT NULL-kolumner.
      throw new Error('fixture insert failed')
    })
    await db.exec(`insert into public.billing_underlay_items (company_id, billing_underlay_id, source_normalized_metering_value_id)
      values ('${A}',gen_random_uuid(),'${rec(15)}')`)
    const kase = (n: number, c: number, company: string, type: string, contract: boolean) =>
      `insert into public.customer_cases (id, company_id, customer_id, title, case_type, status, closed_at, customer_contract_id)
       values ('${caseId(n)}','${company}','${cust(c)}','T','${type}','closed','2014-01-01',${contract ? 'gen_random_uuid()' : 'null'});`
    await db.exec(kase(1, 1, A, 'other', false) + kase(2, 1, A, 'other', true) + kase(3, 1, A, 'withdrawal', false)
      + kase(4, 1, A, 'dual_invoice_concern', false) + kase(5, 5, B, 'other', false))
    await db.exec(`update public.customer_cases set status='open', closed_at=null where false`)
    const att = (id: number, c: number, company: string, k: number) =>
      `insert into public.customer_case_attachments (id, company_id, customer_id, customer_case_id, public_reference, file_name, byte_size, sha256,
        storage_path, visibility, uploaded_by_kind, created_at)
       values ('${rec(id)}','${company}','${cust(c)}','${caseId(k)}','support_attachment_${'x'.repeat(14)}${id}','f.pdf',10,'${'a'.repeat(64)}',
        '${company}/${id}.pdf','internal','staff','2014-01-01');`
    await db.exec(att(21, 1, A, 1) + att(22, 1, A, 2) + att(23, 1, A, 3) + att(24, 1, A, 4) + att(25, 5, B, 5))
  }, 120_000)
  beforeEach(async () => { await db.exec('begin') })
  afterEach(async () => { await db.exec('rollback') })
  afterAll(async () => { await db.close() })

  it('fails closed: without a decided retention period every record is blocked with no_decided_retention_period', async () => {
    const r = await run(A, true)
    expect(r.records.length).toBeGreaterThan(0)
    for (const x of r.records) {
      expect(x.decision).toBe('blocked')
      expect(x.reason_codes[0]).toBe('no_decided_retention_period')
    }
  })

  it('only the privileged path can set the policy; clients cannot read or write it', async () => {
    for (const role of ['anon', 'authenticated']) {
      await db.exec('savepoint s')
      await db.exec(`set local role ${role}`)
      await expect(db.query(`select public.gridex_set_customer_data_purge_policy_v1('${A}','${actor}','customer_monthly_metrics',12,'x')`)).rejects.toThrow(/permission denied/)
      await db.exec('rollback to savepoint s')
      await db.exec(`set local role ${role}`)
      await expect(db.query(`select public.gridex_purge_customer_derived_data_v1('${A}','${actor}','{customer_monthly_metrics}',true)`)).rejects.toThrow(/permission denied/)
      await db.exec('rollback to savepoint s')
      await db.exec(`set local role ${role}`)
      await expect(db.query('select * from public.customer_data_purge_policies')).rejects.toThrow(/permission denied/)
      await db.exec('rollback to savepoint s')
    }
    await db.exec('set local role service_role')
    await expect(db.query(`insert into public.customer_data_purge_policies values ('${A}','customer_monthly_metrics',1,'xyz','${actor}')`)).rejects.toThrow(/permission denied/)
  })

  it('lists purgeable records and blocks each exception with its reason code', async () => {
    for (const c of ['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments']) await setPolicy(A, c, 36)
    const r = await run(A, true)
    expect(reasons(r, rec(1))).toEqual([])
    expect(reasons(r, rec(2))).toEqual(['legal_hold'])
    expect(reasons(r, rec(3))).toEqual(['processing_restriction_active'])
    expect(reasons(r, rec(4))).toEqual(['bookkeeping_retention'])
    expect(reasons(r, rec(5))).toEqual(['within_retention_period'])
    expect(reasons(r, rec(11))).toEqual([])
    expect(reasons(r, rec(12))).toEqual(['pending_invoicing'])
    expect(reasons(r, rec(13))).toEqual(['correction_basis'])
    expect(reasons(r, rec(14))).toEqual(['statutory_reporting_basis'])
    expect(reasons(r, rec(15))).toEqual(['invoice_basis'])
    expect(reasons(r, rec(16))).toEqual(['bookkeeping_retention'])
    expect(reasons(r, rec(21))).toEqual([])
    expect(reasons(r, rec(23))).toEqual(['contract_evidence'])
    expect(reasons(r, rec(24))).toEqual(['correction_or_dispute_case'])
    expect(r.summary).toContainEqual({ category: 'customer_monthly_metrics', decision: 'would_purge', reason_code: 'eligible', records: 1 })
  })

  it('classifies a contract-evidence attachment in an ordinary case by function', async () => {
    await setPolicy(A, 'customer_case_attachments', 36)
    const r = await run(A, true, ['customer_case_attachments'])
    expect(reasons(r, rec(22))).toEqual(['contract_evidence'])
  })

  it('never returns or touches another tenant', async () => {
    for (const c of ['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments']) await setPolicy(A, c, 36)
    const dry = await run(A, true)
    expect(dry.records.map(x => x.record_id)).not.toEqual(expect.arrayContaining([rec(6)]))
    expect(dry.records.map(x => x.record_id)).not.toContain(rec(17))
    expect(dry.records.map(x => x.record_id)).not.toContain(rec(25))
    const beforeB = await count(`public.customer_monthly_metrics where company_id='${B}'`)
      + await count(`public.normalized_metering_values where company_id='${B}'`) + await count(`public.customer_case_attachments where company_id='${B}'`)
    await run(A, false)
    expect(await count(`public.customer_monthly_metrics where company_id='${B}'`)
      + await count(`public.normalized_metering_values where company_id='${B}'`) + await count(`public.customer_case_attachments where company_id='${B}'`)).toBe(beforeB)
    // B har ingen policy → allt blockerat även om A har en.
    const b = await run(B, true)
    expect(b.records.every(x => x.reason_codes[0] === 'no_decided_retention_period')).toBe(true)
  })

  it('dry-run changes nothing and writes no audit rows', async () => {
    for (const c of ['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments']) await setPolicy(A, c, 36)
    const before = await fingerprint()
    const r = await run(A, true)
    expect(r.mode).toBe('dry_run')
    expect(await fingerprint()).toEqual(before)
  })

  it('execute deletes only eligible rows, queues stored files, audits via audit_logs and is idempotent', async () => {
    for (const c of ['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments']) await setPolicy(A, c, 36)
    const auditBefore = await count(`public.audit_logs where action='customer_data.purged'`)
    const r = await run(A, false)
    expect(r.summary).toEqual([
      { category: 'customer_monthly_metrics', purged: 1 },
      { category: 'normalized_metering_values', purged: 1 },
      { category: 'customer_case_attachments', purged: 1 },
    ])
    expect(await count(`public.customer_monthly_metrics where id='${rec(1)}'`)).toBe(0)
    expect(await count(`public.normalized_metering_values where id='${rec(11)}'`)).toBe(0)
    expect(await count(`public.customer_case_attachments where id='${rec(21)}'`)).toBe(0)
    for (const kept of [2, 3, 4, 5, 12, 13, 14, 15, 16, 22, 23, 24]) {
      expect(await count(`(select id from public.customer_monthly_metrics union all select id from public.normalized_metering_values
        union all select id from public.customer_case_attachments) k where id='${rec(kept)}'`)).toBe(1)
    }
    expect(await count(`public.customer_data_purge_storage_queue where source_id='${rec(21)}' and bucket='support-case-attachments' and status='pending'`)).toBe(1)
    const audit = (await db.query<{ company_id: string; actor_user_id: string; metadata: { category: string; purged_count: number } }>(
      `select company_id, actor_user_id, metadata from public.audit_logs where action='customer_data.purged' order by metadata->>'category'`)).rows
    expect(audit.length - auditBefore).toBe(3)
    expect(audit.every(a => a.company_id === A && a.actor_user_id === actor)).toBe(true)
    const again = await run(A, false)
    expect(again.summary.every(s => s.purged === 0)).toBe(true)
    expect(await count(`public.audit_logs where action='customer_data.purged'`)).toBe(auditBefore + 3)
  })

  it('execute rejects an actor that is not an active member of the company', async () => {
    await db.exec(`update public.company_memberships set status='inactive', is_active=false where company_id='${A}'`)
    await db.exec('set local role service_role')
    await expect(db.query(`select public.gridex_purge_customer_derived_data_v1('${A}','${actor}','{customer_monthly_metrics}',false)`))
      .rejects.toThrow(/customer_data_purge_actor_not_company_member/)
  })

  it('existing audit rows are preserved by a purge', async () => {
    await db.exec(`insert into public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action) values ('${A}','${actor}','x','1','existing.event')`)
    for (const c of ['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments']) await setPolicy(A, c, 36)
    await run(A, false)
    expect(await count(`public.audit_logs where action='existing.event'`)).toBe(1)
  })

  describe('audit19 integrity covers the purge writers', () => {
    it('reproduces: before qualification the helper rejects the new audit writers', async () => {
      await expect(qualify()).rejects.toMatchObject({ code: '42501', message: 'audit19_unowned_or_changed_semantic_consumer' })
    })
    it('qualifies exactly the two new writers and keeps the retention writer contract', async () => {
      await applyForward()
      expect(hash(await source(helper))).toBe(helperAfterHash)
      expect((await qualify()).writerFunction).toBe(writer)
    })
    it('detects an unauthorized change to the purge function after qualification', async () => {
      await applyForward()
      const old = await source(purge)
      const ddl = (await db.query<{ d: string }>('select pg_get_functiondef($1::regprocedure) d', [purge])).rows[0].d
      await db.exec(ddl.replace(old, old + '\n-- unauthorized change\n'))
      await expect(qualify()).rejects.toMatchObject({ code: '42501', message: 'audit19_unowned_or_changed_semantic_consumer' })
    })
    it('detects an unauthorized change to the policy setter after qualification', async () => {
      await applyForward()
      const old = await source(setter)
      const ddl = (await db.query<{ d: string }>('select pg_get_functiondef($1::regprocedure) d', [setter])).rows[0].d
      await db.exec(ddl.replace(old, old.replace("'customer_data.purge_policy_set'", "'customer_data.other'")))
      await expect(qualify()).rejects.toMatchObject({ code: '42501', message: 'audit19_unowned_or_changed_semantic_consumer' })
    })
    it('refuses to install over a changed purge body or widened grant (fail closed, atomic)', async () => {
      await db.exec(`grant execute on function ${purge} to authenticated`)
      await expect(db.exec(block('audit19_purge_preflight'))).rejects.toMatchObject({ code: '42501' })
    })
    it('refuses an already-qualified helper (no silent rebase)', async () => {
      await applyForward()
      await expect(db.exec(block('audit19_purge_preflight'))).rejects.toMatchObject({ code: '42501' })
    })
  })
})
