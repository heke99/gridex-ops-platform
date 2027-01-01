// r443: R19, G2-SKYDDAD-ID
// Den andra säkerhetsgranskningen (794b499a4b): en egen session når en skyddad kund även genom meddelanden, avtal,
// byten, utskick och funktioner. Listan tas fram ur databasens katalog efter alla migreringar, så en ny läsbar
// tabell, vy eller funktion stoppas här tills den har radregeln eller ett granskat skäl i
// fixtures/protected-customer-catalogue.json. Svepningen skriver en märkt rad i varje tabell och läser allt som
// vanlig medarbetare. Samma svepning körs mot en riktig Postgres med psql (fixtures/protected-customer-sweep.sql).
import fs from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import reviewed from './fixtures/protected-customer-catalogue.json'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { installSendLockFunctions } from './helpers/pendingMigrations'

const names = (groups: { reason: string; names: string[] }[]) => groups.flatMap(group => group.names.map(name => name.includes('.') && !name.includes('(') || /^\w+\.\w+\(/.test(name) ? name : `public.${name}`)).sort()
const TABLES = names(reviewed.tables), FUNCTIONS = names(reviewed.functions), UNANSWERED = names(reviewed.unanswered)
let db: PGlite
const column = async (sql: string) => (await db.query<{ name: string }>(sql)).rows.map(row => row.name)
const READABLE = `pg_class c join pg_namespace n on n.oid = c.relnamespace where (n.nspname = 'public' or n.nspname like 'gridex%') and has_schema_privilege('authenticated', n.oid, 'usage')
  and has_any_column_privilege('authenticated', c.oid, 'select')`

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  // Schemabilden saknar rader. Senare migreringar läser regelpaketen som redan finns.
  await insertMigrationReferenceRows(db, ['public.ediel_rule_packs', 'public.ediel_rule_pack_sources'], isCaptured)
  await installSendLockFunctions(db)
  const migrations = fs.readdirSync('supabase/migrations').filter(name => /^\d{14}_.*\.sql$/.test(name) && name >= '20261222').sort()
  for (const name of migrations) await applyForwardMigration(db, name)
}, 600_000)
afterAll(async () => { await db.close() })

describe('varje läsbar tabell, vy och funktion är prövad (R19)', { timeout: 60_000 }, () => {
  it('prövar utskicksstoppet och dess ändringslogg med och utan superadmin i engångsdatabasen', async () => {
    await db.exec(fs.readFileSync('scripts/platform-mail-freeze-regression.sql', 'utf8'))
  })

  it('kräver även index utan angivet namn och rätt sorteringsordning', async () => {
    const file = '20270110172000_transport_reviews'
    await db.exec('BEGIN')
    try {
      await db.exec('DROP INDEX gridex_transport_reviews.observations_company_id_recorded_at_idx')
      await expect(applyForwardMigration(db, file)).rejects.toThrow('index på gridex_transport_reviews.observations')
      await db.exec('CREATE INDEX ON gridex_transport_reviews.observations(company_id, recorded_at ASC)')
      await expect(applyForwardMigration(db, file)).rejects.toThrow('index på gridex_transport_reviews.observations')
    } finally { await db.exec('ROLLBACK') }
    await applyForwardMigration(db, file)
  })

  it('en tabell har radregeln, saknar tillåtande läsregel eller har ett granskat skäl', async () => {
    const open = await column(`select n.nspname || '.' || c.relname as name from ${READABLE} and c.relkind in ('r', 'p', 'f', 'm')
      and (not c.relrowsecurity or exists (select from pg_policy p where p.polrelid = c.oid and p.polpermissive and p.polcmd in ('r', '*')
        and (p.polroles = '{0}' or (select oid from pg_roles where rolname = 'authenticated') = any (p.polroles))))
      and not exists (select from pg_policy p where p.polrelid = c.oid and p.polname = 'protected_customer_select_guard' and not p.polpermissive) order by 1`)
    expect(open.filter(name => !TABLES.includes(name)), 'Lägg till protected_customer_select_guard, ta bort läsrätten eller för in tabellen med skäl').toEqual([])
    expect(TABLES.filter(name => !open.includes(name)), 'Behövs inte längre i listan').toEqual([])
  })

  it('den som inte får läsa en rad får inte heller ändra den, i varje tabell med läsregeln', async () => {
    const guards = (await db.query<{ name: string; same: boolean | null }>(`select r.polrelid::regclass::text as name, u.polcmd = 'w' and not u.polpermissive and u.polroles = r.polroles
        and pg_get_expr(u.polqual, u.polrelid) = pg_get_expr(r.polqual, r.polrelid) as same
      from pg_policy r left join pg_policy u on u.polrelid = r.polrelid and u.polname = 'protected_customer_update_guard' where r.polname = 'protected_customer_select_guard'`)).rows
    expect(guards.length).toBeGreaterThan(100)
    expect(guards.filter(guard => !guard.same)).toEqual([])
  })

  it('en vy läser med den inloggades rättigheter', async () => {
    expect(await column(`select n.nspname || '.' || c.relname as name from ${READABLE} and c.relkind = 'v' and coalesce(array_to_string(c.reloptions, ',') !~ 'security_invoker=(true|on)', true)`)).toEqual([])
  })

  it('en funktion med höjd behörighet prövar kunden, svarar utan uppgifter eller har ett granskat skäl', async () => {
    const open = await column(`select n.nspname || '.' || p.proname || '(' || replace(oidvectortypes(p.proargtypes), ', ', ',') || ')' as name
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.prokind = 'f' and p.prosecdef and p.prorettype <> 'trigger'::regtype
        and (n.nspname = 'public' or n.nspname like 'gridex%') and has_schema_privilege('authenticated', n.oid, 'usage') and has_function_privilege('authenticated', p.oid, 'execute')
        and p.prosrc !~ 'gridex_protected_customers\\.' and pg_get_function_result(p.oid) !~ '^(SETOF )?(boolean|void|uuid|integer|bigint|text\\[\\])$' order by 1`)
    expect(open.filter(name => !FUNCTIONS.includes(name)), 'Utelämna kunden med gridex_protected_customers.hidden_from_caller_v1(), neka med assert_caller_v1() eller för in funktionen med skäl').toEqual([])
    expect(FUNCTIONS.filter(name => !open.includes(name)), 'Behövs inte längre i listan').toEqual([])
  })

  it('varje undantag har ett skäl och står en gång', () => {
    for (const group of [...reviewed.tables, ...reviewed.functions, ...reviewed.unanswered]) expect(group.reason.length).toBeGreaterThan(20)
    expect([new Set(TABLES).size, new Set(FUNCTIONS).size, new Set(UNANSWERED).size]).toEqual([TABLES.length, FUNCTIONS.length, UNANSWERED.length])
  })
})

describe('svepning med en märkt skyddad kund (R19)', { timeout: 300_000 }, () => {
  type Result = { reader: string; kind: string; name: string; protected_hit: boolean; neighbour_hit: boolean; error: string | null; answered: boolean }
  let results: Result[] = []
  const seen = (reader: string, kind: string, key: 'protected_hit' | 'neighbour_hit') => results.filter(row => row.reader === reader && row.kind === kind && row[key]).map(row => row.name).sort()

  beforeAll(async () => {
    await db.exec(fs.readFileSync('__tests__/fixtures/protected-customer-sweep.sql', 'utf8'))
    // 2.17a. Pröva leverantörens vanliga läsrätt även när övriga provrader kräver ett aktivt tillstånd.
    await db.exec(`SET session_replication_role = replica;
      UPDATE public.metering_values SET permission_id = NULL
        WHERE id IN (sweep.id('skyddad','metering_values'), sweep.id('granne','metering_values'));
      INSERT INTO public.ediel_producer_mandates(id,company_id,environment,producer_customer_id,metering_point_id,
        operations,scope_description,document_reference,valid_from,recorded_by)
        SELECT sweep.id(w,'mandat'),sweep.id('x','company'),'test',sweep.id(w,'customers'),sweep.id(w,'metering_points'),
          ARRAY['start'],sweep.marker(w),'D-1',current_date,sweep.id('x','handler') FROM unnest(ARRAY['skyddad','granne']) w;
      INSERT INTO public.ediel_producer_handlers(company_id,mandate_id,handlers)
        SELECT sweep.id('x','company'),sweep.id(w,'mandat'),ARRAY[sweep.id('x','handler')] FROM unnest(ARRAY['skyddad','granne']) w;
      SET session_replication_role = origin`)
    for (const [reader, role] of [['ordinary', 'authenticated'], ['handler', 'authenticated'], ['anon', 'anon']]) {
      await db.exec(reader === 'anon' ? `select set_config('request.jwt.claims', '{"role":"anon"}', false), set_config('request.jwt.claim.sub', '', false)` : `select sweep.sign_in('${reader}')`)
      await db.exec(`set role ${role}`)
      await db.exec(`select sweep.read_relations('${reader}'); select sweep.read_functions('${reader}')`)
      await db.exec('reset role')
    }
    results = (await db.query<Result>('select * from sweep.result')).rows
  }, 600_000)

  it('den skyddade kunden finns i varje tabell med radregeln', async () => {
    const errors = (await db.query<{ name: string; error: string }>(`select name, error from sweep.fill_error where who = 'skyddad' and name like 'public.%'`)).rows
    expect(errors.filter(row => !row.error.includes('duplicate key'))).toEqual([])
    const empty: string[] = []
    for (const name of await column(`select c.oid::regclass::text as name from pg_policy p join pg_class c on c.oid = p.polrelid where p.polname = 'protected_customer_select_guard'`)) {
      if ((await db.query(`select 1 from ${name} limit 1`)).rows.length === 0) empty.push(name)
    }
    expect(empty).toEqual([])
  })

  it('en vanlig medarbetare ser inte märkningen någonstans', () => {
    // Importens rad läses av den som får importera, och det får den här medarbetaren.
    const allowed = (name: string) => name === 'public.customer_import_batches' || TABLES.includes(name) || FUNCTIONS.includes(name)
    expect(seen('ordinary', 'table', 'protected_hit').filter(name => !allowed(name))).toEqual([])
    expect(seen('ordinary', 'function', 'protected_hit').filter(name => !allowed(name))).toEqual([])
    // Vyer över företagsuppgifter: marknadens aktörer, avtalsutbud och bolagets egna texter.
    expect(seen('ordinary', 'view', 'protected_hit').filter(name => !/actor|grid_owner|tenant_|spot_|contract_catalog/.test(name))).toEqual([])
    expect(results.filter(row => row.reader === 'anon' && row.protected_hit).map(row => row.name).filter(name => !allowed(name) && !/actor|grid_owner|tenant_|spot_|public_contract/.test(name))).toEqual([])
  })

  it('sidan Ärenden ger den behöriga båda kundernas ärenden och den vanliga medarbetaren bara grannens', () => {
    const page = (reader: string) => results.find(row => row.reader === reader && row.name.includes('.gridex_case_overview_v1('))
    expect(page('handler')).toMatchObject({ answered: true, error: null, protected_hit: true, neighbour_hit: true })
    expect(page('ordinary')).toMatchObject({ answered: true, error: null, protected_hit: false, neighbour_hit: true })
  })

  it('en funktion som aldrig svarade räknas inte som godkänd: den står i listan med vad som är prövat i stället', () => {
    const called = results.filter(row => row.kind === 'function' && row.reader !== 'anon'), short = (name: string) => name.replace(/^(\w+)\.\1\./, '$1.')
    const never = [...new Set(called.map(row => short(row.name)))].filter(name => !called.some(row => short(row.name) === name && row.answered)).sort()
    expect(never.filter(name => !UNANSWERED.includes(name)), 'Ge svepningen argument som funktionen svarar på, eller för in den under unanswered med vad som är prövat').toEqual([])
    expect(UNANSWERED.filter(name => !never.includes(name)), 'Svarar nu; ta bort ur unanswered').toEqual([])
    // En nekad funktion som prövar kunden nekar just för kunden, inte av något annat skäl.
    const gated = ['gridex_verify_power_of_attorney_v1', 'gridex_energy_sharing_register_v1', 'gridex_energy_sharing_set_start_v1', 'gridex_energy_sharing_add_point_v1', 'gridex_energy_sharing_transition_v1',
      'gridex_create_supplier_switch_v1', 'gridex_transition_supplier_switch_v1', 'gridex_finalize_supplier_switch_v1', 'ediel_contract_intake_scope_v1', 'ediel_list_contract_original_sources_v1',
      'ediel_read_contract_original_source_v1', 'ediel_read_signed_brp_declaration_v1', 'ediel_signed_brp_declaration_scope_v1', 'ediel_read_supply_rescission_artifact_v1', 'ediel_supply_rescission_scope_v1']
    const refused = (reader: string, name: string) => /skyddad: protected_customer_handler_required/.test(called.find(row => row.reader === reader && row.name.includes(`.${name}(`))?.error ?? '')
    for (const name of gated) expect([name, refused('ordinary', name), refused('handler', name)]).toEqual([name, true, false])
  })

  it('3.13 prövar behörigheten för skyddad kund före värdena i ett produktionsförslag', async () => {
    for (const [reader, customer, error] of [
      ['ordinary', 'skyddad', 'production_proposal_forbidden'],
      ['ordinary', 'granne', 'production_selection_invalid'],
      ['handler', 'skyddad', 'production_selection_invalid'],
    ]) {
      await db.exec(`select sweep.sign_in('${reader}'); set role authenticated`)
      try {
        await expect(db.query(`select public.gridex_production_proposal_v1(
          sweep.id('x','company'),sweep.id($1,'customers'),sweep.id($1,'metering_points'),
          null,null,null,null,null)`, [customer])).rejects.toThrow(error)
      } finally { await db.exec('reset role') }
    }
  })

  it('en vanlig kund syns som förut, och den behöriga handläggaren ser båda', () => {
    const daily = ['customers', 'customer_sites', 'metering_points', 'customer_contracts', 'customer_contract_documents', 'customer_invoices', 'customer_invoice_lines', 'ediel_messages', 'outbound_requests',
      'supplier_switch_requests', 'supplier_switch_events', 'grid_owner_information_requests', 'grid_owner_data_requests', 'manual_email_outbox', 'manual_inbound_messages', 'customer_operation_tasks', 'customer_events',
      'customer_cases', 'powers_of_attorney', 'billing_underlays', 'metering_values', 'energy_sharing_cases'].map(name => `public.${name}`)
    for (const name of daily) {
      expect([name, seen('ordinary', 'table', 'neighbour_hit').includes(name) || !results.some(row => row.name === name)]).toEqual([name, true])
      expect([name, seen('ordinary', 'table', 'protected_hit').includes(name)]).toEqual([name, false])
      expect([name, seen('handler', 'table', 'protected_hit').includes(name)]).toEqual([name, seen('ordinary', 'table', 'neighbour_hit').includes(name)])
    }
    const functions = ['gridex_customer_portfolio_expiring_poa(uuid,integer)', 'gridex_read_staff_e66_import_progress_v1(uuid,uuid)', 'ediel_read_contract_original_source_v1(uuid,uuid,uuid)',
      'ediel_read_signed_brp_declaration_v1(uuid,uuid,uuid,boolean)', 'ediel_read_supply_rescission_artifact_v1(uuid,uuid,uuid,boolean)', 'gridex_list_legacy_facility_domain_events_v1(uuid,uuid,integer)',
      'gridex_create_supplier_switch_v1(uuid,jsonb,jsonb)', 'gridex_get_customer_card(uuid)', 'gridex_customer_list_summary(uuid,integer)', 'gridex_get_work_queue(uuid,integer)']
    for (const name of functions) {
      const hit = (reader: string, key: 'protected_hit' | 'neighbour_hit') => results.some(row => row.reader === reader && row.kind === 'function' && row.name.endsWith(`.${name}`) && row[key])
      expect([name, hit('ordinary', 'neighbour_hit'), hit('ordinary', 'protected_hit'), hit('handler', 'protected_hit')]).toEqual([name, true, false, true])
    }
  })

  it('döljer båda kundernas delade brev även för handläggaren med tillgång till skyddad kund', async () => {
    const split = await column(`select distinct w as name from unnest(array['granne','skyddad']) w
      join public.manual_inbound_attachment_decisions d on d.manual_inbound_message_id=sweep.id(w,'manual_inbound_messages')
      where d.superseded_at is null order by w`)
    expect(split).toEqual(['granne', 'skyddad'])
    for (const reader of ['ordinary', 'handler']) {
      await db.exec(`select sweep.sign_in('${reader}'); set role authenticated`)
      try {
        expect(await column(`select w as name from unnest(array['granne','skyddad']) w
          where exists (select from public.gridex_manual_mail_review_v1 where id=sweep.id(w,'manual_inbound_messages'))
             or public.gridex_read_manual_mail_v1(sweep.id(w,'manual_inbound_messages'),sweep.id('x','company'),null) is not null`)).toEqual([])
      } finally { await db.exec('reset role') }
    }
  })

  it('prövar båda kundernas brev genom referensen, granskningskön och den kontrollerade öppningen', () => {
    for (const [kind, name] of [
      ['table', 'public.manual_inbound_messages'],
      ['view', 'public.gridex_manual_mail_review_v1'],
      ['function', 'public.gridex_read_manual_mail_v1(uuid,uuid,integer)'],
    ]) {
      for (const reader of ['ordinary', 'handler']) {
        const row = results.find(item => item.reader === reader && item.kind === kind && item.name.replace(/^public[.]public[.]/, 'public.') === name)
        expect(row, name + ' ' + reader).toMatchObject({ answered: true, error: null, neighbour_hit: true, protected_hit: reader === 'handler' })
      }
    }
  })

  it('svarsvyn lämnar ett tomt svar när kundens id inte tillhör en svarsuppgift', async () => {
    for (const reader of ['ordinary', 'handler']) {
      const row = results.find(item => item.reader === reader && item.name.endsWith('.gridex_ediel_answer_view_v1(uuid)'))
      expect(row).toMatchObject({ answered: true, protected_hit: false, neighbour_hit: false, error: null })
      await db.exec(`select sweep.sign_in('${reader}'); set role authenticated`)
      try {
        expect((await db.query(`select public.gridex_ediel_answer_view_v1(sweep.id(w,'customers')) as task
          from unnest(array['skyddad','granne']) w`)).rows).toEqual([{ task: null }, { task: null }])
      } finally { await db.exec('reset role') }
    }
  })

  it('prövar mejltrådens ämne och tidigare svar för båda kunderna och nekar skrivning utan ägaruppdrag', async () => {
    const signatures = [
      'gridex_customer_mail_thread_v1(uuid,uuid)', 'gridex_preview_mail_reply_v1(uuid,uuid,text)',
      'gridex_queue_mail_reply_v1(uuid,uuid,text,text)', 'gridex_platform_mail_freeze_v1()',
      'gridex_set_platform_mail_freeze_v1(boolean,boolean,text,timestamptz)',
    ]
    for (const signature of signatures) {
      expect((await db.query(`select rolname from pg_roles where rolname in ('anon','authenticated','service_role')
          and has_function_privilege(oid, $1::regprocedure, 'execute')`, ['public.' + signature])).rows, signature)
        .toEqual([{ rolname: 'authenticated' }])
    }
    for (const reader of ['ordinary', 'handler']) {
      const result = (fn: string) => results.find(row => row.reader === reader && row.kind === 'function' && row.name.includes('.' + fn + '('))
      expect(result('gridex_customer_mail_thread_v1')).toMatchObject({
        answered: true, neighbour_hit: true, protected_hit: reader === 'handler', error: null,
      })
      expect(result('gridex_preview_mail_reply_v1')).toMatchObject({
        answered: true, neighbour_hit: true, protected_hit: reader === 'handler',
        error: reader === 'handler' ? null : 'skyddad: reply_message_missing',
      })
      for (const [fn, reason] of [
        ['gridex_queue_mail_reply_v1', 'reply_forbidden'],
        ['gridex_platform_mail_freeze_v1', 'first_send_owner_superadmin_required'],
        ['gridex_set_platform_mail_freeze_v1', 'first_send_owner_superadmin_required'],
      ]) {
        expect(result(fn), fn).toMatchObject({
          answered: false, neighbour_hit: false, protected_hit: false, error: 'skyddad: ' + reason + ' / granne: ' + reason,
        })
      }
    }
  })

  it('ägarens svar kräver tillgång till brevet och får aldrig läggas i kön för ett dolt brev', async () => {
    await db.exec('begin')
    try {
      await db.exec(`update public.company_memberships set membership_role='owner'
          where company_id=sweep.id('x','company') and user_id=sweep.id('x','ordinary');
        select sweep.sign_in('ordinary'); set local role authenticated`)
      expect((await db.query(`select public.gridex_customer_mail_thread_v1(sweep.id('x','company'),sweep.id('skyddad','customers')) as letters`)).rows).toEqual([{ letters: [] }])
      expect((await db.query(`select public.gridex_customer_mail_thread_v1(sweep.id('x','company'),sweep.id('granne','customers')) as letters`)).rows)
        .toEqual([{ letters: [expect.objectContaining({ canReply: true, subject: expect.stringContaining('ZQgranne') })] }])
      await expect(db.query(`select public.gridex_queue_mail_reply_v1(sweep.id('x','company'),
        sweep.id('skyddad','manual_inbound_messages-whole'),'Tack','utan underlag')`)).rejects.toThrow('reply_message_missing')
    } finally { await db.exec('rollback') }
  })

  it('skyddet följer producentuppdrag och delningsärende även till deras underlag', async () => {
    for (const reader of ['ordinary', 'handler']) {
      await db.exec(`select sweep.sign_in('${reader}'); set role authenticated`)
      try {
        for (const [table, key, target] of [
          ['ediel_producer_handlers', 'mandate_id', 'mandat'], ['energy_sharing_point_tests', 'case_id', 'energy_sharing_cases'],
        ]) {
          const visible = await column(`select distinct w as name from unnest(array['granne','skyddad']) w
            join public.${table} t on t.${key}=sweep.id(w,'${target}') order by w`)
          expect(visible, table + ' ' + reader).toEqual(reader === 'ordinary' ? ['granne'] : ['granne', 'skyddad'])
        }
      } finally { await db.exec('reset role') }
    }
  })

  it('filen i lagringen öppnas inte med en känd sökväg, och en sammanslagen kundpost döljs också', async () => {
    // The helper accepts ordinary version 4 ids only, so the two customers get one each.
    const [company, person, neighbour] = ['7b000000-0000-4000-8000-000000000001', '7b000000-0000-4000-8000-000000000002', '7b000000-0000-4000-8000-000000000003']
    await db.exec(`set session_replication_role = replica;
      insert into public.companies(id, name, status, lifecycle_status, is_active) values ('${company}', 'Lagringsbolaget', 'active', 'active', true);
      insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, accepted_at) select '${company}', sweep.id('x', u), 'admin', 'active', true, now() from unnest(array['ordinary', 'handler']) u;
      insert into public.user_roles(user_id, company_id, role, role_id) select sweep.id('x', u), '${company}', 'svep_' || u, sweep.id('role', u) from unnest(array['ordinary', 'handler']) u;
      insert into public.customers(id, company_id, customer_type, status) values ('${person}', '${company}', 'private', 'active'), ('${neighbour}', '${company}', 'private', 'active');
      insert into public.customers(id, company_id, customer_type, status, full_name, merged_into_customer_id) values ('7b000000-0000-4000-8000-000000000004', '${company}', 'private', 'archived', 'Äldre post om samma person', '${person}');
      insert into public.customer_protected_identities(company_id, customer_id, evidence_reference, evidence_date, registered_by) values ('${company}', '${person}', 'U-2', '2026-12-01', sweep.id('x', 'handler'));
      set session_replication_role = origin`)
    const opens = async (reader: string, customer: string) => {
      await db.exec(`select sweep.sign_in('${reader}'); set role authenticated`)
      try { return (await db.query<{ ok: boolean }>(`select gridex_private.customer_document_path_allows('companies/${company}/customers/${customer}/customer/power_of_attorney/fil.pdf', 'read') as ok`)).rows[0].ok }
      finally { await db.exec('reset role') }
    }
    expect([await opens('ordinary', person), await opens('ordinary', neighbour), await opens('handler', person)]).toEqual([false, true, true])
    const customers = async (reader: string) => {
      await db.exec(`select sweep.sign_in('${reader}'); set role authenticated`)
      try { return await column(`select id::text as name from public.customers where company_id = '${company}' order by 1`) } finally { await db.exec('reset role') }
    }
    expect(await customers('ordinary')).toEqual([neighbour])
    expect(await customers('handler')).toHaveLength(3)
  })

  describe('meddelanden utan koppling till en kund', () => {
    const text = (id: string) => `(select ${id})`
    const as = async <T>(reader: string, sql: string) => {
      await db.exec(`select sweep.sign_in('${reader}'); set role authenticated`)
      try { return (await db.query<T>(sql)).rows } finally { await db.exec('reset role') }
    }
    const loose = (who: string) => text(`sweep.id('${who}', 'ediel_messages-3')`), looseMail = text(`sweep.id('granne', 'manual_inbound_messages-3')`)
    const visible = async (reader: string, table: string, id: string) => (await as(reader, `select id from public.${table} where id = ${id}`)).length === 1

    it('är dolda utan behörigheten, med allt som lästs ur dem; tid och referens lämnas ut', async () => {
      for (const who of ['skyddad', 'granne']) expect([await visible('ordinary', 'ediel_messages', loose(who)), await visible('handler', 'ediel_messages', loose(who))]).toEqual([false, true])
      expect([await visible('ordinary', 'manual_inbound_messages', looseMail), await visible('handler', 'manual_inbound_messages', looseMail)]).toEqual([false, true])
      for (const table of ['ediel_inbound_cases', 'ediel_business_errors', 'ediel_business_references', 'ediel_masterdata_reconciliation_items', 'ediel_message_intents', 'ediel_energy_sharing_s_inbound']) {
        const id = text(`sweep.id('granne', '${table}-3')`)
        expect([table, await visible('ordinary', table, id), await visible('handler', table, id)]).toEqual([table, false, true])
      }
      for (const table of ['ediel_messages', 'manual_inbound_messages']) {
        const waiting = await as<Record<string, unknown>>('ordinary', `select * from public.gridex_protected_customer_undecided_v1('${table}')`)
        expect(waiting.length).toBeGreaterThanOrEqual(2)
        expect(Object.keys(waiting[0]).sort()).toEqual(['company_id', 'id', 'received_at'])
        expect(await as('handler', `select * from public.gridex_protected_customer_undecided_v1('${table}')`)).toEqual([])
      }
      const hidden = (reader: string, table: string, id: string) => as(reader, `select * from public.gridex_protected_customer_hidden_rows_v1('${table}', array[${id}])`).then(rows => rows.length)
      expect([await hidden('ordinary', 'ediel_messages', loose('granne')), await hidden('handler', 'ediel_messages', loose('granne')), await hidden('ordinary', 'manual_inbound_messages', looseMail)]).toEqual([1, 0, 1])
      const file = async (reader: string, id: string) => (await db.query<{ a: string }>(`select public.gridex_protected_file_access_v1(sweep.id('x','company'), sweep.id('x','${reader}'), ${id}) ->> 'access' as a`)).rows[0].a
      expect([await file('ordinary', loose('granne')), await file('handler', loose('granne')), await file('ordinary', looseMail)]).toEqual(['denied', 'none', 'denied'])
    })

    it('syns när kopplingen är avgjord, och en kvittens följer meddelandet den svarar på', async () => {
      await db.exec('begin')
      try {
        await db.exec(`set local session_replication_role = replica;
          insert into public.ediel_messages(id, company_id, direction, message_family, message_code, related_message_id) select '7c000000-0000-4000-8000-000000000001', sweep.id('x', 'company'), 'inbound', 'CONTRL', 'CONTRL', sweep.id('granne', 'ediel_messages-3');
          insert into public.ediel_messages(id, company_id, direction, message_family, message_code, related_message_id) select '7c000000-0000-4000-8000-000000000002', sweep.id('x', 'company'), 'inbound', 'CONTRL', 'CONTRL', sweep.id('granne', 'ediel_messages')`)
        const [ack, ownAck] = [`'7c000000-0000-4000-8000-000000000001'`, `'7c000000-0000-4000-8000-000000000002'`]
        expect([await visible('ordinary', 'ediel_messages', ack), await visible('ordinary', 'ediel_messages', ownAck)]).toEqual([false, true])
        // Ett ärende kopplar meddelandet: först till den skyddade kunden, sedan till grannen.
        const decide = (who: string) => db.exec(`update public.ediel_inbound_cases set customer_id = sweep.id('${who}', 'customers') where id = sweep.id('granne', 'ediel_inbound_cases-3')`)
        await decide('skyddad')
        expect(await visible('ordinary', 'ediel_messages', loose('granne'))).toBe(false)
        await decide('granne')
        expect([await visible('ordinary', 'ediel_messages', loose('granne')), await visible('ordinary', 'ediel_messages', ack)]).toEqual([true, true])
      } finally { await db.exec('rollback') }
    })

    it('kan inte kopplas eller göras synliga av den som inte får se dem, även med skrivrätt i bolaget', async () => {
      await db.exec('begin')
      try {
        await db.exec(`set local session_replication_role = replica;
          update public.company_memberships set membership_role = 'admin' where user_id in (sweep.id('x', 'ordinary'), sweep.id('x', 'handler'))`)
        const attempt = async (reader: string, sql: string) => {
          await db.exec(`savepoint attempt; select sweep.sign_in('${reader}'); set local role authenticated`)
          try { return (await db.query(sql)).affectedRows ?? 0 } catch (error) { await db.exec('rollback to savepoint attempt'); return (error as Error).message } finally { await db.exec('reset role') }
        }
        const refused = expect.stringContaining('row-level security policy')
        const neighbour = `sweep.id('granne', 'customers')`, company = `sweep.id('x', 'company')`
        const linkCase = (message: string) => `insert into public.ediel_inbound_cases(company_id, ediel_message_id, customer_id, message_family, message_code) values (${company}, ${message}, ${neighbour}, 'PRODAT', 'Z04')`
        const linkIntent = (message: string) => `insert into public.ediel_message_intents(company_id, ediel_message_id, customer_id, environment, idempotency_key, business_process, message_family, message_code, sender_ediel_id, receiver_ediel_id, application_reference, interchange_reference, message_reference)
          values (${company}, ${message}, ${neighbour}, 'test', gen_random_uuid()::text, 'x', 'PRODAT', 'Z04', '10001', '20002', '23-DDQ-PRODAT', 'I1', 'M1')`
        for (const link of [linkCase, linkIntent]) {
          expect(await attempt('ordinary', link(loose('granne')))).toEqual(refused)
          // En synlig, redan kopplad post kan inte heller pekas om till det dolda meddelandet.
          const table = link === linkCase ? 'ediel_inbound_cases' : 'ediel_message_intents'
          expect(await attempt('ordinary', `update public.${table} set ediel_message_id = ${loose('granne')} where id = sweep.id('granne', '${table}')`)).toEqual(refused)
          // Utan villkor läses inga rader, så läsregeln prövas inte: skrivregeln hoppar över eller nekar raden.
          await attempt('ordinary', `update public.${table} set customer_id = ${neighbour}`)
        }
        await attempt('ordinary', `update public.ediel_messages set customer_id = ${neighbour}`)
        await attempt('ordinary', `update public.manual_inbound_messages set customer_id = ${neighbour}`)
        for (const who of ['skyddad', 'granne']) expect([who, await visible('ordinary', 'ediel_messages', loose(who))]).toEqual([who, false])
        // Det gäller också ett meddelande som redan är kopplat till den skyddade kunden.
        expect(await visible('ordinary', 'ediel_messages', `sweep.id('skyddad', 'ediel_messages')`)).toBe(false)
        expect(await visible('ordinary', 'manual_inbound_messages', looseMail)).toBe(false)
        // Skrivrätten finns: ett synligt meddelande kan kopplas, och den behöriga avgör det dolda.
        expect(await attempt('ordinary', linkCase(`sweep.id('granne', 'ediel_messages')`))).toBe(1)
        expect(await attempt('ordinary', linkIntent(`sweep.id('granne', 'ediel_messages')`))).toBe(1)
        expect(await attempt('handler', linkIntent(loose('granne')))).toBe(1)
        expect(await visible('ordinary', 'ediel_messages', loose('granne'))).toBe(true)
      } finally { await db.exec('rollback') }
    })

    it('syns som förut i ett bolag utan skyddad kund', async () => {
      await db.exec('begin')
      try {
        await db.exec('set local session_replication_role = replica; update public.customer_protected_identities set revoked_at = now() where revoked_at is null')
        for (const [table, id] of [['ediel_messages', loose('granne')], ['manual_inbound_messages', looseMail], ['ediel_inbound_cases', text(`sweep.id('granne', 'ediel_inbound_cases-3')`)]]) expect([table, await visible('ordinary', table, id)]).toEqual([table, true])
        expect(await as('ordinary', `select * from public.gridex_protected_customer_undecided_v1('ediel_messages')`)).toEqual([])
      } finally { await db.exec('rollback') }
    })

    it('importens filnamn läses av den som får importera; övriga får listan utan filnamn', async () => {
      const batches = () => as<{ file_name: string }>('ordinary', 'select file_name from public.customer_import_batches')
      expect((await batches()).length).toBeGreaterThan(0)
      await db.exec('begin')
      try {
        await db.exec(`delete from public.role_permissions where role_key = 'svep_ordinary' and permission_key = 'customers.write'`)
        expect(await batches()).toEqual([])
        const list = await as<Record<string, unknown>>('ordinary', `select * from public.gridex_customer_import_batches_v1(sweep.id('x', 'company'))`)
        expect(list.length).toBeGreaterThan(0)
        expect(JSON.stringify(list)).not.toMatch(/ZQ|file_name/)
      } finally { await db.exec('rollback') }
    })

    it('originalet till en kunds livshändelse i gallringsarkivet kräver behörigheten', async () => {
      await db.exec('begin')
      try {
        // Rollprövningen för gallring har egna prov. Här prövas bara kunden.
        await db.exec(`set local session_replication_role = replica;
          create or replace function gridex_ediel_retention.decision_evidence_read_actor_v1(c uuid, actor uuid, k text) returns void language sql as 'select';
          create or replace function gridex_ediel_retention.decision_evidence_actor_v1(c uuid, actor uuid, k text, operation text) returns void language sql as 'select';
          update gridex_customer_life_events.inbound_classifications set source_sha256 = encode(sha256(source_original), 'hex')`)
        const read = async (reader: string, who: string) => {
          await db.exec('savepoint s')
          try {
            await db.exec(`select sweep.sign_in('${reader}'); set role authenticated`)
            const { rows: [row] } = await db.query<{ d: { documentBase64: string } }>(`select public.ediel_read_retention_decision_original_v1(sweep.id('x','company'), sweep.id('x','${reader}'), 'life_event_classification_source_original_bytes',
              sweep.id('${who}', 'inbound_classifications'), true) as d`)
            await db.exec('reset role')
            return Buffer.from(row.d.documentBase64, 'base64').toString().includes(`ZQ${who}-namn`)
          } catch (error) { await db.exec('rollback to savepoint s; reset role'); return (error as Error).message }
        }
        expect([await read('ordinary', 'skyddad'), await read('ordinary', 'granne'), await read('handler', 'skyddad')]).toEqual(['protected_customer_handler_required', true, true])
      } finally { await db.exec('rollback') }
    })
  })
})
