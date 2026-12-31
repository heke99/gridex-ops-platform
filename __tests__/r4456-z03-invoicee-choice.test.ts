// r4456: NY.41
// Handläggarens val av fakturamottagare på ärendets sida. Formuläret körs mot hela databasen i PGlite med
// handläggarens egen roll, så att radskydd, bolagsgräns och logg är de riktiga. Inget sänds.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { A, B, createRegisteredSupplyDatabase } from './helpers/registeredSupplyBasisFixture'

const io = vi.hoisted(() => ({ user: '', company: '', permissions: ['switching.write'] as string[], service: null as unknown, client: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => (io.service as (table: string) => unknown)(table) } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => io.client }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async (required: string[]) => {
  if (!required.every(key => io.permissions.includes(key))) throw Error('Saknar behörighet')
  return { userId: io.user, companyId: io.company, isPlatformAdmin: false, permissions: io.permissions }
} }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: async (companyId: string, guard: { companyId: string }) => { if (companyId !== guard.companyId) throw Error('Fel bolag'); return companyId } }))

import { saveZ03InvoiceeAction } from '@/app/admin/operations/switches/[id]/invoicee-actions'
import Z03InvoiceePanel, { readZ03InvoiceeForSwitch } from '@/components/admin/operations/Z03InvoiceePanel'
import { readZ03InvoiceeChoice } from '@/lib/ediel/production/z03InvoiceeChoice'
import { listSupplierSwitchEventsByRequestIds } from '@/lib/operations/db'

const id = (n: number) => `26900000-0000-4000-8000-${String(n).padStart(12, '0')}`
const MINE = id(1), THEIRS = id(2)
let db: PGlite
beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  // Plattformens egen rättighet. Den finns inte i schemafångsten.
  await db.exec('grant usage on schema auth to authenticated')
}, 300_000)
afterAll(async () => { await db?.close() })

/** Kör en fråga med vald roll och backar bara det egna steget vid fel. */
async function as(role: 'authenticated' | 'service_role', sql: string, params: unknown[]) {
  await db.exec('savepoint step')
  try {
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role, sub: io.user, aud: 'authenticated' })])
    await db.exec(`set local role ${role}`)
    const { rows } = await db.query(sql, params)
    await db.exec('reset role; release savepoint step')
    return { data: rows as Record<string, unknown>[], error: null }
  } catch (error) {
    await db.exec('rollback to savepoint step; reset role')
    return { data: [], error: error as Error }
  }
}
/** Den del av databasklienten som valet använder. */
const table = (role: 'authenticated' | 'service_role') => (name: string) => {
  const where: string[] = [], params: unknown[] = [], order: string[] = []
  let insert: Record<string, unknown> | null = null
  const one = async () => {
    const result = insert
      ? await as(role, `insert into public.${name}(${Object.keys(insert).join(', ')}) values (${Object.keys(insert).map((_, n) => `$${n + 1}`).join(', ')}) returning *`, Object.values(insert).map(value => value && typeof value === 'object' ? JSON.stringify(value) : value))
      : await as(role, `select * from public.${name} where ${where.join(' and ')} ${order.length ? `order by ${order.join(', ')}` : ''} limit 1`, params)
    return { data: result.data[0] ?? null, error: result.error }
  }
  const query = {
    select: () => query, returns: () => query, limit: () => query,
    insert: (row: Record<string, unknown>) => { insert = row; return query },
    eq: (key: string, value: unknown) => { params.push(value); where.push(`${key} = $${params.length}`); return query },
    or: (text: string) => { where.push(`(${text.split(',').map(term => { const [column, operator, ...rest] = term.split('.'); params.push(rest.join('.')); return `${column} ${operator} $${params.length}` }).join(' or ')})`); return query },
    is: (key: string) => { where.push(`${key} is null`); return query },
    order: (key: string, options: { ascending: boolean }) => { order.push(`${key} ${options.ascending ? 'asc' : 'desc'}`); return query },
    maybeSingle: one, single: one,
  }
  return query
}

beforeEach(async () => {
  // Schemafångsten stänger av radskyddet i sin egen session.
  await db.exec('begin; set local row_security = on')
  await db.exec('set local session_replication_role = replica')
  for (const [request, t] of [[MINE, A], [THEIRS, B]] as const) await db.query(`insert into public.supplier_switch_requests(id, company_id, customer_id, site_id, metering_point_id, customer_contract_id, contract_id, request_type, incoming_supplier_name, status) values ($1, $2, $3, $4, $5, $6, $6, 'switch', 'Syntetisk leverantör', 'draft')`, [request, t.company, t.customer, t.site, t.point, t.contract])
  await db.exec('set local session_replication_role = origin')
  io.user = A.registrar; io.company = A.company; io.permissions = ['switching.write']
  io.service = table('service_role')
  io.client = { from: table('authenticated'), auth: { getUser: async () => ({ data: { user: { id: io.user } } }) } }
})
afterEach(async () => { await db.exec('rollback') })

const other = { kind: 'other', name: 'Annan Betalare AB', id_type: 'SE1', payer_id: '556036-2138', street: 'Valgatan 5', postal_code: '543 21', city: 'Valstad', country: 'se', basis: 'Kundens mejl 1 mars' }
const save = (changes: Record<string, string> = {}, request = MINE) => {
  const form = new FormData()
  for (const [key, value] of Object.entries({ switch_request_id: request, ...other, ...changes })) form.set(key, value)
  return saveZ03InvoiceeAction(null, form)
}
const read = (contractId = A.contract) => readZ03InvoiceeChoice({ companyId: A.company, switchRequestId: MINE, contractId })
const events = async () => (await db.query<Record<string, unknown>>(`select * from public.supplier_switch_events where event_type = 'z03_invoicee_selected' order by created_at, id`)).rows

describe('spara valet', () => {
  it('sparar mottagarens eget namn, id och adress, med vem, bolag och logg', async () => {
    const contract = (await db.query(`select to_jsonb(c) c from public.customer_contracts c where id = $1`, [A.contract])).rows
    expect(await save()).toEqual({ saved: true })
    expect((await read())?.choice).toEqual({ kind: 'other', name: 'Annan Betalare AB', idType: 'SE1', id: '5560362138', street: 'Valgatan 5', postalCode: '54321', city: 'Valstad', country: 'SE' })
    const [event] = await events()
    expect(event).toMatchObject({ company_id: A.company, switch_request_id: MINE, created_by: A.registrar })
    // Texten som visas i tidslinjen har inga personuppgifter.
    expect(event.message).toBe('Fakturamottagare i anmälan: en annan person eller ett annat företag än kunden.')
    expect((await db.query<{ n: number }>(`select count(*)::int n from public.audit_logs where entity_id = $1::text`, [event.id])).rows[0].n).toBeGreaterThan(0)
    // Avtalet är orört.
    expect((await db.query(`select to_jsonb(c) c from public.customer_contracts c where id = $1`, [A.contract])).rows).toEqual(contract)
  })

  it.each([
    [{ kind: 'customer' }, { kind: 'customer' }],
    [{ kind: 'address' }, { kind: 'address', street: 'Valgatan 5', postalCode: '54321', city: 'Valstad', country: 'SE' }],
    [{ id_type: 'SE2', payer_id: '19900101-1239', name: 'Annan Person' }, { idType: 'SE2', id: '199001011239' }],
    [{ id_type: '1', payer_id: '1990-01-01', name: 'Annan Person' }, { idType: '1', id: '19900101' }],
    [{ country: 'DK', postal_code: '2100' }, { postalCode: '2100', country: 'DK' }],
  ])('valet %j', async (changes, expected) => {
    expect(await save(changes as Record<string, string>)).toEqual({ saved: true })
    expect((await read())?.choice).toMatchObject(expected)
  })

  it('det senaste valet gäller, och det tidigare står kvar', async () => {
    await save()
    await db.exec(`update public.supplier_switch_events set created_at = created_at - interval '1 minute'`)
    await save({ kind: 'customer', basis: 'Kunden ändrade sig' })
    expect(await read()).toMatchObject({ choice: { kind: 'customer' }, basis: 'Kunden ändrade sig' })
    expect(await events()).toHaveLength(2)
  })

  it('arkiveras det senaste valet är valet borttaget, och ett äldre börjar inte gälla igen', async () => {
    await save()
    await db.exec(`update public.supplier_switch_events set created_at = created_at - interval '1 minute'`)
    await save({ kind: 'customer', basis: 'Kunden ändrade sig' })
    await db.exec(`update public.supplier_switch_events set archived_at = now() where payload ->> 'kind' = 'customer'`)
    expect(await read()).toBeNull()
    // Arkiveras bara det äldre gäller det senaste.
    await db.exec(`update public.supplier_switch_events set archived_at = case when payload ->> 'kind' = 'customer' then null else now() end`)
    expect((await read())?.choice).toEqual({ kind: 'customer' })
  })

  it('efter att Z03 är skickat går valet att spara, för en omsändning eller ett återtagande', async () => {
    await db.exec(`set local session_replication_role = replica; update public.supplier_switch_requests set status = 'accepted' where id = '${MINE}'; set local session_replication_role = origin`)
    expect(await save()).toEqual({ saved: true })
  })

  it('ett val för ett annat avtal används inte', async () => {
    await save()
    expect(await read(B.contract)).toBeNull()
  })
})

describe('stopp', () => {
  it.each([
    [{ kind: '' }, 'Välj vem som ska ha fakturan.'],
    [{ basis: ' ' }, 'Skriv vad valet bygger på, med 3 till 300 tecken.'],
    [{ city: '' }, 'Fyll i gata, postnummer, ort och land.'],
    [{ street: 'F'.repeat(36) }, 'Gata och ort får ha högst 35 tecken var.'],
    [{ postal_code: '1234' }, 'Ett svenskt postnummer har fem siffror.'],
    [{ city: 'Łódź' }, 'Gata eller ort har tecken som inte går att skicka.'],
    [{ name: '' }, 'Fyll i fakturamottagarens namn.'],
    [{ name: 'Łukasz AB' }, 'Namnet har tecken som inte går att skicka.'],
    [{ name: 'F'.repeat(71) }, 'Namnet är för långt. En person får ha högst 35 tecken och ett företag högst 70.'],
    [{ id_type: '1', payer_id: '1990-01-01', name: 'F'.repeat(36) }, 'Namnet är för långt. En person får ha högst 35 tecken och ett företag högst 70.'],
    ...[{ payer_id: '' }, { id_type: '' }, { payer_id: '556036-2139' }, { id_type: '1', payer_id: '1990-02-30' }].map(changes => [changes, 'Välj typ av id och fyll i mottagarens eget, giltiga id. Kundens id får inte användas.']),
  ] as [Record<string, string>, string][])('%j sparas inte', async (changes, error) => {
    expect(await save(changes)).toEqual({ error })
    expect(await events()).toEqual([])
  })

  it.each([
    ['SE2', '19900101-1239', { personal_number: '199001011239' }],
    ['SE2', '900101-1239', { personal_number: '19900101-1239' }],
    ['SE1', '556036-2138', { org_number: '5560362138' }],
    ['SE1', '556036-2138', { org_number: '165560362138' }],
    ['1', '1990-01-01', { personal_number: '19900101' }],
    ['1', '1990-01-01', { personal_number: '1990-01-01' }],
  ])('kundens eget id för en annan mottagare: %s %s', async (id_type, payer_id, own) => {
    const set = Object.entries({ personal_number: null, org_number: null, ...own })
    await db.exec('set local session_replication_role = replica')
    await db.query(`update public.customers set ${set.map(([key], n) => `${key} = $${n + 2}`).join(', ')} where id = $1`, [A.customer, ...set.map(([, value]) => value)])
    await db.exec('set local session_replication_role = origin')
    expect(await save({ id_type, payer_id, name: 'Annan Betalare' })).toEqual({ error: 'Det är kundens eget id. Fyll i mottagarens eget id, eller välj att kunden ska ha fakturan.' })
    expect(await events()).toEqual([])
    // Kunden själv till en annan adress går fortfarande att välja.
    expect(await save({ kind: 'address' })).toEqual({ saved: true })
  })

  it('samma födelsedag som kunden, eller ett annat nummer, är inte kundens id', async () => {
    await db.exec(`set local session_replication_role = replica; update public.customers set personal_number = '19900101-1239', org_number = null where id = '${A.customer}'; set local session_replication_role = origin`)
    expect(await save({ id_type: '1', payer_id: '1990-01-01', name: 'Annan Person' })).toEqual({ saved: true })
    expect(await save()).toEqual({ saved: true })
  })

  it('utan behörigheten switching.write', async () => {
    io.permissions = ['switching.read']
    await expect(save()).rejects.toThrow('Saknar behörighet')
    expect(await events()).toEqual([])
  })

  it('ett annat bolags ärende', async () => {
    expect(await save({}, THEIRS)).toEqual({ error: 'Ärendet hittades inte.' })
    // Även om ärendet skulle gå att läsa stoppar bolagskontrollen, och databasen tar inte emot raden.
    io.client = { ...(io.client as object), from: table('service_role') }
    expect(await save({}, THEIRS)).toHaveProperty('error')
    expect((await as('authenticated', `insert into public.supplier_switch_events(switch_request_id, company_id, event_type, event_status, created_by) values ($1, $2, 'z03_invoicee_selected', 'success', $3)`, [THEIRS, B.company, A.registrar])).error).toBeTruthy()
    expect(await events()).toEqual([])
  })

  it.each([
    ['avslutat', `status = 'completed'`, 'Ärendet är avslutat. Valet är inte sparat.'],
    ['återtaget', `status = 'cancellation_sent'`, 'Ärendet är avslutat. Valet är inte sparat.'],
    ['utan avtal', `customer_contract_id = null, contract_id = null`, 'Ärendet saknar ett bestämt avtal. Valet är inte sparat.'],
    ['med två avtal', `contract_id = '${B.contract}'`, 'Ärendet saknar ett bestämt avtal. Valet är inte sparat.'],
  ])('ett ärende som är %s', async (_, change, error) => {
    await db.exec(`set local session_replication_role = replica; update public.supplier_switch_requests set ${change} where id = '${MINE}'; set local session_replication_role = origin`)
    expect(await save()).toEqual({ error })
    expect(await events()).toEqual([])
  })
})

describe('sidan', () => {
  const contract = { contract_id: A.contract }
  const show = async (status: string, canSave: boolean, companyId: string | null = A.company) => {
    const request = { id: MINE, status, ...contract }
    return renderToStaticMarkup(Z03InvoiceePanel({ request, saved: await readZ03InvoiceeForSwitch(companyId, request), canSave }))
  }
  it('visar formuläret och det sparade valet, men aldrig mottagarens id', async () => {
    expect(await show('draft', true)).toMatch(/Fakturamottagare i anmälan.*Inget är valt.*<form/)
    await save()
    const html = await show('queued', true)
    expect(html).toContain('Valt: Annan Betalare AB, Valgatan 5, 54321 Valstad, SE.')
    expect(html).toContain('Underlag: Kundens mejl 1 mars')
    expect(html).not.toContain('5560362138')
  })
  it('mottagarens id finns inte i det som formuläret eller händelselistan får', async () => {
    await save()
    const request = { id: MINE, status: 'queued', ...contract }
    const saved = await readZ03InvoiceeForSwitch(A.company, request)
    expect(saved?.choice).toHaveProperty('id', '5560362138')
    // Det klienten får är komponentens egenskaper, inte bara det som syns.
    const sent = JSON.stringify(Z03InvoiceePanel({ request, saved, canSave: true }))
    expect(sent).toContain('Annan Betalare AB')
    expect(sent).not.toContain('5560362138')

    let fields = ''
    const list = { select: (columns: string) => { fields = columns; return list }, in: () => list, eq: () => list, is: () => list, order: () => list,
      limit: () => as('authenticated', `select ${fields} from public.gridex_supplier_switch_business_events_v where switch_request_id = $1`, [MINE]) }
    const rows = await listSupplierSwitchEventsByRequestIds({ from: () => list } as never, [MINE], { companyId: A.company })
    expect(rows).toHaveLength(1)
    expect(Object.keys(rows[0]).sort()).toEqual(['created_at', 'event_status', 'event_type', 'id', 'message', 'switch_request_id'])
    expect(JSON.stringify(rows)).not.toContain('5560362138')
  })
  it('säger att mottagaren inte skickas när adressen är samma som kundens', async () => {
    const text = 'Är adressen samma som kundens skickas ingen fakturamottagare i anmälan'
    await save()
    expect(await show('queued', true)).toContain(text)
    await db.exec(`update public.supplier_switch_events set created_at = created_at - interval '1 minute'`)
    await save({ kind: 'customer' })
    expect(await show('queued', true)).not.toContain(text)
  })
  it('utan behörighet eller i ett avslutat ärende finns inget formulär', async () => {
    expect(await show('draft', false)).toBe('')
    await save()
    for (const html of [await show('draft', false), await show('completed', true)]) {
      expect(html).toContain('Valt: Annan Betalare AB')
      expect(html).not.toContain('<form')
    }
  })
  it('ett annat bolag ser inget val', async () => {
    await save()
    expect(await show('completed', true, B.company)).toBe('')
  })
})
