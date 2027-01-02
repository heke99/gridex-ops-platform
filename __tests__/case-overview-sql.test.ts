// Sidan Ärenden: databasens lista över pågående och lösta ärenden, prövad mot hela schemat och de riktiga radreglerna.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'
import { FINAL_INVOICE_WARN_DAYS } from '@/lib/admin/supplyEndTaskReview'
import { blockerType } from '@/lib/cases/blockerCases'
import { isOperationActionRequired, OPERATION_ACTION_STATUSES, OPERATION_TERMINAL_STATUSES } from '@/lib/operations/actionableStatus'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { applyForwardMigration } from './helpers/forwardMigration'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
const uid = (group: string, number: number) => `${group.padEnd(8, '0')}-0000-4000-8000-${String(number).padStart(12, '0')}`
const A = uid('aa', 1), B = uid('bb', 1)
const OWNER_A = uid('aa', 10), OWNER_B = uid('bb', 10), SUPER = uid('cc', 10)
const ANNA = uid('aa', 20), BO = uid('bb', 20), HIDDEN = uid('aa', 21), GONE = uid('aa', 22)
const SITE = uid('aa', 30), POINT = uid('aa', 40), GRID = uid('dd', 1)
const ALL = ['customer_operation_tasks', 'customer_info_requests', 'grid_owner_data_requests', 'grid_owner_information_requests',
  'supplier_switch_requests', 'customer_cases', 'ediel_inbound_cases', 'customer_operation_events', 'customer_operation_jobs', 'outbound_requests']
type Row = { source: string; id: string; company_id: string; customer_name: string | null; type: string; tab: string; status: string; title: string | null; customer_status: string | null; ref: string | null
  bolag: string; grid_owner_id: string | null; resolved_at: string | null; resolved_by: string | null; last_editor: string | null; recorded: boolean; message: string | null }
type Answer = { counts: Record<'atgard' | 'pagar' | 'vantar' | 'arkiv', number>; rows: Row[]; gridOwners: string[] }
let db: PGlite

async function as<T>(user: string | null, work: () => Promise<T>): Promise<T> {
  const claims = user ? { role: 'authenticated', sub: user, aud: 'authenticated', aal: 'aal2', session_id: user } : { role: 'service_role' }
  await db.exec('begin')
  try {
    await db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify(claims)])
    await db.exec(`set local role ${user ? 'authenticated' : 'service_role'}`)
    const result = await work()
    await db.exec('commit')
    return result
  } catch (error) { await db.exec('rollback'); throw error }
}
/** Lägger in rader utan tabellernas egna händelser. Bolagsgräns och lägen prövas ändå. */
async function raw(sql: string) {
  try { await db.exec(`begin; set local session_replication_role = replica; ${sql}; commit`) } catch (error) { await db.exec('rollback'); throw error }
}
type Ask = { company?: string | null; customer?: string; sources?: string[]; extra?: unknown[]; limit?: number; offset?: number; [filter: string]: unknown }
const list = (user: string, { company = A, customer, sources = ALL, extra = [], limit = 50, offset = 0, ...filter }: Ask = {}) => as(user, async () =>
  (await db.query<{ value: Answer }>('select public.gridex_case_overview_v1($1,$2,$3,$4,$5,$6,$7) as value',
    [company, customer ?? null, sources, JSON.stringify(filter), JSON.stringify(extra), limit, offset])).rows[0].value)
const task = (id: number, company: string, customer: string | null, status: string, more = '') => `insert into public.customer_operation_tasks(id,company_id,customer_id,task_type,status,title,created_at,updated_at)
  values ('${uid('70', id)}','${company}',${customer ? `'${customer}'` : 'null'},'customer_data_review','${status}','Uppgift ${id}','2026-11-01','2026-11-02')${more};`

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120679900_case_overview')
  await applyForwardMigration(db, '20270120679901_case_read_policies_once_per_query')
  await applyForwardMigration(db, '20270120679902_customer_metering_days')
  await applyForwardMigration(db, '20270120680642_automatic_refusals')
  await applyForwardMigration(db, '20270120680706_z04_response_cases')
  await applyForwardMigration(db, '20270120680712_case_overview_classification')
  await applyForwardMigration(db, '20270120680713_import_progress_read')
  // Registren som händelselagringen kräver fylls av migreringar och finns inte i schemafilen.
  await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  await db.exec('set row_security = on')
  await db.exec(`set session_replication_role = replica; alter role service_role with bypassrls; grant usage on schema auth to authenticated, service_role;
    insert into public.companies(id,name,status,is_active) values ('${A}','Bolag A','active',true),('${B}','Bolag B','active',true);
    insert into auth.users(id,email,email_confirmed_at) values ('${OWNER_A}','a@prov.invalid',now()),('${OWNER_B}','b@prov.invalid',now()),('${SUPER}','s@prov.invalid',now());
    insert into auth.sessions(id,user_id) values ('${OWNER_A}','${OWNER_A}'),('${OWNER_B}','${OWNER_B}'),('${SUPER}','${SUPER}');
    insert into public.user_profiles(id,user_status,email) values ('${OWNER_A}','active','a@prov.invalid'),('${OWNER_B}','active','b@prov.invalid'),('${SUPER}','active','s@prov.invalid');
    insert into public.admin_users(user_id,role,is_active) values ('${SUPER}','super_admin',true);
    insert into public.company_memberships(company_id,user_id,membership_role,role_key,status,is_active) values
      ('${A}','${OWNER_A}','owner','company_owner','active',true),('${B}','${OWNER_B}','owner','company_owner','active',true);
    insert into public.permissions(key,name,is_active) values ('metering.read','Läsa mätvärden',true) on conflict do nothing;
    insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select m.user_id,m.company_id,p.id,p.key,'allow','active',true
      from public.company_memberships m cross join public.permissions p
      where p.key='metering.read' and m.user_id in ('${OWNER_A}','${OWNER_B}');
    insert into public.grid_owners(id,name,owner_code) values ('${GRID}','Provnät','PROV');
    insert into public.customers(id,company_id,customer_number,first_name,last_name,status) values ('${ANNA}','${A}','A-1','Anna','Prov','active'),
      ('${BO}','${B}','B-1','Bo','Prov','active'),('${HIDDEN}','${A}','A-2','Skyddad','Person','active'),('${GONE}','${A}','A-3','Arkiverad','Kund','archived');
    insert into public.customer_sites(id,company_id,customer_id,grid_owner_id,facility_id) values ('${SITE}','${A}','${ANNA}','${GRID}','735999000000000101');
    ${task(1, A, ANNA, 'open')} ${task(2, A, ANNA, 'in_progress')} ${task(3, A, ANNA, 'done')} ${task(4, B, BO, 'open')} ${task(5, B, BO, 'done')}
    ${task(6, A, GONE, 'open')} ${task(7, A, GONE, 'done')}
    update public.customer_operation_tasks set site_id='${SITE}' where id='${uid('70', 1)}';
    insert into public.grid_owner_data_requests(id,company_id,customer_id,site_id,grid_owner_id,request_scope,status,failure_reason,received_at,created_at,updated_at) values
      ('${uid('71', 1)}','${A}','${ANNA}','${SITE}','${GRID}','meter_values','sent',null,null,'2026-12-01','2026-12-01'),
      ('${uid('71', 2)}','${A}','${ANNA}','${SITE}','${GRID}','meter_values','failed','E73 nekad',null,'2026-12-02','2026-12-02'),
      ('${uid('71', 3)}','${A}','${ANNA}','${SITE}','${GRID}','meter_values','received',null,'2026-12-03T10:00:00Z','2026-12-01','2026-12-03'),
      ('${uid('71', 4)}','${A}','${ANNA}','${SITE}','${GRID}','meter_values','cancelled',null,null,'2026-12-01','2026-12-04');
    insert into public.supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,incoming_supplier_name,status,created_at,updated_at) values
      ('${uid('72', 1)}','${A}','${ANNA}','${SITE}','${POINT}','Prov','failed','2026-10-01','2026-10-02'),
      ('${uid('72', 2)}','${A}','${ANNA}','${SITE}','${POINT}','Prov','submitted','2026-10-05','2026-10-05');
    insert into public.customer_cases(id,company_id,customer_id,case_type,status,title,source,tenant_visible,created_at,updated_at) values
      ('${uid('73', 1)}','${A}','${ANNA}','withdrawal','open','Kunden ångrar avtalet','admin',true,'2026-12-05','2026-12-05'),
      ('${uid('73', 2)}','${A}','${ANNA}','other','open','Fråga om flytt','tenant_support_phone',true,'2026-12-05','2026-12-05'),
      ('${uid('73', 3)}','${A}','${ANNA}','technical_rejection','open','Internt','ediel_inbound_state_machine',false,'2026-12-05','2026-12-05');
    set session_replication_role = origin;`)
}, 600_000)
afterAll(async () => { await db?.close() })

describe('flikar, antal och filter', () => {
  it('delar upp bolagets ärenden i fyra flikar med rätt antal', async () => {
    const answer = await list(OWNER_A)
    // Uppgift 1, nekade mätvärden, ånger och kundfråga. Den arkiverade kundens öppna uppgift syns också: den kan gälla slutfakturan.
    expect(answer.rows.map(row => row.id).sort()).toEqual([uid('70', 1), uid('70', 6), uid('71', 2), uid('73', 1), uid('73', 2)].sort())
    expect(answer.rows.find(row => row.id === uid('70', 6))).toMatchObject({ customer_status: 'archived' })
    expect(answer.counts).toEqual({ atgard: 5, pagar: 1, vantar: 2, arkiv: 5 })
    // Orsaken lämnas till appen, som skriver om den till vanliga ord. Utskick och automatiska steg lämnar inget råfel till bolaget.
    expect(answer.rows.find(row => row.id === uid('71', 2))!.message).toBe('E73 nekad')
  })
  it('filtrerar begäran av mätvärden i varje flik', async () => {
    for (const [tab, id] of [['vantar', 1], ['atgard', 2]] as const) {
      const answer = await list(OWNER_A, { tab, type: 'matvarden' })
      expect(answer.rows).toMatchObject([{ id: uid('71', id), type: 'matvarden', grid_owner_id: GRID }])
      expect(answer.counts).toEqual({ atgard: 1, pagar: 0, vantar: 1, arkiv: 2 })
    }
  })
  it('skiljer ånger, kundkontakt och byte', async () => {
    expect((await list(OWNER_A, { type: 'anger' })).rows.map(row => row.title)).toEqual(['Kunden ångrar avtalet'])
    expect((await list(OWNER_A, { type: 'kundkontakt' })).rows.map(row => row.title)).toEqual(['Fråga om flytt'])
    // Det misslyckade bytet är ersatt av ett nyare och ligger i arkivet.
    expect((await list(OWNER_A, { type: 'byte' })).counts).toEqual({ atgard: 0, pagar: 0, vantar: 1, arkiv: 1 })
  })
  it('söker på kund, anläggning och rubrik och filtrerar på nätägare och svenska datum', async () => {
    expect((await list(OWNER_A, { search: 'anna' })).counts.atgard).toBe(4)
    expect((await list(OWNER_A, { search: '735999000000000101' })).rows.map(row => row.id)).toEqual([uid('71', 2), uid('70', 1)])
    expect((await list(OWNER_A, { search: '100%' })).counts).toEqual({ atgard: 0, pagar: 0, vantar: 0, arkiv: 0 })
    expect((await list(OWNER_A, { gridOwnerId: GRID })).counts).toEqual({ atgard: 2, pagar: 0, vantar: 2, arkiv: 3 })
    expect((await list(OWNER_A, { tab: 'arkiv', type: 'matvarden', from: '2026-12-03', to: '2026-12-03' })).rows.map(row => row.id)).toEqual([uid('71', 3)])
    expect((await list(OWNER_A)).gridOwners).toEqual([GRID])
  })
  it('räknar och bläddrar rätt över 1 000 rader', async () => {
    await raw(`
      insert into public.customer_operation_tasks(company_id,customer_id,task_type,status,title,created_at,updated_at)
      select '${B}','${BO}','invoice_lines_mismatch','open','Rad '||n,'2026-01-01','2026-01-01'::timestamptz + n * interval '1 minute' from generate_series(1,2505) n`)
    onTestFinished(async () => { await db.exec(`delete from public.customer_operation_tasks where task_type='invoice_lines_mismatch'`) })
    const started = performance.now()
    const last = await list(OWNER_B, { company: B, type: 'faktura', limit: 50, offset: 2500 })
    expect(last.counts.atgard).toBe(2505)
    expect(last.rows.map(row => row.title)).toEqual(['Rad 5', 'Rad 4', 'Rad 3', 'Rad 2', 'Rad 1'])
    const elapsed = performance.now() - started
    if (process.env.CASE_TIMING) console.log('ms', Math.round(elapsed))
    // Bolaget prövas en gång per fråga. Med en prövning per rad tog samma fråga flera sekunder.
    expect(elapsed).toBeLessThan(2_500)
  }, 60_000)
})

describe('bolagsgräns, roller och skyddade kunder', () => {
  it('prövar behörighet även när ingen import pågår', async () => {
    const progress = (user: string) => as(user, () =>
      db.query('select * from public.gridex_read_staff_e66_import_progress_v1($1)', [A]))
    await expect(progress(OWNER_A)).resolves.toMatchObject({ rows: [] })
    await expect(progress(OWNER_B)).rejects.toThrow('e66_staff_import_progress_forbidden')
  })

  it('ger bolagsägaren bara sitt eget bolag, även när ett annat bolag efterfrågas', async () => {
    expect((await list(OWNER_A, { company: null })).rows.every(row => row.company_id === A)).toBe(true)
    for (const ask of [{ company: B }, { company: B, customer: BO, tab: 'arkiv' }]) expect(await list(OWNER_A, ask)).toBeNull()
    for (const ask of [{ company: null, customer: BO }, { customer: BO }]) {
      expect(await list(OWNER_A, ask)).toEqual({ counts: { atgard: 0, pagar: 0, vantar: 0, arkiv: 0 }, rows: [], gridOwners: [], companyId: null })
    }
  })
  it('ger superadmin alla bolag, val av bolag och den tekniska orsaken', async () => {
    const all = await list(SUPER, { company: null })
    expect(new Set(all.rows.map(row => row.bolag))).toEqual(new Set(['Bolag A', 'Bolag B']))
    expect(all.rows.find(row => row.id === uid('71', 2))?.message).toBe('E73 nekad')
    expect(all.rows.some(row => row.id === uid('73', 3))).toBe(true)
    expect((await list(SUPER, { company: B })).rows.map(row => row.id)).toEqual([uid('70', 4)])
  })
  it('läser bara de källor som sidan tillåter', async () => {
    expect((await list(OWNER_A, { sources: ['customer_cases'] })).rows.map(row => row.source)).toEqual(['customer_cases', 'customer_cases'])
  })
  it('kan bara köras av en inloggad', async () => {
    const { rows } = await db.query<{ role: string; allowed: boolean }>(`select role, has_function_privilege(role,'public.gridex_case_overview_v1(uuid,uuid,text[],jsonb,jsonb,integer,integer)','execute') as allowed
      from unnest(array['anon','authenticated','service_role']) role`)
    expect(Object.fromEntries(rows.map(row => [row.role, row.allowed]))).toEqual({ anon: false, authenticated: true, service_role: false })
  })
  it('hittar en skyddad kund bara med hela kundnumret', async () => {
    await db.exec(task(20, A, HIDDEN, 'open'))
    const protectedIds = [HIDDEN]
    expect((await list(OWNER_A, { search: 'skyddad', protectedIds })).rows).toEqual([])
    expect((await list(OWNER_A, { search: 'a-2', protectedIds })).rows.map(row => row.id)).toEqual([uid('70', 20)])
    await db.exec(`delete from public.customer_operation_tasks where id='${uid('70', 20)}'`)
  })
  it('visar bara kundens ärenden på kundkortet, lösta och öppna', async () => {
    expect((await list(OWNER_A, { customer: GONE })).counts).toEqual({ atgard: 1, pagar: 0, vantar: 0, arkiv: 1 })
  })
})

describe('bolagsärenden utan kund', () => {
  it('visas för bolaget och superadmin, men inte för ett annat bolag eller på ett kundkort', async () => {
    for (const [id, status] of [[40, 'open'], [41, 'done']] as const) {
      await db.query(`insert into public.customer_operation_tasks(id,company_id,task_type,status,title,metadata) values ($1,$2,'route_missing_contact',$3,'Bolagets uppgift','{"source":"routeDecisionEngine"}')`, [uid('70', id), A, status])
    }
    onTestFinished(async () => { await db.exec(`delete from public.customer_operation_tasks where customer_id is null`) })
    const ids = async (user: string, ask: Ask) => (await list(user, ask)).rows.map(row => row.id)
    expect(await ids(OWNER_A, {})).toContain(uid('70', 40))
    expect(await ids(OWNER_A, { tab: 'arkiv' })).toContain(uid('70', 41))
    expect(await ids(SUPER, { company: null })).toContain(uid('70', 40))
    expect(await ids(OWNER_A, { customer: ANNA })).not.toContain(uid('70', 40))
    expect(await ids(OWNER_B, { company: null })).not.toContain(uid('70', 40))
  })
})

describe('nekat byte', () => {
  it('ligger kvar som åtgärd tills bytet har anmälts igen', async () => {
    const add = (id: number, status: string, day: string) => raw(`
      insert into public.supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,incoming_supplier_name,status,failure_reason,created_at,updated_at)
      values ('${uid('72', id)}','${B}','${BO}','${SITE}','${uid('bb', 40)}','Prov','${status}','APERAK avvisade Ediel-meddelandet.','${day}','${day}')`)
    onTestFinished(async () => { await raw(`delete from public.supplier_switch_requests where company_id='${B}'`) })
    await add(20, 'rejected', '2026-12-01')
    expect((await list(OWNER_B, { company: B, type: 'byte' })).rows).toMatchObject([{ id: uid('72', 20), tab: 'atgard', status: 'rejected', message: 'APERAK avvisade Ediel-meddelandet.' }])
    await add(21, 'submitted', '2026-12-02')
    expect((await list(OWNER_B, { company: B, type: 'byte' })).counts).toEqual({ atgard: 0, pagar: 0, vantar: 1, arkiv: 1 })
  })
})

describe('nekat eller misslyckat är aldrig löst utan uppföljare', () => {
  // Varje slags begäran i alla nekade och misslyckade lägen som tabellen tillåter.
  const CASES: Array<[string, string, string, string[]]> = [
    ['supplier_switch_requests', 'incoming_supplier_name,site_id,metering_point_id', `'Prov','${SITE}','${POINT}'`, ['rejected', 'failed']],
    ['customer_info_requests', 'request_type,target_party_type,site_id', `'z01_customer_masterdata','grid_owner','${SITE}'`, ['rejected', 'failed', 'negative_aperak']],
    ['grid_owner_data_requests', 'request_scope,site_id,requested_period_start,requested_period_end', `'meter_values','${SITE}','2026-10-31','2026-11-29'`, ['failed']],
    ['grid_owner_information_requests', 'request_type,customer_site_id', `'facility_lookup','${SITE}'`, ['failed', 'timeout', 'grid_owner_rejected_request', 'negative_aperak_received', 'z02_rejected']],
  ]
  it.each(CASES.flatMap(([table, columns, values, statuses]) => statuses.map(status => [table, status, columns, values] as const)))('%s med läget %s', async (table, status, columns, values) => {
    const insert = (id: number, state: string, day: string) => raw(`
      insert into public.${table}(id,company_id,customer_id,status,created_at,updated_at,${columns}) values ('${uid('77', id)}','${B}','${BO}','${state}','${day}','${day}',${values})`)
    onTestFinished(async () => { await raw(`delete from public.${table} where company_id='${B}'`) })
    const where = async () => {
      const both = await list(OWNER_B, { company: B, sources: [table] })
      const open = await list(OWNER_B, { company: B, sources: [table], part: 'oppna' }), closed = await list(OWNER_B, { company: B, sources: [table], part: 'arkiv', tab: 'arkiv' })
      // Delad läsning ger samma svar som hela.
      expect({ ...open.counts, arkiv: closed.counts.arkiv }).toEqual(both.counts)
      return { open: open.rows.map(row => row.id), closed: closed.rows.map(row => [row.id, row.status]) }
    }
    await insert(1, status, '2026-12-01')
    expect(await where()).toEqual({ open: [uid('77', 1)], closed: [] })
    // Ett avbrutet nytt försök är ingen uppföljare.
    await insert(2, table === 'supplier_switch_requests' ? 'cancelled_before_start' : 'cancelled', '2026-12-02')
    expect((await where()).open).toEqual([uid('77', 1)])
    await insert(3, table === 'supplier_switch_requests' ? 'submitted' : 'sent', '2026-12-03')
    expect((await where())).toEqual({ open: [], closed: expect.arrayContaining([[uid('77', 1), 'replaced']]) })
  })
  // Granskarens prov: ett nytt ärende för en annan eller okänd anläggning döljer aldrig det nekade.
  const [S1, S2, P1, P2] = [uid('bb', 30), uid('bb', 31), uid('bb', 41), uid('bb', 42)]
  const PLACES: Array<[string, [string | null, string | null], [string | null, string | null], boolean]> = [
    ['annan plats och mätpunkt', [S1, P1], [S2, P2], true], ['samma plats, annan mätpunkt', [S1, P1], [S1, P2], true],
    ['gammal utan mätpunkt, ny på annan plats', [S1, null], [S2, P2], true], ['ny utan mätpunkt på annan plats', [S1, P1], [S2, null], true],
    ['ingen anläggning ifylld', [null, null], [null, null], true], ['samma plats', [S1, null], [S1, null], false], ['samma plats och mätpunkt', [S1, P1], [S1, P1], false],
  ]
  it.each([
    ['supplier_switch_requests', 'incoming_supplier_name,site_id,metering_point_id', `'P'`, 'rejected', 'submitted'],
    ['supplier_switch_requests', 'incoming_supplier_name,site_id,metering_point_id', `'P'`, 'failed', 'submitted'],
    ['customer_info_requests', 'request_type,site_id,metering_point_id', `'z01_customer_masterdata'`, 'negative_aperak', 'sent'],
    ['grid_owner_data_requests', 'request_scope,site_id,metering_point_id', `'meter_values'`, 'failed', 'sent'],
    ['grid_owner_information_requests', 'request_type,customer_site_id,metering_point_id', `'facility_lookup'`, 'z02_rejected', 'sent'],
  ])('annan anläggning: %s', async (table, columns, first, denied, next) => {
    onTestFinished(async () => { await raw(`delete from public.${table} where company_id='${B}'`) })
    const place = (values: Array<string | null>) => values.map(value => value ? `'${value}'` : 'null').join()
    for (const [name, old, fresh, stays] of PLACES) {
      // Ett byte har alltid både plats och mätpunkt.
      if (table === 'supplier_switch_requests' && [...old, ...fresh].includes(null)) continue
      await raw(`delete from public.${table} where company_id='${B}'; insert into public.${table}(id,company_id,customer_id,status,created_at,updated_at,${columns}) values
        ('${uid('77', 1)}','${B}','${BO}','${denied}','2026-12-01','2026-12-01',${first},${place(old)}),('${uid('77', 2)}','${B}','${BO}','${next}','2026-12-02','2026-12-02',${first},${place(fresh)})`)
      expect([name, (await list(OWNER_B, { company: B, sources: [table], part: 'oppna' })).rows.some(row => row.id === uid('77', 1))]).toEqual([name, stays])
    }
  }, 60_000)
  it.each(['failed', 'waiting_attention', 'syntax_rejected', 'application_rejected', 'functional_rejected'])('utskick med läget %s', async status => {
    const insert = (id: number, state: string, day: string) => raw(`
      insert into public.outbound_requests(id,company_id,customer_id,request_type,source_id,status,created_at,updated_at) values ('${uid('78', id)}','${B}','${BO}','supplier_switch','${uid('79', 1)}','${state}','${day}','${day}')`)
    onTestFinished(async () => { await raw(`delete from public.outbound_requests where company_id='${B}'`) })
    await insert(1, status, '2026-12-01')
    const read = async () => (await list(OWNER_B, { company: B, sources: ['outbound_requests'] })).rows.map(row => [row.id, row.status])
    expect(await read()).toEqual([[uid('78', 1), status.endsWith('rejected') ? 'rejected' : 'failed']])
    await insert(2, 'acknowledged', '2026-12-02')
    expect(await read()).toEqual([])
  })
  it('ett utskick som gick fel visas inte när begäran redan är löst, även när bara öppna läses', async () => {
    await raw(`
      insert into public.outbound_requests(id,company_id,customer_id,request_type,source_id,status,created_at,updated_at) values ('${uid('78', 9)}','${A}','${ANNA}','meter_values','${uid('71', 3)}','failed','2026-12-01','2026-12-01')`)
    onTestFinished(async () => { await raw(`delete from public.outbound_requests`) })
    expect((await list(OWNER_A, { part: 'oppna' })).rows.map(row => row.id)).not.toContain(uid('78', 9))
  })
  it('automatiskt steg och kundärende', async () => {
    await raw(`
      insert into public.customer_operation_jobs(id,company_id,customer_id,job_type,status,idempotency_key) values ('${uid('7a', 1)}','${B}','${BO}','supplier_switch','failed','prov');
      insert into public.customer_cases(id,company_id,customer_id,case_type,status,cancellation_status,title,source,tenant_visible) values ('${uid('7a', 2)}','${B}','${BO}','withdrawal','manual_follow_up','rejected','Ånger','admin',true)`)
    onTestFinished(async () => { await raw(`delete from public.customer_operation_jobs; delete from public.customer_cases where company_id='${B}'`) })
    expect((await list(OWNER_B, { company: B, sources: ['customer_operation_jobs', 'customer_cases'], part: 'oppna' })).counts.atgard).toBe(2)
  })
})

describe('delad läsning', () => {
  it('öppna och lösta läses var för sig med samma antal och rader som tillsammans', async () => {
    for (const user of [OWNER_A, SUPER]) for (const ask of [{}, { type: 'matvarden' }, { search: 'anna' }, { gridOwnerId: GRID }, { customer: ANNA }]) {
      const company = user === SUPER ? null : A
      const both = await list(user, { company, ...ask }), open = await list(user, { company, ...ask, part: 'oppna' })
      const archive = await list(user, { company, ...ask, part: 'arkiv', limit: 0 })
      expect(open.rows).toEqual(both.rows)
      expect(open.counts.arkiv).toBe(0)
      expect({ ...open.counts, arkiv: archive.counts.arkiv }).toEqual(both.counts)
      expect(archive.rows).toEqual([])
      expect((await list(user, { company, ...ask, tab: 'arkiv', part: 'arkiv' })).rows).toEqual((await list(user, { company, ...ask, tab: 'arkiv' })).rows)
    }
  }, 60_000)
})

describe('inkommande meddelanden', () => {
  it('visas bara för superadmin, och löses när någon har beslutat', async () => {
    const add = (id: number, company: string | null, status: string, reviewed = false) => `insert into public.ediel_inbound_cases(id,company_id,ediel_message_id,case_type,status,message_family,message_code,reviewed_by,reviewed_at)
      values ('${uid('7b', id)}',${company ? `'${company}'` : 'null'},'${uid('7c', id)}','supplier_switch_confirmation','${status}','PRODAT','Z04',${reviewed ? `'${SUPER}','2026-12-07T10:00:00Z'` : 'null,null'});`
    await raw(`${add(1, A, 'pending_review')} ${add(2, null, 'failed')} ${add(3, A, 'rejected', true)} ${add(4, A, 'rejected')} ${add(5, A, 'applied', true)} ${add(6, A, 'approved', true)}`)
    onTestFinished(async () => { await raw(`delete from public.ediel_inbound_cases`) })
    const sources = ['ediel_inbound_cases']
    for (const part of [undefined, 'oppna']) {
      const seen = await list(SUPER, { company: null, sources, part })
      expect(seen.rows.map(row => row.id).sort()).toEqual([uid('7b', 1), uid('7b', 2), uid('7b', 4)])
      expect(seen.rows.find(row => row.id === uid('7b', 1))).toMatchObject({ type: 'byte', ref: uid('7c', 1) })
      expect(seen.counts.pagar).toBe(1)
    }
    const solved = await list(SUPER, { company: null, sources, tab: 'arkiv', part: 'arkiv' })
    expect(solved.rows.map(row => [row.id, row.resolved_by, row.resolved_at])).toEqual(expect.arrayContaining([[uid('7b', 3), SUPER, '2026-12-07T10:00:00+00:00'], [uid('7b', 5), SUPER, '2026-12-07T10:00:00+00:00']]))
    expect((await list(OWNER_A, { sources })).counts).toEqual({ atgard: 0, pagar: 0, vantar: 0, arkiv: 0 })
  })
})

describe('exakt kund', () => {
  it('K-101 ger inte K-1010', async () => {
    const [one, ten] = [uid('bb', 101), uid('bb', 1010)]
    await raw(`
      insert into public.customers(id,company_id,customer_number,first_name,status) values ('${one}','${B}','K-101','Ett','active'),('${ten}','${B}','K-1010','Tio','active');
      ${task(101, B, one, 'open')} ${task(1010, B, ten, 'open')}`)
    onTestFinished(async () => { await raw(`delete from public.customer_operation_tasks where customer_id in ('${one}','${ten}'); delete from public.customers where id in ('${one}','${ten}')`) })
    expect((await list(OWNER_B, { company: B, customer: one })).rows.map(row => row.id)).toEqual([uid('70', 101)])
  })
})

describe('mätvärdenas läge', () => {
  type Days = { month: string; days: number; complete_days: number; kwh: string | null; month_done: boolean }
  const read = (user: string, company = A, customer = ANNA) => as(user, async () => (await db.query<Days>('select * from public.gridex_customer_metering_days_v1($1,$2)', [company, customer])).rows)
  it('räknar hela dagar med värden i leveransen, bara för det egna bolaget', async () => {
    const S = `at time zone 'Europe/Stockholm'`, previous = `date_trunc('month', now() ${S}) - interval '1 month'`
    onTestFinished(async () => { await raw(`delete from public.metering_values; delete from public.customer_supply_periods; delete from public.metering_points`) })
    // Leverans från den 3:e. Kvartsvärden för de fem första dagarna, men ett kvart saknas den 5:e och hela den 6:e har ett dygnsvärde.
    await raw(`
      insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id) values ('${POINT}','${A}','${ANNA}','${SITE}','735999000000000101');
      insert into public.customer_supply_periods(company_id,customer_id,metering_point_id,start_date) select '${A}','${ANNA}','${POINT}',(${previous} + interval '2 days')::date;
      insert into public.metering_values(company_id,customer_id,site_id,metering_point_id,value_kwh,read_at,period_start,period_end)
        select '${A}','${ANNA}','${SITE}','${POINT}',0.25,q,q,q + interval '15 minutes'
        from generate_series((${previous}) ${S}, (${previous} + interval '5 days') ${S} - interval '15 minutes', interval '15 minutes') q
        where q <> (${previous} + interval '4 days 12 hours') ${S};
      insert into public.metering_values(company_id,customer_id,site_id,metering_point_id,value_kwh,read_at,period_start,period_end)
        select '${A}','${ANNA}','${SITE}','${POINT}',10,q,q,(${previous} + interval '6 days') ${S} from (select (${previous} + interval '5 days') ${S} q) x`)
    const started = performance.now(), rows = await read(OWNER_A), elapsed = performance.now() - started
    const { rows: [month] } = await db.query<{ days: number; quarters: number }>(`select extract(day from date_trunc('month', now() ${S}) - interval '1 day')::int as days,
      (extract(epoch from (${previous} + interval '5 days') ${S} - (${previous} + interval '2 days') ${S}) / 900)::int as quarters`)
    const last = rows.find(row => row.month_done)!
    expect(last).toMatchObject({ days: month.days - 2, complete_days: 3 })
    expect(Number(last.kwh)).toBeCloseTo((month.quarters - 1) * 0.25 + 10)
    if (process.env.CASE_TIMING) console.log('ms dagar', Math.round(elapsed))
    expect(await read(SUPER)).toEqual(rows)
    expect(await read(OWNER_B)).toEqual([])
    expect(await read(OWNER_B, B)).toEqual([])
  })
  describe('första och sista leveransdagen', () => {
    // Samma funktion med en fast klocka, så att månader med tidsskifte kan provas.
    const SQL = readFileSync('supabase/migrations/20270120679902_customer_metering_days.sql', 'utf8')
    beforeAll(async () => { await db.exec(SQL.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION').replaceAll('now()', `current_setting('prov.nu')::timestamptz`)) })
    afterAll(async () => { await db.exec(SQL.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION')) })
    /** Leveransperiod och timvärden för hela tiden mars till oktober. Svaret: månad, leveransdagar, hela dagar, kWh. */
    async function month(now: string, columns: string, values: string) {
      onTestFinished(async () => { await raw(`delete from public.metering_values; delete from public.customer_supply_periods; delete from public.metering_points`) })
      const first = `(date_trunc('month', '${now}'::timestamptz at time zone 'Europe/Stockholm') - interval '1 month') at time zone 'Europe/Stockholm'`
      await raw(`insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id) values ('${POINT}','${A}','${ANNA}','${SITE}','735999000000000101');
        insert into public.customer_supply_periods(company_id,customer_id,metering_point_id,${columns}) values ('${A}','${ANNA}','${POINT}',${values});
        insert into public.metering_values(company_id,customer_id,site_id,metering_point_id,value_kwh,read_at,period_start,period_end)
          select '${A}','${ANNA}','${SITE}','${POINT}',1,q,q,q + interval '1 hour' from generate_series(${first}, '${now}'::timestamptz, interval '1 hour') q`)
      await db.query(`select set_config('prov.nu',$1,false)`, [now])
      return (await read(OWNER_A)).map(row => [row.month, row.days, row.complete_days, Number(row.kwh)])
    }
    const MAY = '2026-05-20T10:00:00Z'
    it('utflytt mitt i månaden: sista dagen räknas med', async () => {
      expect(await month(MAY, 'start_date,end_date,status', `'2026-01-01','2026-04-15','ended'`)).toEqual([['2026-04', 15, 15, 360]])
    })
    it('verkligt slutdatum går före planerat', async () => {
      expect(await month(MAY, 'start_date,end_date,actual_end_date,status', `'2026-01-01','2026-04-30','2026-04-10','ending'`)).toEqual([['2026-04', 10, 10, 240]])
    })
    it('market_end_at vid midnatt är första dagen utan leverans, och går före slutdatumen', async () => {
      expect(await month(MAY, 'start_date,actual_end_date,market_end_at,status', `'2026-01-01','2026-04-20','2026-04-16 00:00+01','ended'`)).toEqual([['2026-04', 15, 15, 360]])
    })
    it('market_start_at styr första dagen', async () => {
      expect(await month(MAY, 'start_date,actual_start_date,market_start_at,end_date,status', `'2026-04-01','2026-04-05','2026-04-10 00:00+01','2026-04-15','confirmed_by_grid_owner'`)).toEqual([['2026-04', 6, 6, 6 * 24 - 1]])
    })
    it('ett slut i dag eller senare räknas högst till i går', async () => {
      for (const end of ['2026-05-20', '2026-06-30']) {
        expect(await month(MAY, 'start_date,end_date,status', `'2026-05-01','${end}','active'`)).toEqual([['2026-05', 19, 19, 456]])
        await raw(`delete from public.metering_values; delete from public.customer_supply_periods; delete from public.metering_points`)
      }
    })
    // Mars har en timme mindre och oktober en timme mer.
    it.each([
      ['mars, hela månaden', '2026-04-10T10:00:00Z', `'2026-01-01','2026-03-31'`, ['2026-03', 31, 31, 31 * 24 - 1]],
      ['mars, slut på dagen för tidsskiftet', '2026-04-10T10:00:00Z', `'2026-01-01','2026-03-29'`, ['2026-03', 29, 29, 29 * 24 - 1]],
      ['oktober, hela månaden', '2026-11-10T10:00:00Z', `'2026-01-01','2026-10-31'`, ['2026-10', 31, 31, 31 * 24 + 1]],
      ['oktober, slut på dagen för tidsskiftet', '2026-11-10T10:00:00Z', `'2026-01-01','2026-10-25'`, ['2026-10', 25, 25, 25 * 24 + 1]],
    ])('%s', async (_name, now, dates, expected) => {
      expect(await month(now, 'start_date,end_date,status', `${dates},'ended'`)).toEqual([expected])
    })
    it.each([['market_end_at i mars', '2026-04-10T10:00:00Z', '2026-03-30 00:00+01', ['2026-03', 29, 29, 29 * 24 - 1]],
      ['market_end_at i oktober', '2026-11-10T10:00:00Z', '2026-10-26 00:00+01', ['2026-10', 25, 25, 25 * 24 + 1]]])('%s', async (_name, now, end, expected) => {
      expect(await month(now, 'start_date,market_end_at,status', `'2026-01-01','${end}','ended'`)).toEqual([expected])
    })
    it('marknadstid vid midnatt normaltid på sommaren: start den 1 juli ger hela juli', async () => {
      // 00:00+01 är klockan 01 svensk sommartid. Timmen före hör till förra leverantören.
      const july = await month('2026-08-10T10:00:00Z', 'start_date,market_start_at,end_date,status', `'2026-07-01','2026-07-01 00:00+01','2026-07-31','active'`)
      expect(july).toEqual([['2026-07', 31, 31, 31 * 24 - 1]])
      // Samma svar när det bara finns värden från leveransens första ögonblick.
      await raw(`delete from public.metering_values where period_start < '2026-07-01 00:00+01'`)
      expect((await read(OWNER_A)).map(row => [row.month, row.days, row.complete_days])).toEqual([['2026-07', 31, 31]])
      await raw(`delete from public.metering_values where period_start = '2026-07-01 00:00+01'`)
      expect((await read(OWNER_A)).map(row => [row.month, row.days, row.complete_days])).toEqual([['2026-07', 31, 30]])
    })
    it.each([
      ['2026-08-10T10:00:00Z', `'2026-07-01','2026-06-30 22:00Z','2026-07-31','active'`, ['2026-07', 31, 31, 31 * 24]],
      ['2026-07-10T10:00:00Z', `'2026-06-11','2026-06-10 22:00Z','2026-06-30','active'`, ['2026-06', 20, 20, 20 * 24]],
    ])('start vid svensk midnatt på sommaren (22:00 UTC) ger dagen efter som första dag', async (now, values, expected) => {
      expect(await month(now, 'start_date,market_start_at,end_date,status', values)).toEqual([expected])
    })
    it('slut den 1 juli vid midnatt normaltid ger hela juni och ingen rad för juli', async () => {
      expect(await month('2026-07-10T10:00:00Z', 'start_date,market_end_at,status', `'2026-01-01','2026-07-01 00:00+01','ended'`)).toEqual([['2026-06', 30, 30, 720]])
    })
    it.each(['cancelled', 'pending', 'draft'])('en period med läget %s är ingen leverans', async status => {
      expect(await month(MAY, 'start_date,status', `'2026-04-01','${status}'`)).toEqual([])
    })
  })
})

describe('arkivet', () => {
  it('hittar inte på tid eller person för gamla lösta ärenden', async () => {
    const { rows } = await list(OWNER_A, { tab: 'arkiv' })
    const byId = new Map(rows.map(row => [row.id, row]))
    expect(byId.get(uid('71', 3))).toMatchObject({ resolved_at: '2026-12-03T10:00:00+00:00', resolved_by: null, recorded: false })
    expect(byId.get(uid('71', 4))).toMatchObject({ resolved_at: null, resolved_by: null, recorded: false })
    expect(byId.get(uid('70', 3))).toMatchObject({ resolved_at: null, recorded: false })
  })
  it('flyttar ett löst ärende till arkivet med tid och den som löste det', async () => {
    await db.exec(task(30, A, ANNA, 'open'))
    await as(OWNER_A, () => db.query(`update public.customer_operation_tasks set status='completed' where id=$1`, [uid('70', 30)]))
    const row = (await list(OWNER_A, { tab: 'arkiv' })).rows.find(item => item.id === uid('70', 30))
    expect(row).toMatchObject({ resolved_by: OWNER_A, recorded: true })
    expect(Math.abs(Date.parse(row!.resolved_at!) - Date.now())).toBeLessThan(3_600_000)
  })
  it('tar personen ur ändringen när servern skriver, och gissar inte när ingen anges', async () => {
    await db.exec(task(31, A, ANNA, 'open') + task(32, A, ANNA, 'open') + `update public.customer_operation_tasks set updated_by='${OWNER_A}' where id='${uid('70', 32)}';`)
    await as(null, () => db.query(`update public.customer_operation_tasks set status='done', updated_by=$2 where id=$1`, [uid('70', 31), OWNER_A]))
    await as(null, () => db.query(`update public.customer_operation_tasks set status='done' where id=$1`, [uid('70', 32)]))
    const rows = new Map((await list(OWNER_A, { tab: 'arkiv' })).rows.map(row => [row.id, row]))
    expect(rows.get(uid('70', 31))).toMatchObject({ resolved_by: OWNER_A, recorded: true })
    expect(rows.get(uid('70', 32))).toMatchObject({ resolved_by: null, last_editor: OWNER_A, recorded: true })
  })
  it('lämnar arkivet när ärendet öppnas igen', async () => {
    await as(null, () => db.query(`update public.customer_operation_tasks set status='open' where id=$1`, [uid('70', 31)]))
    expect((await list(OWNER_A)).rows.find(row => row.id === uid('70', 31))).toMatchObject({ tab: 'atgard', resolved_at: null, resolved_by: null })
  })
  it('använder inte ett gammalt namn när ärendet öppnas och löses igen', async () => {
    await raw(`insert into public.customer_blockers(id,company_id,customer_id,blocker_type,status,title) values ('${uid('b0', 1)}','${A}','${ANNA}','x','open','x')`)
    const set = (status: string, by: string | null) => as(null, () => db.query('update public.customer_blockers set status=$2, resolved_by=coalesce($3,resolved_by) where id=$1', [uid('b0', 1), status, by]))
    const receipt = async () => (await db.query<{ resolved_by: string | null }>('select resolved_by from gridex_case_overview.resolutions where source_id=$1', [uid('b0', 1)])).rows[0].resolved_by
    await set('resolved', OWNER_A)
    expect(await receipt()).toBe(OWNER_A)
    await set('open', null)
    await set('resolved', null)
    expect(await receipt()).toBeNull()
  })
  it('kvittot för en skyddad kunds ärende syns inte för den som inte får se ärendet', async () => {
    const [secret, open] = [uid('70', 41), uid('70', 42)]
    const receipts = () => as(OWNER_A, async () => (await db.query<{ source_id: string }>(
      'select source_id from gridex_case_overview.resolutions where source_id=any($1) order by 1', [[secret, open]])).rows.map(row => row.source_id))
    await raw(task(41, A, HIDDEN, 'open') + task(42, A, ANNA, 'open'))
    await as(null, () => db.query(`update public.customer_operation_tasks set status='done' where id=any($1)`, [[secret, open]]))
    expect(await receipts()).toEqual([secret, open])
    await raw(`insert into public.customer_protected_identities(company_id,customer_id,evidence_reference,evidence_date,registered_by)
      values ('${A}','${HIDDEN}','U-1','2026-12-01','${SUPER}')`)
    try {
      expect(await receipts()).toEqual([open])
      expect((await list(OWNER_A, { tab: 'arkiv' })).rows.map(row => row.id)).not.toContain(secret)
    } finally { await raw(`delete from public.customer_protected_identities where customer_id='${HIDDEN}'; delete from public.customer_operation_tasks where id in ('${secret}','${open}')`) }
  })
  it('en skyddad kunds ärende märks inte på räknare, nätägare, sökning eller filter', async () => {
    const other = uid('dd', 2), site = uid('aa', 31), ids = [45, 46].map(id => uid('70', id))
    const looks: Ask[] = [{}, { tab: 'arkiv' }, { part: 'oppna' }, { part: 'arkiv', tab: 'arkiv' }, { customer: HIDDEN }, { customer: HIDDEN, tab: 'arkiv' },
      { search: 'A-2' }, { search: 'A-2', tab: 'arkiv' }, { search: 'Skyddad' }, { search: '735999000000000202' }, { gridOwnerId: other }, { gridOwnerId: other, tab: 'arkiv' }, { type: 'anlaggning' },
      { tab: 'arkiv', from: '2026-01-01', to: '2099-01-01' }]
    const all = async () => { const answers: Answer[] = []; for (const look of looks) answers.push(await list(OWNER_A, look)); return answers }
    const before = await all()
    await raw(`insert into public.grid_owners(id,name,owner_code) values ('${other}','Annat nät','ANNAT');
      insert into public.customer_sites(id,company_id,customer_id,grid_owner_id,facility_id) values ('${site}','${A}','${HIDDEN}','${other}','735999000000000202');`
      + task(45, A, HIDDEN, 'open') + task(46, A, HIDDEN, 'open') + `update public.customer_operation_tasks set site_id='${site}' where id in ('${ids.join("','")}')`)
    await as(null, () => db.query(`update public.customer_operation_tasks set status='done' where id=$1`, [ids[1]]))
    try {
      // Motprov: utan skydd ändras varje fråga som ska träffa kunden.
      const visible = await all()
      expect(visible[0].counts).toMatchObject({ atgard: before[0].counts.atgard + 1, arkiv: before[0].counts.arkiv + 1 })
      expect(visible[0].gridOwners).toContain(other)
      expect([visible[4], visible[5], visible[10], visible[11]].map(answer => answer.rows.length)).toEqual([1, 1, 1, 1])
      await raw(`insert into public.customer_protected_identities(company_id,customer_id,evidence_reference,evidence_date,registered_by)
        values ('${A}','${HIDDEN}','U-1','2026-12-01','${SUPER}')`)
      expect(await all()).toEqual(before)
    } finally {
      await raw(`delete from public.customer_protected_identities where customer_id='${HIDDEN}'; delete from public.customer_operation_tasks where id in ('${ids.join("','")}');
        delete from public.customer_sites where id='${site}'; delete from public.grid_owners where id='${other}'`)
    }
  }, 60_000)
  describe('hinder, vars tabell bara servern läser', () => {
    const [plain, secret] = [uid('b0', 11), uid('b0', 12)]
    // Så lämnar källan i appen raderna: med tabellens egna uppgifter, som kan vara gamla.
    const extra = [[plain, ANNA], [secret, HIDDEN]].map(([id, customerId]) => ({ source: 'customer_blockers', id, companyId: A, customerId, type: 'anlaggning', tab: 'arkiv',
      status: 'Klar', title: 'Hinder', createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-02T00:00:00Z', resolvedAt: null, resolvedBy: OWNER_A }))
    const seen = async (user: string, company: string | null = A) => new Map(((await list(user, { company, tab: 'arkiv', extra }))?.rows ?? []).map(row => [row.id, row]))
    const direct = (user: string) => as(user, async () => (await db.query<{ source_id: string }>(
      `select source_id from gridex_case_overview.resolutions where source='customer_blockers' and source_id=any($1) order by 1`, [[plain, secret]])).rows.map(row => row.source_id))
    const set = (status: string, by: string | null) => as(null, () => db.query('update public.customer_blockers set status=$2, resolved_by=coalesce($3,resolved_by) where id=any($1)', [[plain, secret], status, by]))
    const protect = () => raw(`insert into public.customer_protected_identities(company_id,customer_id,evidence_reference,evidence_date,registered_by) values ('${A}','${HIDDEN}','U-1','2026-12-01','${SUPER}')`)
    beforeAll(async () => {
      await raw([[plain, ANNA], [secret, HIDDEN]].map(([id, customer]) =>
        `insert into public.customer_blockers(id,company_id,customer_id,blocker_type,status,title) values ('${id}','${A}','${customer}','missing_facility_id','open','Hinder');`).join(''))
      await set('resolved', OWNER_A)
    })
    afterAll(() => raw(`delete from public.customer_protected_identities where customer_id='${HIDDEN}'; delete from public.customer_blockers where id in ('${plain}','${secret}');
      delete from gridex_case_overview.resolutions where source_id in ('${plain}','${secret}')`))

    it.each([['ägaren', OWNER_A], ['superadmin', SUPER]])('%s ser vem som löste det och när, även efter återöppning', async (_, user) => {
      await raw(`update public.customer_blockers set status='open',resolved_by=null where id in ('${plain}','${secret}')`)
      await set('resolved', OWNER_A)
      const first = (await seen(user)).get(plain)
      expect(first).toMatchObject({ recorded: true, resolved_by: OWNER_A })
      expect(Math.abs(Date.now() - Date.parse(first!.resolved_at!))).toBeLessThan(60_000)
      await set('open', null)
      await set('resolved', null)
      const again = (await seen(user)).get(plain)
      expect(again).toMatchObject({ recorded: true, resolved_by: null })
      expect(Date.parse(again!.resolved_at!)).toBeGreaterThan(Date.parse(first!.resolved_at!))
    })
    it('en skyddad kunds hinder ger varken rad eller kvitto, och ett annat bolag ser inget', async () => {
      expect(await direct(OWNER_A)).toEqual([plain, secret])
      await protect()
      try {
        expect(await direct(OWNER_A)).toEqual([plain])
        expect([...(await seen(OWNER_A)).keys()]).toContain(plain)
        expect([...(await seen(OWNER_A)).keys()]).not.toContain(secret)
        // Efter en sammanslagning hör hindret till den skyddade kunden, även om kvittot är äldre.
        const move = (customer: string) => as(null, () => db.query('update public.customer_blockers set customer_id=$2 where id=$1', [plain, customer]))
        await move(HIDDEN)
        expect(await direct(OWNER_A)).toEqual([])
        await move(ANNA)
        expect(await direct(OWNER_A)).toEqual([plain])
        expect(await direct(OWNER_B)).toEqual([])
        expect((await seen(OWNER_B)).size).toBe(0)
        expect([...(await seen(OWNER_B, B)).keys()].filter(id => [plain, secret].includes(id))).toEqual([])
      } finally { await raw(`delete from public.customer_protected_identities where customer_id='${HIDDEN}'`) }
    })
    it('hindertabellen är fortfarande stängd för inloggade', async () => {
      for (const user of [OWNER_A, SUPER]) expect(await as(user, async () => (await db.query('select id from public.customer_blockers')).rows)).toEqual([])
    })
    it('ett kvitto från en okänd källa är stängt även för superadmin', async () => {
      await raw(`insert into gridex_case_overview.resolutions(source,source_id,company_id,resolved_at) values ('okand','${uid('b0', 98)}','${A}',now())`)
      try {
        for (const user of [OWNER_A, SUPER]) expect(await as(user, async () => (await db.query(`select 1 from gridex_case_overview.resolutions where source='okand'`)).rows)).toEqual([])
      } finally { await raw(`delete from gridex_case_overview.resolutions where source='okand'`) }
    })
    it('många lösta hinder läses på rimlig tid', async () => {
      await raw(`insert into public.customer_blockers(id,company_id,customer_id,blocker_type,status,title) select ('b1000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${A}','${ANNA}','x','resolved','x' from generate_series(1,2000) n;
        insert into gridex_case_overview.resolutions(source,source_id,company_id,resolved_at,customer_id) select 'customer_blockers',id,company_id,now(),customer_id from public.customer_blockers where id::text like 'b1000000%'`)
      await protect()
      try {
        const start = performance.now()
        expect(await as(OWNER_A, async () => (await db.query(`select 1 from gridex_case_overview.resolutions where source_id::text like 'b1000000%'`)).rows.length)).toBe(2000)
        console.info('2000 kvitton', Math.round(performance.now() - start), 'ms')
        expect(performance.now() - start).toBeLessThan(5_000)
      } finally {
        await raw(`delete from public.customer_protected_identities where customer_id='${HIDDEN}'; delete from public.customer_blockers where id::text like 'b1000000%'; delete from gridex_case_overview.resolutions where source_id::text like 'b1000000%'`)
      }
    }, 60_000)
  })
  it('ett ärende utan kund på en skyddad kunds anläggning syns varken i listan eller som kvitto', async () => {
    const site = uid('aa', 32), [open, done] = [uid('70', 47), uid('70', 48)]
    await raw(`insert into public.customer_sites(id,company_id,customer_id,facility_id) values ('${site}','${A}','${HIDDEN}','735999000000000303');`
      + [open, done].map(id => `insert into public.customer_operation_tasks(id,company_id,site_id,task_type,status,title,metadata)
        values ('${id}','${A}','${site}','ediel_answer_review','open','Utan kund','{"createdBy":"ediel_answer_review","edielMessageId":"${id}"}');`).join(''))
    await as(null, () => db.query(`update public.customer_operation_tasks set status='done' where id=$1`, [done]))
    const look = async () => {
      const [work, archive] = [await list(OWNER_A), await list(OWNER_A, { tab: 'arkiv' })]
      const receipt = await as(OWNER_A, async () => (await db.query('select 1 from gridex_case_overview.resolutions where source_id=$1', [done])).rows.length)
      return [work.rows.some(row => row.id === open), archive.rows.some(row => row.id === done), receipt, work.counts.atgard, work.counts.arkiv]
    }
    try {
      const [, , , openCount, doneCount] = await look() as number[]
      expect((await look()).slice(0, 3)).toEqual([true, true, 1])
      await raw(`insert into public.customer_protected_identities(company_id,customer_id,evidence_reference,evidence_date,registered_by) values ('${A}','${HIDDEN}','U-1','2026-12-01','${SUPER}')`)
      expect(await look()).toEqual([false, false, 0, openCount - 1, doneCount - 1])
    } finally {
      await raw(`delete from public.customer_protected_identities where customer_id='${HIDDEN}'; delete from public.customer_operation_tasks where id in ('${open}','${done}'); delete from public.customer_sites where id='${site}'`)
    }
  }, 30_000)
  it('slutfakturan lyfts fram så många dagar före sista dagen som appen anger', async () => {
    await raw(task(43, A, ANNA, 'open') + task(44, A, ANNA, 'open') + `update public.customer_operation_tasks set task_type='final_invoice_pending',priority='high',
      due_at=now()+case id when '${uid('70', 43)}' then interval '6 days' else interval '8 days' end where id in ('${uid('70', 43)}','${uid('70', 44)}')`)
    const priorities = async (days: number) => {
      const rows = (await list(OWNER_A, { finalInvoiceWarnDays: days })).rows as Array<Row & { priority: string }>
      return [43, 44].map(id => rows.find(row => row.id === uid('70', id))?.priority)
    }
    try {
      expect(await priorities(FINAL_INVOICE_WARN_DAYS)).toEqual(['critical', 'high'])
      expect(await priorities(9)).toEqual(['critical', 'critical'])
    } finally { await raw(`delete from public.customer_operation_tasks where id in ('${uid('70', 43)}','${uid('70', 44)}')`) }
  })
  it('kvittot kan inte skrivas eller läsas över bolagsgränsen', async () => {
    await expect(as(OWNER_A, () => db.query('delete from gridex_case_overview.resolutions'))).rejects.toMatchObject({ code: '42501' })
    expect(await as(OWNER_B, async () => (await db.query('select * from gridex_case_overview.resolutions')).rows)).toEqual([])
  })
})

describe('registrerade ärendekällor', () => {
  const extra = (more: object) => ({ source: 'natagarmejl', id: 'm-1', companyId: A, customerId: ANNA, type: 'matvarden', tab: 'vantar', status: 'sent',
    title: 'Mejl till nätägaren', createdAt: '2026-12-06T08:00:00Z', updatedAt: '2026-12-06T08:00:00Z', ...more })
  it('räknar, filtrerar och ersätter raden som ärendet handlar om', async () => {
    const answer = await list(OWNER_A, { tab: 'vantar', type: 'matvarden', extra: [extra({ replaces: [`grid_owner_data_requests:${uid('71', 2)}`] })] })
    expect(answer.rows.map(row => row.id)).toEqual(['m-1', uid('71', 1)])
    expect(answer.counts).toMatchObject({ atgard: 0, vantar: 2 })
  })
  it('släpper aldrig in ett annat bolags rad eller kund', async () => {
    const foreign = [extra({ companyId: B, customerId: BO }), extra({ id: 'm-2', customerId: BO })]
    expect((await list(OWNER_A, { tab: 'vantar', type: 'matvarden', extra: foreign })).rows.map(row => row.id)).toEqual([uid('71', 1)])
  })
})

describe('typen', () => {
  it.each([['route_missing_contact', 'ovrigt'], ['contact_customer', 'kundkontakt'], ['contact_grid_owner', 'anlaggning'], ['invoice_lines_mismatch', 'faktura'], ['missing_facility_id', 'anlaggning']])('%s är %s, lika i databasen och i appen', async (kind, type) => {
    expect((await db.query<{ type: string }>('select gridex_case_overview.type_v1($1) as type', [kind])).rows[0].type).toBe(type)
    expect(blockerType(kind)).toBe(type)
  })
})

describe('indelningen följer arbetskön', () => {
  const tab = async (status: string | null, source = '') => (await db.query<{ tab: string }>('select gridex_case_overview.tab_v1($1,$2) as tab', [source, status])).rows[0].tab
  it('visar allt som arbetskön kräver åtgärd för, och ett okänt läge', async () => {
    for (const status of [...OPERATION_ACTION_STATUSES, 'framtida_lage', null]) expect([status, await tab(status)]).toEqual([status, 'atgard'])
    // Arbetskön slutar visa ett nekat ärende. Sidan Ärenden arkiverar det inte: ett nej är inte löst.
    for (const status of OPERATION_TERMINAL_STATUSES) expect([status, await tab(status)]).toEqual([status, status === 'rejected' ? 'atgard' : 'arkiv'])
  })
  it('väntar eller pågår bara när arbetskön säger att ingen åtgärd behövs', async () => {
    const { rows } = await db.query<{ status: string }>(`select distinct m[1] as status from pg_constraint k, regexp_matches(pg_get_constraintdef(k.oid), '''([a-z0-9_]+)''::text', 'g') m
      where k.conname ~ '^(customer_info_requests|grid_owner_information_requests|grid_owner_data_requests|supplier_switch_requests|customer_operation_tasks)_status_check$'`)
    expect(rows.length).toBeGreaterThan(40)
    const known: string[] = []
    for (const { status } of rows) {
      const value = await tab(status)
      if ((value === 'atgard') !== isOperationActionRequired({ status })) known.push(status)
    }
    // Arbetskön läser aldrig dessa lägen: uppgiften är klar, eller bytet avbryts just nu.
    expect(known.sort()).toEqual(['cancellation_requested', 'cancellation_sent', 'cancelled_before_start', 'done', 'rejected'])
  })
})

it('visar beslutet en gång i rätt bolag och svenskt kalenderdygn, även med en ofarlig anmärkning', async () => {
  const src = uid('fe', 1), ack = uid('fe', 2)
  await raw(`insert into public.ediel_messages(id,company_id,direction,message_family,message_code,environment,test_flag,status,related_message_id,source_operation_id,ack_outcome,created_at)
    values ('${src}','${A}','inbound','PRODAT','Z04','production',0,'validated',null,null,null,'2027-01-01 22:59Z'),
      ('${ack}','${A}','outbound','APERAK','APERAK','production',0,'draft','${src}','ediel_ack:${src}:APERAK:message','negative','2027-01-01 23:01Z');
    insert into public.ediel_message_events(company_id,ediel_message_id,event_type,payload)
      select '${A}','${src}','validated','{"erc":"40","ftx":"105","createdAckMessageIds":["${ack}"]}' from generate_series(1,2);
    insert into public.ediel_outbox(company_id,ediel_message_id,lock_key,environment,status) values ('${A}','${ack}','automatic-case','production','queued')`)
  const filter = { sources: ['automatiskt_nej'], tab: 'arkiv', part: 'arkiv', type: 'automatiskt_nej', from: '2027-01-02', to: '2027-01-02' }
  const answer = await list(OWNER_A, filter)
  expect(answer.counts.arkiv).toBe(1)
  expect(answer.rows[0]).toMatchObject({ id: ack, title: 'Anläggningen är okänd för bolaget', tab: 'arkiv', status: 'done' })
  expect((await list(OWNER_A, { ...filter, limit: 0 })).counts.arkiv).toBe(1)
  expect((await list(OWNER_B, { ...filter, company: null })).counts.arkiv).toBe(0)
  expect((await list(OWNER_A, { ...filter, from: '2027-01-01', to: '2027-01-01' })).counts.arkiv).toBe(0)
  const direct = (user: string) => as(user, async () =>
    (await db.query('select * from gridex_case_overview.automatic_refusal_v1($1,$2)', [A, ack])).rows)
  expect(await direct(OWNER_A)).toHaveLength(1)
  expect(await direct(OWNER_B)).toEqual([])
  await raw(`insert into public.customer_protected_identities(company_id,customer_id,evidence_reference,evidence_date,registered_by)
    values ('${A}','${HIDDEN}','U-1','2026-12-01','${SUPER}')`)
  try {
    for (const id of [src, ack]) {
      await raw(`update public.ediel_messages set customer_id='${HIDDEN}' where id='${id}'`)
      expect(await direct(OWNER_A)).toEqual([])
      expect((await list(OWNER_A, { ...filter, limit: 0 })).counts.arkiv).toBe(0)
      await raw(`update public.ediel_messages set customer_id=null where id='${id}'`)
    }
  } finally { await raw(`delete from public.customer_protected_identities where customer_id='${HIDDEN}'`) }
  await raw(`update public.ediel_messages set status='draft', raw_payload='ERC+40::260''FTX+AAO++103::260''' where id='${ack}';
    delete from public.ediel_message_events where ediel_message_id='${src}';
    update public.ediel_outbox set status='prepared' where ediel_message_id='${ack}'`)
  expect((await list(OWNER_A, filter)).rows[0].title).toBe('Meddelandet har redan tagits emot')
  await raw(`insert into public.ediel_answer_choices(company_id,message_id,line_no,choice,reason,chosen_by)
    values ('${A}','${src}',1,'refuse','point_unknown','${OWNER_A}')`)
  expect((await list(OWNER_A, filter)).counts.arkiv).toBe(0)
  await raw(`update public.ediel_messages set source_operation_id='ediel_duplicate103:${ack}' where id='${ack}'`)
  expect((await list(OWNER_A, filter)).counts.arkiv).toBe(1)
  await raw(`delete from public.ediel_answer_choices where message_id='${src}';
    update public.ediel_outbox set status='failed' where ediel_message_id='${ack}'`)
  expect((await list(OWNER_A, filter)).counts.arkiv).toBe(0)
  await raw(`delete from public.ediel_outbox where ediel_message_id='${ack}'`)
  expect((await list(OWNER_A, filter)).counts.arkiv).toBe(0)
})

it('länkar till egna kunder, även den unika möjliga kunden för en okopplad inläsning', async () => {
  const request = uid('fa', 10)
  await raw(`insert into public.tenant_customer_sync_requests(id,company_id,status,customer_number)
    values ('${request}','${A}','pending_review','A-1'),('${uid('fb', 11)}','${B}','pending_review','A-1')`)
  await db.exec('begin')
  try {
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: SUPER, role: 'authenticated', aal: 'aal2', session_id: SUPER })])
    const result = await db.query<{ gaps: { customerIds: string[]; imports: { id: string; candidate: string }[] } }>(
      'select gridex_ediel_answers.customer_gaps_v1($1) gaps', [A])
    expect(result.rows[0].gaps.customerIds).toContain(ANNA)
    expect(result.rows[0].gaps.customerIds).not.toContain(BO)
    expect(result.rows[0].gaps.imports).toMatchObject([{ id: request, candidate: ANNA }])
  } finally { await db.exec('rollback') }
})
