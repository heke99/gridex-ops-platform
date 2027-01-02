/// <reference types="vite/client" />
// r4456: 19.3. Verkliga serverkomponenter, lokala roller, syntetisk läslast.
import { AsyncLocalStorage } from 'node:async_hooks'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { applyForwardMigration } from './helpers/forwardMigration'
import type { Transaction } from '@electric-sql/pglite'

let dashboard: unknown
const errors: string[] = []
const elapsed = new Map<string, number>()
let statements = 0
const stack = createNativeRestStack()
const deskContext = new AsyncLocalStorage<{ cookies: typeof stack.cookieStore; seen: Set<string>; queries: Set<string> }>()
let connections = 0, peakConnections = 0
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => deskContext.getStore()?.cookies ?? stack.cookieStore }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const actor = '19300000-0000-4000-8000-000000000001'
const staff = '19300000-0000-4000-8000-000000000002'
let company: string, customer: string

beforeAll(async () => {
  await stack.start(async db => {
    await applyForwardMigration(db, '20270120593001_admin_page_reads')
    await applyForwardMigration(db, '20270120657001_production_invoice_offset')
    await applyForwardMigration(db, '20270120680706_z04_response_cases')
    await applyForwardMigration(db, '20270120680711_invoice_review_inputs')
    await applyForwardMigration(db, '20270120680712_case_overview_classification')
    await applyForwardMigration(db, '20270120680713_import_progress_read')
    await db.exec(addProductionConstraints())
    await db.exec(`
      grant select on public.company_dashboard_summary_v to authenticated, service_role;
      grant execute on function public.gridex_admin_dashboard_summary(uuid) to authenticated, service_role;
      insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
        where t.tgname='e035_process_after_write' on conflict do nothing;
      insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing;
      set session_replication_role=replica;
      create function pg_temp.fixture_id(text) returns uuid language sql immutable as $$
        select overlay(overlay(md5($1) placing '4' from 13 for 1) placing '8' from 17 for 1)::uuid $$;
      insert into auth.users(id,email_confirmed_at) values ('${staff}',now());
      insert into user_profiles(id,user_status) values ('${staff}','active');
      insert into auth.users(id,email_confirmed_at) values ('${actor}',now());
      insert into user_profiles(id,user_status) values ('${actor}','active');
      insert into admin_users(user_id,role,is_active) values ('${actor}','platform_admin',true);
      create temporary table firms as select n,pg_temp.fixture_id('bolag'||n)::uuid company from generate_series(1,21) n;
      insert into companies(id,name,status,lifecycle_status,is_active)
        select company,'Bolag '||n,'active','active',true from firms;
      insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
        select company,'${staff}','admin','active',true,now() from firms where n=1;
      insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
        select company,'${actor}','admin','active',true,now() from firms where n=1;
      insert into permissions(key,name,is_active) select k,k,true from unnest(array['customers.read','billing_underlay.read','metering.read','contracts.read','poa.read','communication.read']) k on conflict do nothing;
      insert into roles(id,key,name,scope) values(pg_temp.fixture_id('staff')::uuid,'staff_test','Test','company');
      insert into role_permissions(role_id,role_key,permission_id,permission_key)
        select pg_temp.fixture_id('staff')::uuid,'staff_test',p.id,p.key from permissions p
        where p.key in ('customers.read','billing_underlay.read','metering.read','contracts.read','poa.read','communication.read');
      insert into user_roles(user_id,company_id,role,role_id)
        select '${staff}',company,'staff_test',pg_temp.fixture_id('staff')::uuid from firms where n=1;
      insert into user_roles(user_id,company_id,role,role_id)
        select '${actor}',company,'staff_test',pg_temp.fixture_id('staff')::uuid from firms where n=1;
      create temporary table load_rows as
        select n,company,i,pg_temp.fixture_id('kund'||n||':'||i)::uuid customer,pg_temp.fixture_id('plats'||n||':'||i)::uuid site,
          pg_temp.fixture_id('punkt'||n||':'||i)::uuid point,pg_temp.fixture_id('avtal'||n||':'||i)::uuid contract,
          pg_temp.fixture_id('avrakning'||n||':'||i)::uuid bill,pg_temp.fixture_id('rad'||n||':'||i)::uuid item,
          '2026-11-01'::timestamptz + interval '1 minute' * i + interval '1 second' * n created
        from firms cross join lateral generate_series(1,case when n=1 then 5000 else 250 end) i;
      insert into customers(id,company_id,customer_number,customer_type,full_name,first_name,last_name,status,created_at)
        select customer,company,'TEST-'||n||'-'||i,'private','Kund '||i,'Kund',i::text,'active',created from load_rows;
      insert into customer_sites(id,customer_id,company_id,created_at)
        select site,customer,company,created from load_rows;
      insert into metering_points(id,site_id,company_id,customer_id,metering_point_id,created_at)
        select point,site,company,customer,'735999'||lpad((n*10000+i)::text,12,'0'),created from load_rows;
      insert into customer_operation_tasks(company_id,customer_id,site_id,metering_point_id,task_type,title,status,created_at)
        select company,customer,site,point,case when i%2=0 then 'power_of_attorney_missing' else 'metering_point_missing' end,
          'Uppgift '||i,case when i%5=0 then 'blocked' else 'open' end,created from load_rows;
      insert into powers_of_attorney(company_id,customer_id,site_id,status,created_at)
        select company,customer,site,'signed',created from load_rows;
      insert into ediel_messages(company_id,customer_id,direction,message_family,message_code,created_at)
        select company,customer,'outbound','PRODAT','Z03',created from load_rows;
      insert into customer_contracts(id,company_id,customer_id,site_id,metering_point_id,created_at)
        select contract,company,customer,site,point,created from load_rows;
      insert into billing_underlays(id,company_id,customer_id,metering_point_id,contract_id,underlay_year,underlay_month,status,total_kwh,created_at)
        select bill,company,customer,point,contract,2026,11,'validated',123,created from load_rows;
      insert into invoice_export_items(id,company_id,customer_id,export_run_id,billing_underlay_id,created_at)
        select item,company,customer,pg_temp.fixture_id('run'||n)::uuid,bill,created from load_rows;
      insert into customer_invoices(company_id,customer_id,invoice_export_item_id,invoice_reference,partner_invoice_reference,created_at)
        select company,customer,item,'TEST-'||n||'-'||i,'PROV-'||n||'-'||i,created from load_rows;
      set session_replication_role=origin;
      analyze customers,customer_sites,metering_points,customer_operation_tasks,powers_of_attorney,
        ediel_messages,customer_contracts,billing_underlays,invoice_export_items,customer_invoices;
    `)
    // Mät körning och avkodning av varje faktisk sidfråga i PGlite. Cookie,
    // transaktionsstart, klientkö, SET, rendering och underkomponenter ingår inte.
    const transact = db.transaction.bind(db)
    db.transaction = <T>(callback: (tx: Transaction) => Promise<T>) => transact(async tx => {
      const execute = tx.query.bind(tx)
      tx.query = async <R>(...[sql, params, options]: Parameters<Transaction['query']>) => {
        if (sql.startsWith('select set_config')) return execute<R>(sql, params, options)
        const key = sql.match(/public[.]"?([a-z0-9_]+)/i)?.[1] ?? sql.slice(0, 58)
        deskContext.getStore()?.queries.add(key)
        const start = performance.now()
        try {
          const result = await execute<R>(sql, params, options)
          if (key === 'gridex_admin_dashboard_summary') dashboard = JSON.parse((result.rows[0] as { body: string }).body)
          return result
        } catch (e) {
          errors.push(key + ':' + String(e).slice(0, 100))
          throw e
        } finally {
          elapsed.set(key, (elapsed.get(key) ?? 0) + performance.now() - start)
          statements++
        }
      }
      peakConnections = Math.max(peakConnections, ++connections)
      try { return await callback(tx) } finally { connections-- }
    })
    const sample = await db.query<{ company: string; customer: string }>('select company,customer from load_rows where n=1 and i=5000')
    company = sample.rows[0].company
    customer = sample.rows[0].customer
  })

}, 180000)
afterAll(() => stack.stop())

const props = () => ({ searchParams: Promise.resolve({}), params: Promise.resolve({ id: customer }) })
const pages = {
  messages: async () => (await import('@/app/admin/ediel/messages/page')).default(props()),
  olderMessages: async () => (await import('@/app/admin/ediel/messages/page')).default({
    searchParams: Promise.resolve({before: '2026-11-04T00:00:00Z', beforeId: actor}),
  }),
  list: async () => (await import('@/app/admin/customers/page')).default(props()),
  card: async () => (await import('@/app/admin/customers/[id]/page')).default(props()),
  tasks: async () => (await import('@/app/admin/operations/tasks/page')).default(props()),
  billing: async () => (await import('@/app/admin/billing/page')).default({ searchParams: Promise.resolve({ month: '2026-11' }) }),
  dashboard: async () => (await import('@/app/admin/page')).default(),
}

if (process.env.GRIDEX_SCREEN_OPERATORS === '1') it('tio handläggare med var sin session och 5000 kunder', async () => {
  const { renderToReadableStream } = await import('react-dom/server')
  const { createElement } = await import('react')
  const { AppRouterContext } = await import('next/dist/shared/lib/app-router-context.shared-runtime')
  const db = stack.db()
  await db.exec(`
    set session_replication_role=replica;
    create temporary table desk_users as
      select pg_temp.fixture_id('desk-'||i)::uuid as staff_id,customer,company,i from load_rows where n=1 and i>4990;
    insert into auth.users(id,email_confirmed_at) select staff_id,now() from desk_users;
    insert into user_profiles(id,user_status) select staff_id,'active' from desk_users;
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
      select company,staff_id,'admin','active',true,now() from desk_users;
    insert into user_roles(user_id,company_id,role,role_id)
      select staff_id,company,'staff_test',pg_temp.fixture_id('staff') from desk_users;
    insert into metering_values(company_id,customer_id,site_id,metering_point_id,read_at,period_start,period_end,value_kwh)
      select company,customer,site,point,created,created,created + interval '15 minutes',1.25 from load_rows;
    set session_replication_role=origin;
    analyze metering_values;
  `)
  for (const table of ['customers', 'customer_operation_tasks', 'metering_values', 'customer_invoices']) {
    expect((await db.query('select count(*)::int as n from ' + table + ' where company_id=$1', [company])).rows).toEqual([{ n: 5000 }])
  }
  const people = (await db.query<{ staff_id: string; customer: string; i: number }>('select * from desk_users order by i')).rows
  const desks = people.map(person => {
    const session = createNativeRestStack()
    session.signIn(person.staff_id, company)
    return { ...person, cookies: session.cookieStore, seen: new Set<string>(), queries: new Set<string>() }
  })
  expect(new Set(people.map(person => person.staff_id)).size).toBe(10)
  const list = (await import('@/app/admin/customers/page')).default
  const card = (await import('@/app/admin/customers/[id]/page')).default
  const cases = (await import('@/app/admin/arenden/page')).default
  const billing = (await import('@/app/admin/billing/page')).default
  const standardInput = () => ({ searchParams: Promise.resolve({ month: '2026-11', q: '' }) })
  const screens = [
    ['kundlista', () => list(standardInput()), 'customers'],
    ['kundkort', (id: string) => card({ ...props(), params: Promise.resolve({ id }) }), 'customers'],
    ['ärenden', () => cases(standardInput()), 'gridex_case_overview_v1'],
    ['fakturor', () => billing(standardInput()), 'invoice_export_files'],
  ] as const
  const original = globalThis.fetch
  globalThis.fetch = async (...args) => {
    const result = await original(...args)
    const input = args[0]
    const path = new URL(input instanceof Request ? input.url : String(input)).pathname
    if (path === '/auth/v1/user') {
      const current = await result.clone().json()
      deskContext.getStore()?.seen.add(current.id)
    }
    return result
  }
  try {
    for (const [screen, render, source] of screens) {
      errors.length = stack.calls.length = stack.unsupported.length = 0
      statements = peakConnections = 0
      const times = await Promise.all(desks.map(desk => deskContext.run(desk, async () => {
        desk.seen.clear()
        desk.queries.clear()
        const router = { push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), bfcacheId: desk.staff_id }
        const start = performance.now()
        const element = createElement(AppRouterContext.Provider, { value: router }, await render(desk.customer))
        const stream = await renderToReadableStream(element, { onError: () => { errors.push('render') } })
        const html = await new Response(stream).text()
        const ms = Math.ceil(performance.now() - start)
        expect.soft([...desk.seen]).toEqual([desk.staff_id])
        expect.soft(desk.queries.has(source), screen).toBe(true)
        expect.soft(html.includes('kunde inte läsas')).toBe(false)
        expect.soft(/TEST-(?:[2-9]|1\d|2[01])-/.test(html)).toBe(false)
        if (screen === 'kundkort') expect.soft(html.includes('TEST-1-' + desk.i)).toBe(true)
        if (screen === 'fakturor') {
          expect.soft(html.match(/TEST-1-\d+/g)?.length).toBe(50)
          expect.soft(html.replaceAll('<!-- -->', '').includes('Sida 1 av 100')).toBe(true)
        }
        return ms
      })))
      console.log('DESK93', JSON.stringify({ screen, times, peakConnections, statements }))
      if (process.env.GRIDEX_SCREEN_BUDGET === '1' && (screen === 'fakturor' || screen === 'ärenden')) {
        expect.soft(Math.max(...times), screen).toBeLessThan(2000)
      }
      if (screen === 'fakturor') {
        // Varje handläggare hämtar sin sida och sina filer. Samma månadsdata
        // hämtas en gång under de överlappande läsningarna.
        const reads = stack.calls.filter(call => call.path === 'rpc/gridex_invoice_review_inputs_v1')
        expect.soft(reads).toHaveLength(6)
        expect.soft(reads.every(call => call.role === 'service_role' && call.sql.includes(company))).toBe(true)
        const decisions = stack.calls.filter(call => call.path === 'rpc/gridex_read_billing_ediel_blocker_sources_v1')
        for (const desk of desks) {
          expect.soft(decisions.filter(call => call.sql.includes(desk.staff_id) && call.sql.includes(company))).toHaveLength(1)
        }
      }
      expect.soft(stack.unsupported).toEqual([])
      expect.soft(errors).toEqual([])
      expect.soft(peakConnections).toBeGreaterThan(1)
      expect.soft(peakConnections).toBeLessThanOrEqual(60)
    }
    // Utanför tidtagningen jämförs hela resultatet med den tidigare läsningen.
    // Testa även godkännande, borttaget underlag, belopp, omförsök och fel.
    await db.exec(`
      set session_replication_role=replica;
      update invoice_export_items e set metadata='{"approval":{"status":"approved"}}',amount_inc_vat=189.50
        from load_rows r where r.n=1 and r.i=1 and r.item=e.id;
      update invoice_export_items e set status='failed' from load_rows r where r.n=1 and r.i=2 and r.item=e.id;
      update billing_underlays u set billing_block_reason='billing_underlay_replaced'
        from load_rows r where r.n=1 and r.i=3 and r.bill=u.id;
      insert into invoice_export_items(company_id,customer_id,export_run_id,billing_underlay_id,created_at,status,environment)
        select company,customer,pg_temp.fixture_id('run'||n)::uuid,bill,created+interval '1 minute',
          case when i=4 then 'cancelled' else 'pending' end,'production'
        from load_rows where n=1 and i in (4,5);
      set session_replication_role=origin;
    `)
    const { listInvoiceReviewRows } = await import('@/lib/billing/invoiceReviewData')
    const scope = { companyId: company, billingMonth: '2026-11', activePath: { provider: 'capway_aptic', environment: 'test' } } as const
    const before = await listInvoiceReviewRows(scope)
    const after = await listInvoiceReviewRows(scope, 'overview')
    expect(after).toHaveLength(4999)
    expect(after).toEqual(before)
    expect(after.some(row => row.hasApprovedCalculation)).toBe(true)
    expect(after.some(row => row.competingDrafts?.length === 1)).toBe(true)
    expect(after.some(row => row.status === 'failed')).toBe(true)
    expect(stack.unsupported).toEqual([])
    expect(errors).toEqual([])
    expect((await db.query('select deadlocks from pg_stat_database where datname=current_database()')).rows).toEqual([{ deadlocks: 0 }])
  } finally { globalThis.fetch = original }
}, 240000)

if (process.env.GRIDEX_SCREEN_TIMES === '1') it('5000 kunder med ärenden, mätvärden och fakturor', async () => {
  const { renderToReadableStream } = await import('react-dom/server')
  const db = stack.db()
  stack.signIn(staff, company)
  await db.exec(`
    set session_replication_role=replica;
    insert into metering_values(company_id,customer_id,site_id,metering_point_id,read_at,period_start,period_end,value_kwh)
      select company,customer,site,point,created,created,created + interval '15 minutes',1.25 from load_rows;
    set session_replication_role=origin;
    analyze metering_values;
  `)
  for (const table of ['customers', 'customer_operation_tasks', 'metering_values', 'customer_invoices']) {
    const { rows } = await db.query('select count(*)::int as n from ' + table + ' where company_id=$1', [company])
    expect(rows).toEqual([{ n: 5000 }])
  }

  // Load the modules outside the timer. Measure the server request from guard
  // through the last byte of HTML, including asynchronous child components.
  const screens = [
    ['kundlista', (await import('@/app/admin/customers/page')).default, 'customers'],
    ['ärenden', (await import('@/app/admin/arenden/page')).default, 'rpc/gridex_case_overview_v1'],
    ['mätvärden', (await import('@/app/admin/metering/page')).default, 'metering_values_list_readable_v1'],
    ['fakturor', (await import('@/app/admin/billing/page')).default, 'rpc/gridex_invoice_review_inputs_v1'],
  ] as const
  for (const [screen, render, source] of screens) {
    for (let trial = 1; trial <= 3; trial++) {
      errors.length = stack.calls.length = stack.unsupported.length = 0
      elapsed.clear()
      statements = 0
      const input = { searchParams: Promise.resolve({ month: '2026-11', q: '' }) }
      const start = performance.now()
      const stream = await renderToReadableStream(await render(input), { onError: () => { errors.push('render') } })
      const html = await new Response(stream).text()
      const ms = Math.ceil(performance.now() - start)
      console.log('Skärm', screen, trial, ms, statements, html.length,
        [...elapsed].sort((a,b) => b[1]-a[1]).slice(0,3).map(([k,v]) => [k,Math.round(v)]))
      expect.soft(ms, screen).toBeLessThanOrEqual(2000)
      expect.soft(stack.calls.some(call => call.path === source), source).toBe(true)
      expect.soft(stack.unsupported).toEqual([])
      expect.soft(errors).toEqual([])
      expect.soft(html.includes('kunde inte läsas')).toBe(false)
      if (screen === 'fakturor') {
        expect.soft(html.includes('invoice_page=2#fakturaunderlag')).toBe(true)
        expect.soft(html.replaceAll('<!-- -->', '').includes('Sida 1 av 100')).toBe(true)
        expect.soft(html.match(/TEST-1-\d+/g)?.length).toBe(50)
        expect.soft(/TEST-(?:[2-9]|1\d|2[01])-/.test(html)).toBe(false)
      }
    }
  }
}, 180000)

it.each(Object.entries(pages))('%s', async (name, page) => {
  const messages = name === 'messages' || name === 'olderMessages'
  stack.signIn(messages ? actor : staff, company)
  for (let trial = 0; trial < 3; trial++) {
    errors.length = 0
    elapsed.clear()
    statements = 0
    dashboard = undefined
    stack.calls.length = 0
    stack.unsupported.length = 0
    try {
      expect(await page()).toBeTruthy()
      expect(stack.unsupported).toEqual([])
      expect(errors).toEqual([])
      if (name === 'dashboard') {
        expect(dashboard).toEqual([expect.objectContaining({ company_id: company, customers_total: 5000, open_tasks: 4000, customers_action_required: 5000 })])
      }
      if (name === 'tasks') {
        for (const [table, column] of [['customer_sites', 'id'], ['powers_of_attorney', 'customer_id']]) {
          const calls = stack.calls.filter(call => call.path === table)
          expect(calls.length).toBeGreaterThan(0)
          for (const call of calls) {
            expect(call.role).toBe('authenticated')
            expect(call.query).toContain('company_id=eq.' + company)
            expect(call.query).toContain(column + '=in.(')
          }
        }
      }
      if (messages) {
        expect(stack.calls.filter(call => call.path === 'rpc/gridex_message_list_status_v1')).toHaveLength(name === 'messages' ? 2 : 5)
        expect(elapsed.has('ediel_read_business_ack_status_v1')).toBe(false)
      }
      if (name === 'billing') expect(elapsed.has('gridex_invoice_review_inputs_v1')).toBe(true)
      if (name === 'card' || name === 'list') expect(elapsed.has('customers')).toBe(true)
    } finally {
      console.log('SQL', name, statements, Math.round([...elapsed.values()].reduce((a, b) => a + b, 0)),
        [...elapsed].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => k + ':' + Math.round(v)).join(' '))
    }
  }
}, 180000)

it('behåller individuell prövning med och utan valt bolag i 21 bolag', async () => {
  const { readBusinessAckStatus, readMessageListStatuses } = await import('@/lib/ediel/inbound/businessAckReadModel')
  const rows = (await stack.db().query<{ id: string; company_id: string }>(
    'select distinct on (company_id) id, company_id from ediel_messages order by company_id, created_at desc'
  )).rows
  expect(rows).toHaveLength(21)
  const own = rows.find(row => row.company_id === company)!
  const ids = rows.map(row => row.id)
  const original = await readBusinessAckStatus({ sourceMessageId: own.id, actorUserId: staff, companyId: company })
  for (const [actorUserId, companyId] of [[staff, null], [actor, company]] as const) {
    const results = await readMessageListStatuses({ actorUserId, companyId, sourceMessageIds: ids })
    expect(results.size).toBe(21)
    expect(results.get(own.id)).toEqual(original)
    for (const row of rows.filter(r => r.id !== own.id)) {
      expect(results.get(row.id)).toEqual({ messages: [], heldOriginalIds: [], holdReason: 'unavailable' })
    }
  }
  await stack.db().exec(`update user_profiles set user_status='disabled' where id='${staff}'`)
  try {
    const changed = await readMessageListStatuses({ actorUserId: staff, companyId: company, sourceMessageIds: [own.id] })
    expect(changed.get(own.id)).toEqual({ messages: [], heldOriginalIds: [], holdReason: 'unavailable' })
  } finally {
    await stack.db().exec(`update user_profiles set user_status='active' where id='${staff}'`)
  }
}, 30000)

if (process.env.GRIDEX_MOBILE_CHECK === '1') it('375 px och tangentbord', async () => {
  const { mobileCheck } = await import('./helpers/mobileCheck')
  stack.signIn(staff, company)
  const { renderToReadableStream } = await import('react-dom/server')
  const { createElement } = await import('react')
  const { AppRouterContext } = await import('next/dist/shared/lib/app-router-context.shared-runtime')
  const router = { push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), bfcacheId: 'card' }
  const card = createElement(AppRouterContext.Provider, { value: router }, await pages.card())
  await mobileCheck(await new Response(await renderToReadableStream(card)).text())
}, 60_000)

if (process.env.GRIDEX_FILTER_CHECK === '1') it('Kundkortets filter och Ärenden på mobil och dator', async () => {
  const { checkCaseFilters } = await import('./helpers/caseFilterBrowser')
  const grid = '19300000-0000-4000-8000-000000000092'
  const card = await import('@/app/admin/customers/[id]/page')
  const cases = await import('@/app/admin/arenden/page')
  stack.signIn(staff, company)
  await stack.db().exec(`
    set session_replication_role=replica;
    insert into grid_owners(id,name,owner_code) values ('${grid}','Provnät','PROV');
    update customer_sites set grid_owner_id='${grid}',facility_id='735999000000015000' where customer_id='${customer}';
    insert into customer_operation_tasks(company_id,customer_id,site_id,metering_point_id,task_type,title,status,created_at,updated_at)
      select company,customer,site,point,'missing_metering_values','Kontrollera mätserie '||k,'open','2026-11-06','2026-11-07'
      from load_rows cross join generate_series(1,21) k where n=1 and i=5000;
    insert into customer_supply_periods(company_id,customer_id,metering_point_id,start_date)
      select company,customer,point,'2026-01-01' from load_rows where n=1 and i=5000;
    insert into metering_values(company_id,customer_id,site_id,metering_point_id,read_at,period_start,period_end,value_kwh)
      select company,customer,site,point,created,created,created + interval '15 minutes',2.50 from load_rows
      where customer <> '${customer}';
    insert into metering_values(company_id,customer_id,site_id,metering_point_id,read_at,period_start,period_end,value_kwh)
      select company,customer,site,point,q,q,q + interval '15 minutes',1.25
      from load_rows cross join generate_series('2026-11-06'::timestamptz,'2026-11-06 12:00',interval '15 minutes') q
      where n=1 and i=5000;
    set session_replication_role=origin;
  `)
  errors.length = stack.unsupported.length = 0
  await checkCaseFilters(customer, grid, async (isCard, query) => {
    const searchParams = Promise.resolve(query)
    return isCard ? card.default({ ...props(), searchParams }) : cases.default({ searchParams })
  })
  expect(stack.unsupported).toEqual([])
  expect(errors).toEqual([])
}, 180_000)

// Opt-in because missing route fixtures, access denials and unsupported REST
// operations must remain visible failures, never fast successful responses.
if (process.env.GRIDEX_ALL_ADMIN_TIMES === '1') it('mäter varje adminsida med svåra rådata', async () => {
  const { difficultPortfolio } = await import('./helpers/difficultPortfolio')
  const { gridOwners, customers } = difficultPortfolio()
  const db = stack.db()
  const { createElement } = await import('react')
  const { renderToReadableStream } = await import('react-dom/server')
  const { AppRouterContext } = await import('next/dist/shared/lib/app-router-context.shared-runtime')
  const { ADMIN_PATH_ACCESS } = await import('@/lib/admin/adminPathAccess')
  const { getEdielTgtTestCases } = await import('@/lib/ediel/testing/tgtRegistry')
  const { adminRouteSamples } = await import('./helpers/adminRouteSamples')
  const { canOpenAdminHref } = await import('@/lib/admin/hrefAccess')
  const staffScope = {permissions:['customers.read','billing_underlay.read','metering.read','contracts.read','poa.read','communication.read']}
  const screens = import.meta.glob('../app/admin/**/page.tsx')
  expect(Object.keys(screens)).toContain('../app/admin/page.tsx')
  // Only persist legal database keys. Invalid external identifiers and
  // duplicate customer numbers are exercised before storage in the import test.
  await db.transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    await tx.query(`insert into grid_owners(id,name,owner_code)
      select (r->>'id')::uuid,coalesce(nullif(r->>'name',''),'Saknas'),'T'||lpad(n::text,3,'0')
      from jsonb_array_elements($1::jsonb) with ordinality as owners(r,n)`,[JSON.stringify(gridOwners)])
    await tx.query(`update customers c set full_name=r->>'name', created_at=(r->>'created')::date
      from load_rows f join jsonb_array_elements($1::jsonb) r on (r->>'sequence')::int=f.i
      where c.id=f.customer and f.n=1`,[JSON.stringify(customers)])
    await tx.query(`update customer_sites s set grid_owner_id=(r->>'owner')::uuid
      from load_rows f join jsonb_array_elements($1::jsonb) r on (r->>'sequence')::int=f.i
      where s.id=f.site and f.n=1`,[JSON.stringify(customers)])
    await tx.exec(`insert into metering_values(company_id,customer_id,site_id,metering_point_id,read_at,period_start,period_end,value_kwh)
      select company,customer,site,point,created,created,created + interval '15 minutes',1.25
      from load_rows where n=1 and not exists(select 1 from metering_values m where m.company_id=load_rows.company and m.customer_id=load_rows.customer)`)
  })
  const sample = (await db.query<{contract:string;bill:string;message:string;invoice:string}>(`
    select f.contract,f.bill,m.id as message,v.invoice_export_item_id as invoice from load_rows f
    join ediel_messages m on m.customer_id=f.customer join customer_invoices v on v.customer_id=f.customer and v.invoice_export_item_id=f.item
    where f.n=1 and f.i=5000`)).rows[0]
  const fixtures = await adminRouteSamples(db,company,customer,actor)
  const ids: Record<string,string> = {
    'ediel/system-tests/cases/[id]':getEdielTgtTestCases()[0].testCaseCode,
    'billing/invoices/[id]':sample.invoice, 'billing/underlays/[id]':sample.bill,
    'companies/[id]':company, 'companies/[id]/users':company, 'customers/[id]':customer,
    'customers/[id]/contracts/[contractId]/signature':customer,'ediel/messages/[id]':sample.message,
    'messages/[id]':sample.message,'users/[id]':staff,'network-owners/[id]/contact-channels':gridOwners[5].id,
  }
  for (const [file, load] of Object.entries(screens).sort(([a],[b])=>a.localeCompare(b))) {
    const route = file.slice('../app/admin/'.length).replace(/\/?page\.tsx$/,'')
    const path = route ? '/admin/'+route : '/admin'
    const rule = ADMIN_PATH_ACCESS[path]
    if (rule?.kind === 'redirect') {
      // A redirect is a navigation check, never a successful page time.
      let target: string | undefined
      try {
        const { default: redirectPage } = await load() as {default: (input:ReturnType<typeof props>)=>unknown}
        await redirectPage(props())
      } catch (error) {
        const digest = (error as {digest?:string})?.digest
        if (digest?.startsWith('NEXT_REDIRECT;')) target = digest.split(';')[2]
      }
      console.log('gridex_admin_redirect',{route, correct:target===rule.to})
      expect.soft(target,route).toBe(rule.to)
      continue
    }
    const values: Record<string,string> = {
      id:ids[route],companyId:company,contractId:sample.contract,edielMessageId:sample.message,
      testCaseCode:'L1',...fixtures[route],
    }
    const missing = [...route.matchAll(/\[(\w+)\]/g)].some(([,key])=>!values[key])
    if (missing) {
      console.log('gridex_admin_render',{route,state:'missing_fixture',ms:null})
      expect.soft(missing,route).toBe(false)
      continue
    }
    const platform = !canOpenAdminHref(staffScope,path)
    stack.signIn(platform ? actor : staff, company)
    errors.length = stack.calls.length = stack.unsupported.length = 0
    elapsed.clear()
    statements = 0
    let state = 'module_error', ms: number | null = null
    try {
      const {default: Page} = await load() as {default: React.ComponentType<{params:Promise<Record<string,string>>;searchParams:Promise<{month:string}>}>}
      const router = { push:vi.fn(), back:vi.fn(), forward:vi.fn(), refresh:vi.fn(), replace:vi.fn(), prefetch:vi.fn(), bfcacheId:'test' }
      const params = Object.fromEntries([...route.matchAll(/\[(\w+)\]/g)].map(([,key])=>[key,values[key]]))
      const input = {params:Promise.resolve(params),searchParams:Promise.resolve({month:'2026-11',company})}
      const start = performance.now()
      state = 'render_error'
      const tree = createElement(AppRouterContext.Provider,{value:router},createElement(Page,input))
      const stream = await renderToReadableStream(tree,{onError:()=>{errors.push('render')}})
      const html = await new Response(stream).text()
      ms = Math.ceil(performance.now()-start)
      state = stack.unsupported.length ? 'unsupported' : errors.length || !html.trim() ||
        /kunde inte läsas|saknar behörighet|åtkomst nekad|NEXT_REDIRECT|NEXT_NOT_FOUND|Ange felkod (?:GX|GRIDEX)-/i.test(html)
        ? 'incomplete' : ms > 2000 ? 'slow' : 'ok'
    } catch { /* Do not print exception data. Continue through the entire tree. */ }
    const slowest = [...elapsed].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([k,v])=>[k,Math.round(v)])
    console.log('gridex_admin_render', {route, role:platform ? 'platform' : 'staff', state, ms, statements, slowest})
    expect.soft(state,route || '/admin').toBe('ok')
  }
}, 1_800_000)
