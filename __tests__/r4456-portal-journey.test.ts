// r4456: NY.53, NY.57, G2-ANGERFUNKTION
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { applyForwardMigration } from './helpers/forwardMigration'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CLIENT_A, CLIENT_B, GRIDEX, createNewBusinessDatabase, seed, uid } from './helpers/newBusinessGateDatabase'
import { applyProductionOffset } from './helpers/productionOffsetMigrations'
import { loadRetentionCatalogs } from './helpers/registeredSupplyBasisFixture'
import { getPortalOverviewData } from '@/lib/customer-portal/db'
import Portal from '@/app/portal/page'
import Contracts from '@/app/portal/avtal/page'
import Sites from '@/app/portal/anlaggningar/page'
import Invoices from '@/app/portal/fakturor/page'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, user: '' }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: io.user } } }) } }) }))
vi.mock('@/lib/supabase/service', async () => {
  const client = (await import('./helpers/pgliteServiceClient')).pgliteServiceClient(() => io.db)
  return { supabaseService: {
    from(table: string) {
      const query = client.from(table)
      return Object.assign(query, { overrideTypes: () => query })
    },
    async rpc(name: string, args: Record<string, unknown>, options?: { count: string }) {
      const result = await client.rpc(name, args)
      if (options?.count === 'exact' && Array.isArray(result.data)) result.count = result.data.length
      return result
    },
  } }
})

const companies = [CLIENT_A, CLIENT_B, GRIDEX].map((company, n) => {
  const key = (i: number) => uid(300 + 50 * n + i)
  return {
    company, n, user: key(1), customer: key(2), site: key(3), point: key(4), contract: key(5), event: key(6),
    name: `Provbolag${n}`, receipt: `ANGER-0000000${n}`, start: 10 + n, stop: 20 + n,
  }
})

beforeAll(async () => {
  io.db = await createNewBusinessDatabase()
  await applyProductionOffset(io.db)
  await applyForwardMigration(io.db, '20270120680511_contract_notice_days')
  await loadRetentionCatalogs(io.db)
  await seed(io.db, `insert into gridex_correction_process.epochs(table_name)
    select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    join pg_proc p on p.oid=t.tgfoid join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='gridex_correction_process' on conflict do nothing`)
  for (const { company, user, customer, site, name, n, receipt, contract, start } of companies) {
    await seed(io.db, `
      insert into customer_legal_records(company_id,customer_id,contract_id,kind,occurred_on,legal_basis,details)
        values ('${company}','${customer}','${contract}','withdrawal_request','2026-03-${start}','prov',
          jsonb_build_object('receiptReference','${receipt}','withinDeadline',true));
      update companies set name='${name}', support_email='kontakt${n}@example.invalid' where id='${company}';
      insert into customers(id,company_id,full_name,customer_number,status)
        values ('${customer}','${company}','Kund${n}','K${n}','active');
      insert into customer_portal_accounts(company_id,user_id,customer_id,match_method,status,is_active,role)
        values ('${company}','${user}','${customer}','manual','active',true,'owner');
      insert into customer_sites(id,company_id,customer_id,street,status) values ('${site}','${company}','${customer}','Provgatan ${n}','active');
    `)
  }
}, 240_000)
afterAll(async () => { await io.db?.close() })

describe.each(companies)('$name', ({ company, user, customer, site, point, contract, name, n, start, stop, receipt, event }) => {
  const other = companies[(n + 1) % companies.length]
  const overview = async () => renderToStaticMarkup(await Portal({}))
  const contracts = async (params: Record<string, string> = {}) => renderToStaticMarkup(await Contracts({ searchParams: Promise.resolve(params) }))

  it('skiljer en koppling till kundkontot från en mottagen ansökan', async () => {
    io.user = user
    const before = await overview()
    expect.soft(before).not.toContain('Ansökan är mottagen')
    await seed(io.db, `insert into website_customer_applications(company_id,customer_id,external_customer_id,status)
      values ('${company}','${customer}','Prov${n}','received')`)
    const html = await overview()
    expect(html).toContain('Ansökan är mottagen')
    expect(html).toContain(name)
    expect(html).not.toContain(other.name)
  })

  it('håller mätpunkter och fullmakt för annan anläggning utanför kundens pågående byte', async () => {
    io.user = user
    await seed(io.db, `
      insert into metering_points(id,company_id,customer_id,site_id,metering_point_id) values
        ('${point}','${company}','${customer}','${site}','73599900000000001${n}'),
        ('${uid(700+n)}','${other.company}','${other.customer}','${site}','73599900000000002${n}'),
        ('${uid(710+n)}','${company}','${other.customer}','${site}','73599900000000003${n}');
      insert into supplier_switch_requests(company_id,customer_id,site_id,metering_point_id,incoming_supplier_name,status)
        values ('${company}','${customer}','${site}','${point}','${name}','queued');
      insert into powers_of_attorney(company_id,customer_id,site_id,status,signed_at)
        values ('${company}','${customer}','${other.site}','signed',now());
    `)
    expect.soft((await getPortalOverviewData()).meteringPoints.map(p => p.id)).toEqual([point])
    const html = await overview()
    expect.soft(html).toContain('Bytet av elavtal förbereds')
    expect.soft(html).not.toContain('Vi behandlar din fullmakt')
    await seed(io.db, `update powers_of_attorney set site_id='${site}' where company_id='${company}' and customer_id='${customer}'`)
    expect(await overview()).toContain('Vi behandlar din fullmakt')
  })

  it('visar avtalet, utflytt och kundens egen ångerbekräftelse med kontakt för uppsägning', async () => {
    io.user = user
    await seed(io.db, `
      insert into customer_contracts(id,company_id,customer_id,site_id,contract_name,contract_type,status,starts_at,withdrawal_deadline_at)
        values ('${contract}','${company}','${customer}','${site}','Avtal${n}','variable','active','2026-03-${start}','2026-03-28');
    `)
    const html = await contracts({ anger: 'mottagen', kvitto: receipt })
    expect(html).toContain(`Avtal${n}`)
    expect(html).toContain(`Provgatan ${n}`)
    expect(html).toContain('Ångerrätt till och med 2026-03-30')
    expect(html).toContain(receipt)
    expect.soft(html).toContain('säga upp')
    expect.soft(html).toContain(`mailto:kontakt${n}@example.invalid`)
    expect(await contracts({ anger: 'mottagen', kvitto: other.receipt })).not.toContain(other.receipt)
    const move = renderToStaticMarkup(await Sites())
    expect(move).toContain(`name="expected_company_id" value="${company}"`)
    expect(move).toContain(`name="site_id" value="${site}"`)
    expect(move).not.toContain(other.site)
    expect(await contracts({ site_id: other.site })).not.toContain(`Avtal${n}`)
  })

  it('visar verifierad uppsägning och begränsar första fakturaperioden till leveransen', async () => {
    io.user = user
    await seed(io.db, `
      insert into customer_supply_periods(company_id,customer_id,metering_point_id,start_date,end_date,status)
        values ('${company}','${customer}','${point}','2026-03-${start}','2026-03-${stop}','active');
      insert into customer_contracts(id,company_id,customer_id,site_id,contract_name,contract_type,status,starts_at)
        values ('${contract}','${company}','${customer}','${site}','Avtal${n}','variable','active','2026-03-${start}') on conflict do nothing;
      update customer_contracts set termination_notice_date='2026-03-${start}',ended_at='2026-03-${stop}' where id='${contract}';
      insert into customer_contract_events(id,company_id,customer_id,customer_contract_id,event_type,happened_at)
        values ('${event}','${company}','${customer}','${contract}','termination_notice_received','2026-03-${start} 12:00Z');
      insert into gridex_contract_notice_receipts.receipts(event_id,company_id,customer_id,contract_id,notice_received_on,planned_contract_end_on,stored_ended_at)
        values ('${event}','${company}','${customer}','${contract}','2026-03-${start}','2026-03-${stop}','2026-03-${stop}');
    `)
    const html = await contracts()
    expect(html).toContain(`Uppsägning mottagen 2026-03-${start}`)
    expect(html).toContain(`Planerat avtalsavslut 2026-03-${stop}`)
    expect(html).not.toContain(`Uppsägning mottagen 2026-03-${other.start}`)
    const invoice = renderToStaticMarkup(await Invoices())
    expect(invoice).toContain(`${start} mars 2026 – ${stop} mars 2026`)
    expect(invoice).not.toContain(other.name)
  })
})
