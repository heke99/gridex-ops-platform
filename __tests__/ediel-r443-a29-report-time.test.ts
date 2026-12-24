// r443: PROV.A29
// R44.3 rad 232 (PROV.A29, r443/fallprov.jsonl:29, K06/K07). Ett separat faktiskt
// rapportögonblick med källa sparas per mätvärde och läses åter i vy och export med
// båda tidsgrunderna och en enda omräkning. Migreringen 20261222200300 körs i PGlite;
// bara bolagsbehörigheten är en testinställning.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown, rpcOverride: null as null | ((name: string, args: Row) => unknown) }))

// Liten PostgREST-ersättare: from().select().eq().is().order().limit().maybeSingle()/update() mot PGlite.
function from(table: string) {
  const filters: Array<[string, string, unknown]> = []
  let mode: 'select' | 'update' | 'insert' = 'select'
  let patch: Row = {}
  let columns = '*'
  let single = false
  let limit: number | null = null
  let offset: number | null = null
  const run = async () => {
    const db = port.db as PGlite
    const params: unknown[] = []
    const where = filters.map(([col, op, value]) => {
      if (op === 'lte') { params.push(value); return `${col} <= $${params.length}` }
      if (op === 'cursor') {
        const match = /^read_at\.lt\.([^,]+),and\(read_at\.eq\.([^,]+),id\.gt\.([^,)]+)\)$/.exec(String(value))
        if (!match || match[1] !== match[2]) throw Error('bad cursor')
        params.push(match[1], match[3])
        return `(read_at < $${params.length-1} OR (read_at = $${params.length-1} AND id > $${params.length}))`
      }
      if (op === 'is') return `${col} IS NULL`
      if (op === 'in') { params.push(value); return `${col} = ANY($${params.length})` }
      params.push(value); return `${col} = $${params.length}`
    }).join(' AND ')
    if (mode === 'insert') {
      const keys = Object.keys(patch)
      await db.query(`INSERT INTO public.${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
        keys.map((k) => (patch[k] && typeof patch[k] === 'object' ? JSON.stringify(patch[k]) : patch[k])))
      return { data: null, error: null }
    }
    if (mode === 'update') {
      const sets = Object.entries(patch).map(([key, value]) => { params.push(value); return `${key} = $${params.length}` }).join(', ')
      await db.query(`UPDATE public.${table} SET ${sets}${where ? ` WHERE ${where}` : ''}`, params)
      return { data: null, error: null }
    }
    const page = offset === null ? '' : ` ORDER BY read_at DESC, id OFFSET ${offset}`
    const rows = (await db.query<Row>(`SELECT ${columns} FROM public.${table}${where ? ` WHERE ${where}` : ''}${page}${limit ? ` LIMIT ${limit}` : ''}`, params)).rows
    const json = JSON.parse(JSON.stringify(rows)) as Row[]
    return { data: single ? json[0] ?? null : json, error: null }
  }
  const q: Record<string, unknown> = {
    select: (cols: string) => { columns = cols; return q },
    update: (value: Row) => { mode = 'update'; patch = value; return q },
    insert: (value: Row) => { mode = 'insert'; patch = value; return q },
    eq: (col: string, value: unknown) => { filters.push([col, 'eq', value]); return q },
    in: (col: string, value: unknown) => { filters.push([col, 'in', value]); return q },
    is: (col: string) => { filters.push([col, 'is', null]); return q },
    order: () => q,
    lte: (col: string,value: string) => { filters.push([col,'lte',value]); return q },
    or: (expression:string) => { filters.push(['','cursor',expression]); return q },
    limit: (n: number) => { limit = n; return q },
    range: (a: number, b: number) => { if (a !== 0) throw Error('metering_export_offset_forbidden')
      offset = a; limit = b - a + 1; return q },
    maybeSingle: () => { single = true; return run() },
    then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => run().then(resolve, reject),
  }
  return q
}

async function rpc(name: string, args: Row) {
  if (port.rpcOverride) { const value = port.rpcOverride(name, args); if (value !== undefined) return value }
  const db = port.db as PGlite
  const keys = Object.keys(args)
  try {
    const r = await db.query<{ result: unknown }>(`SELECT public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(',')}) result`,
      keys.map((k) => (args[k] && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])))
    return { data: r.rows[0].result, error: null }
  } catch (error) {
    return { data: null, error: { code: (error as { code?: string })?.code, message: error instanceof Error ? error.message : String(error) } }
  }
}
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from, rpc } }))
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { MeteringValueRow } from '@/lib/cis/types'
import { attachMeteringReportTimes, listCompanyMeteringValuesForExport, meteringValuesCsv, recordMeteringReportTime } from '@/lib/admin/meteringReportTimes'
import { MeteringValuesTable } from '@/app/admin/metering/_components'
import { GET } from '@/app/admin/metering/export/route'
import MeteringBusinessView from '@/components/admin/customers/MeteringBusinessView'

vi.mock('@/app/admin/cis/actions', () => ({ ingestMeteringValueAction: vi.fn(), updateGridOwnerDataRequestStatusAction: vi.fn() }))
vi.mock('@/app/admin/ediel/actions', () => ({ prepareUtiltsE73Action: vi.fn() }))
vi.mock('@/lib/admin/meteringBusinessData', async importOriginal => ({ ...await importOriginal<object>(), METERING_REQUEST_ROW_LIMIT: 80 }))
const access = vi.hoisted(() => ({ permission: vi.fn(), scope: vi.fn(), list: vi.fn() }))
vi.mock('@/lib/auth/requirePermissionServer', () => ({ requirePermissionServer: access.permission }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: access.scope }))
vi.mock('@/lib/cis/db', () => ({ listAllMeteringValues: access.list }))
const guard = vi.hoisted(() => ({ value: { userId: '', companyId: '' }, permissions: ['metering.write'] }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async (required: string[]) => {
  if (!required.every(p => guard.permissions.includes(p))) throw new Error('Forbidden')
  return guard.value
} }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: async (companyId: string, g: { companyId: string }) => {
  if (companyId !== g.companyId) throw new Error('Du saknar behörighet för valt bolag.')
  return companyId
} }))
import { recordMeteringReportTimeAction } from '@/app/admin/metering/report-time-actions'

const db = () => port.db as PGlite
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), valueA = id(11), valueB = id(12), valueA2 = id(13), actor = id(3)
const measured = '2027-07-01T11:00:00+0100'

beforeAll(async () => {
  port.db = new PGlite()
  await db().exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    GRANT USAGE ON SCHEMA public TO authenticated, service_role;
    CREATE FUNCTION public.gridex_can_read_company(uuid) RETURNS boolean LANGUAGE sql STABLE
      AS $$ SELECT $1::text = current_setting('test.company', true) $$;
    CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text);
    CREATE TABLE public.companies (id uuid PRIMARY KEY, archived_at timestamptz);
    CREATE TABLE public.metering_values (id uuid PRIMARY KEY, company_id uuid, read_at timestamptz, created_at timestamptz DEFAULT now());
    GRANT SELECT ON public.metering_values TO service_role;
    CREATE VIEW public.metering_values_list_readable_v1 AS SELECT * FROM public.metering_values WHERE id <> '${id(999)}';
    CREATE TABLE public.meter_reading_series (id uuid PRIMARY KEY, company_id uuid NOT NULL, source_ediel_message_id uuid, source_transaction_reference text);
    CREATE TABLE public.audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text NOT NULL,
      entity_id text NOT NULL, action text NOT NULL, old_values jsonb, new_values jsonb, metadata jsonb);
  `)
  for (const file of ['20261222200300_metering_value_report_times', '20261222200600_metering_report_time_transaction_link'])
    await db().exec(readFileSync(`supabase/migrations/${file}.sql`, 'utf8'))
  await db().query(`INSERT INTO companies VALUES ($1, NULL), ($2, NULL)`, [A, B])
  await db().query(`INSERT INTO metering_values (id, company_id, read_at) VALUES ($1,$2,$5),($3,$4,$5),($6,$2,$5)`, [valueA, A, valueB, B, measured, valueA2])
  await recordMeteringReportTime({ companyId: A, meteringValueId: valueA, reportedAt: measured, source: 'nätägarens rapportlogg',
    sourceReference: 'RAPP-2027-07-01-1', actorUserId: actor })
}, 60_000)
afterAll(async () => { await db().close() })

const row = (valueId: string, patch: Partial<MeteringValueRow> = {}): MeteringValueRow => ({
  id: valueId, customer_id: 'customer', site_id: null, metering_point_id: 'point', source_request_id: null, grid_owner_id: null,
  reading_type: 'consumption', value_kwh: 1, quality_code: null, read_at: measured, period_start: '2027-07-01T10:45:00+0100',
  period_end: '2027-07-01T11:15:00+0100', source_system: 'ediel', raw_payload: {}, created_at: '2027-07-02T08:00:00Z', created_by: null, ...patch,
})
const times = (html: string) => Array.from(html.matchAll(/<time datetime="([^"]+)">([^<]+)<\/time>/gi), match => match.slice(1))

describe('PROV.A29 rapportögonblick i vy och export', () => {
  it('läser rapporttiden åter i vyn som 12.00 i Stockholm med ursprungligt datetime-värde och källa', async () => {
    const [value] = await attachMeteringReportTimes(A, [row(valueA)])
    expect(value.report_time).toEqual({ reported_at: measured, source: 'nätägarens rapportlogg', source_reference: 'RAPP-2027-07-01-1' })
    const html = renderToStaticMarkup(createElement(MeteringValuesTable, { values: [value] }))
    expect(times(html)).toEqual([[measured, '2027-07-01 12:00'], ['2027-07-01T10:45:00+0100', '2027-07-01 11:45'],
      ['2027-07-01T11:15:00+0100', '2027-07-01 12:15'], [measured, '2027-07-01 12:00']])
    expect(html).toContain('nätägarens rapportlogg')
    // Ingen dubbel omräkning: samma ögonblick är 10 UTC.
    expect(new Date(value.report_time!.reported_at).toISOString()).toBe('2027-07-01T10:00:00.000Z')
  })

  it('saknad rapporttid ersätts aldrig med mättid, mottagnings- eller skapelsetid', async () => {
    const [value] = await attachMeteringReportTimes(A, [row(valueA2)])
    expect(value.report_time).toBeNull()
    const html = renderToStaticMarkup(createElement(MeteringValuesTable, { values: [value] }))
    expect(html).toContain('Rapporttid saknas')
    expect(times(html)).toHaveLength(3)
    expect(meteringValuesCsv([value]).split('\r\n')[1].split(';').slice(9)).toEqual(['', '', '', ''])
    for (const source of ['Mottagningstid', 'DTM+597', 'skapelsetid', 'created_at']) {
      await expect(recordMeteringReportTime({ companyId: A, meteringValueId: valueA2, reportedAt: measured, source, sourceReference: 'X', actorUserId: actor }))
        .rejects.toThrow('metering_report_time_substitute_source')
      await expect(db().query(`INSERT INTO metering_value_report_times (company_id, metering_value_id, reported_at, source, source_reference)
        VALUES ($1,$2,$3,$4,'X')`, [A, valueA2, measured, source])).rejects.toThrow(/not_substitute/)
    }
    await expect(recordMeteringReportTime({ companyId: A, meteringValueId: valueA2, reportedAt: '2027-07-01 11:00', source: 'rapportlogg',
      sourceReference: 'X', actorUserId: actor })).rejects.toThrow('metering_report_time_invalid')
  })

  it('exporten bevarar båda tidsgrunderna och visar Stockholmstid en gång', () => {
    const value = { ...row(valueA), report_time: { reported_at: measured, source: 'nätägarens rapportlogg', source_reference: 'RAPP-1' } }
    const [header, line] = meteringValuesCsv([value]).split('\r\n')
    expect(header.split(';').slice(3)).toEqual(['mättid (original)', 'mättid (Stockholm)', 'period från (original)', 'period från (Stockholm)',
      'period till (original)', 'period till (Stockholm)', 'rapporttid (original)', 'rapporttid (Stockholm)', 'rapportkälla', 'rapportreferens'])
    expect(line.split(';').slice(3)).toEqual([measured, '2027-07-01 12:00', '2027-07-01T10:45:00+0100', '2027-07-01 11:45',
      '2027-07-01T11:15:00+0100', '2027-07-01 12:15', measured, '2027-07-01 12:00', 'nätägarens rapportlogg', 'RAPP-1'])
    expect(meteringValuesCsv([{ ...value, report_time: { ...value.report_time, source: '=HYPERLINK("x")' } }])).toContain(`"'=HYPERLINK(""x"")"`)
  })

  it('ordinarie export läser bolagets mätvärden och rapporttider genom behörighet och valt bolag', async () => {
    access.permission.mockResolvedValue({ userId: actor })
    access.scope.mockResolvedValue({ companyId: A })
    const response = await GET()
    expect(access.permission).toHaveBeenCalledWith('metering.read')
    // Exporten läser själv bolagets alla mätvärden sida för sida, inte listan med 200 rader.
    expect(access.list).not.toHaveBeenCalled()
    expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    const lines = (await response.text()).replace(/^\ufeff/, '').split('\r\n')
    expect(lines[1].split(';')[0]).toBe(valueA)
    expect(lines[1].split(';').slice(9)).toEqual(['2027-07-01T11:00:00+0100', '2027-07-01 12:00', 'nätägarens rapportlogg', 'RAPP-2027-07-01-1'])
    expect(lines[2].split(';').slice(0, 1).concat(lines[2].split(';').slice(9))).toEqual([valueA2, '', '', '', ''])
    access.scope.mockResolvedValue({ companyId: null })
    expect((await GET()).status).toBe(400)
  })

  it('isolerar bolag: rapporttid hör till samma bolags mätvärde och läses bara där', async () => {
    await expect(recordMeteringReportTime({ companyId: A, meteringValueId: valueB, reportedAt: measured, source: 'rapportlogg A',
      sourceReference: 'X', actorUserId: actor })).rejects.toThrow('metering_report_time_value_not_in_company')
    await recordMeteringReportTime({ companyId: B, meteringValueId: valueB, reportedAt: '2027-07-01T12:00:00+02:00', source: 'rapportlogg B',
      sourceReference: 'B-1', actorUserId: actor })
    // A:s läsning av B:s mätvärdes-id ger ingen rapporttid.
    expect((await attachMeteringReportTimes(A, [row(valueB)]))[0].report_time).toBeNull()
    expect((await attachMeteringReportTimes(B, [row(valueB)]))[0].report_time?.source).toBe('rapportlogg B')
    await db().exec(`BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('test.company', '${B}', true)`)
    try {
      expect((await db().query<{ company_id: string }>('SELECT company_id FROM metering_value_report_times')).rows).toEqual([{ company_id: B }])
    } finally { await db().exec('ROLLBACK') }
    await db().exec('BEGIN; SET LOCAL ROLE service_role')
    try {
      await expect(db().query(`UPDATE metering_value_report_times SET reported_at='2027-07-01T10:00:00Z'`)).rejects.toThrow(/permission denied/)
    } finally { await db().exec('ROLLBACK') }
    await expect(recordMeteringReportTime({ companyId: A, meteringValueId: valueA, reportedAt: measured, source: 'rapportlogg igen',
      sourceReference: 'X', actorUserId: actor })).rejects.toThrow(/metering_value_report_times_once/)
  })
})

describe('PROV.A29 rapporttid i bolagets ordinarie vy', () => {
  const view = (values: MeteringValueRow[]) => renderToStaticMarkup(createElement(MeteringBusinessView,
    { requests: [], values, query: '', businessData: { customers: [], sites: [], meters: [] } as never })).replace(/dateTime=/g, 'datetime=')
  it('visar båda tidsgrunderna för det egna bolagets rapporttid och ingen ersättning annars', async () => {
    const html = view(await attachMeteringReportTimes(A, [row(valueA), row(valueA2)]))
    expect(html).toContain(`Rapporttid: <time datetime="${measured}">2027-07-01 12:00</time> (svensk tid) · original ${measured} · källa nätägarens rapportlogg`)
    expect(html.match(/Rapporttid saknas/g)).toHaveLength(1)
  })
  it('ett annat bolags rapporttid visas inte i bolagets vy', async () => {
    const html = view(await attachMeteringReportTimes(A, [row(valueB)]))
    expect(html).toContain('Rapporttid saknas')
    expect(html).not.toContain('rapportlogg B')
  })
})

describe('PROV.A29 full export, exportlänk och registrering', () => {
  const many = Array.from({ length: 250 }, (_, i) => id(1000 + i))
  beforeAll(async () => {
    await db().query(`INSERT INTO metering_values (id,company_id,read_at) VALUES ($1,$2,$3)`,[id(999),A,measured])
    await db().query(`INSERT INTO metering_values (id, company_id, read_at)
      SELECT u.id, $2, timestamptz '2027-06-01T00:00:00Z' - make_interval(mins => u.n::int) FROM unnest($1::uuid[]) WITH ORDINALITY AS u(id, n)`, [many, A])
  })
  it('exporten tar med alla bolagets mätvärden över 200, i fast ordning och utan annat bolag', async () => {
    access.permission.mockResolvedValue({ userId: actor })
    access.scope.mockResolvedValue({ companyId: A })
    const lines = (await (await GET()).text()).replace(/^\ufeff/, '').split('\r\n').filter(Boolean)
    const ids = lines.slice(1).map(line => line.split(';')[0])
    expect(ids).toHaveLength(252)
    expect(new Set(ids).size).toBe(252)
    expect(ids).not.toContain(valueB)
    expect(ids).not.toContain(id(999))
    const paged = await listCompanyMeteringValuesForExport(A, 100)
    expect(paged.map(value => value.id)).toEqual(ids)
    // Rapporttiden läses även för mätvärden efter de första 200.
    await recordMeteringReportTime({ companyId: A, meteringValueId: many[249], reportedAt: '2027-06-01T02:00:00+02:00', source: 'nätägarens rapportlogg',
      sourceReference: 'RAPP-250', actorUserId: actor })
    const withReports = await attachMeteringReportTimes(A, paged)
    expect(withReports.find(value => value.id === many[249])?.report_time?.source_reference).toBe('RAPP-250')
  })
  // r4456: NY.42. Repeated timestamps span several pages.
  it('fortsätter från senaste värdets id även när mättiden är samma', async () => {
    await db().exec('BEGIN')
    try {
      await db().query('update metering_values set read_at=$1 where company_id=$2',[measured,A])
      const rows = await listCompanyMeteringValuesForExport(A, 17)
      expect(rows.map(row=>row.id)).toEqual((await db().query<{id:string}>(
        'select id from metering_values_list_readable_v1 where company_id=$1 order by read_at desc,id',[A])).rows.map(row=>row.id))
    } finally { await db().exec('ROLLBACK') }
  })
  it('bolagets vy har länken till den fullständiga exporten', () => {
    const html = renderToStaticMarkup(createElement(MeteringBusinessView, { requests: [], values: [row(valueA)], query: '', businessData: { customers: [], sites: [], meters: [] } as never }))
    expect(html).toContain('href="/admin/metering/export"')
    expect(html).toContain('Exportera alla mätvärden med rapporttid (CSV)')
  })
  it('registreras genom åtgärden med behörighet, bolagsprövning och revisionsrad', async () => {
    const form = (company: string, valueId: string) => { const data = new FormData(); for (const [k, v] of Object.entries({ company_id: company,
      metering_value_id: valueId, reported_at: '2027-06-01T01:00:00+02:00', source: 'nätägarens rapportlogg', source_reference: 'RAPP-A' })) data.set(k, v); return data }
    guard.value = { userId: actor, companyId: A }
    await recordMeteringReportTimeAction(form(A, many[0]))
    expect((await attachMeteringReportTimes(A, [row(many[0])]))[0].report_time).toEqual({ reported_at: '2027-06-01T01:00:00+02:00',
      source: 'nätägarens rapportlogg', source_reference: 'RAPP-A' })
    expect((await db().query(`SELECT actor_user_id, new_values->>'meteringValueId' value FROM audit_logs WHERE entity_type = 'metering_value_report_time'
      AND new_values->>'sourceReference' = 'RAPP-A'`)).rows).toEqual([{ actor_user_id: actor, value: many[0] }])
    // Annat bolags mätvärde och annat bolag än användarens.
    await expect(recordMeteringReportTimeAction(form(A, valueB))).rejects.toThrow('metering_report_time_value_not_in_company')
    await expect(recordMeteringReportTimeAction(form(B, valueB))).rejects.toThrow('Du saknar behörighet för valt bolag.')
    guard.permissions = ['metering.read']
    await expect(recordMeteringReportTimeAction(form(A, many[1]))).rejects.toThrow('Forbidden')
    guard.permissions = ['metering.write']
    const both = new FormData(); for (const [k, v] of Object.entries({ company_id: A, metering_value_id: many[2], transaction_reference: 'LI-1',
      reported_at: '2027-06-01T01:00:00+02:00', source: 'logg', source_reference: 'X' })) both.set(k, v)
    await expect(recordMeteringReportTimeAction(both)).rejects.toThrow('Välj ett mätvärde eller ange en mottagen transaktion.')
  })
})
