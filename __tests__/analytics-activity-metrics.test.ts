import { beforeEach, expect, it, vi } from 'vitest'
import { readActivityMetrics } from '@/lib/analytics/activityMetrics'

type Row = Record<string, string | number | boolean | null>
const select = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: select }))

const period = {
  from: '2027-03-01',
  to: '2027-03-31',
  start: '2027-02-28T23:00:00.000Z',
  end: '2027-03-31T22:00:00.000Z',
}
let tables: Record<string, Row[]>
let failure = ''
let corrupt = false

beforeEach(() => {
  tables = {}
  failure = ''
  corrupt = false
  select.mockReset().mockImplementation((companyId: string, table: string) => {
    let rows = (tables[table] ?? []).filter((row) => row.company_id === companyId)
    let cursor = false
    const query = {
      order: () => query,
      limit: () => query,
      eq(k: string, v: string) {
        rows = rows.filter((r) => r[k] === v)
        return query
      },
      neq(k: string, v: string) {
        rows = rows.filter((r) => r[k] !== v)
        return query
      },
      is(k: string, v: null) {
        expect(v).toBeNull()
        rows = rows.filter((r) => r[k] === null || r[k] === undefined)
        return query
      },
      or(condition: string, options?: { referencedTable: string }) {
        if (options?.referencedTable === 'source') {
          expect(condition).toBe('resolved_company_id.is.null,resolved_company_id.eq.' + companyId)
          rows = rows.filter(r => r['source.resolved_company_id'] == null || r['source.resolved_company_id'] === companyId)
          return query
        }
        if (condition.startsWith('and(')) {
          // PostgREST or=(and(col.op.value,...),and(...)): a row matches if one group matches.
          const groups = [...condition.matchAll(/and\(([^()]*)\)/g)].map(([, body]) =>
            body.split(',').map((part) => {
              const [, column, op, value] = /^([a-z_]+)\.(gte|lte|lt|gt|neq|not\.is)\.(.+)$/.exec(part) ?? []
              expect(column, part).toBeTruthy()
              return { column, op, value }
            }),
          )
          expect(groups.map((g) => g.map(({ column, op, value }) => `${column}.${op}.${value}`).join(','))
            .map((g) => `and(${g})`).join(',')).toBe(condition)
          const test = (cell: unknown, op: string, value: string) => {
            // PostgREST: not.is.null is the only null test; neq never matches a null cell.
            if (op === 'not.is') {
              expect(value).toBe('null')
              return cell !== null && cell !== undefined
            }
            if (cell === null || cell === undefined) return false
            if (op === 'neq') return String(cell) !== value
            const left = String(cell)
            const time = /T/.test(value)
            const [a, b] = time ? [Date.parse(left), Date.parse(value)] : [left, value]
            return op === 'gte' ? a >= b : op === 'lte' ? a <= b : op === 'lt' ? a < b : a > b
          }
          rows = rows.filter((r) => groups.some((g) => g.every(({ column, op, value }) => test(r[column], op, value))))
          return query
        }
        const accepted = condition.split(',').map((part) => part.replace(/^quality_status\.ilike\./, ''))
        if (condition.startsWith('resolved_company_id.')) {
          expect(condition).toBe('resolved_company_id.is.null,resolved_company_id.eq.' + companyId)
          rows = rows.filter(r => r['links.source.resolved_company_id'] == null || r['links.source.resolved_company_id'] === companyId)
          return query
        }
        rows = rows.filter((r) => accepted.includes(String(r.quality_status).toLowerCase()))
        return query
      },
      in(k: string, vs: string[]) {
        rows = rows.filter((r) => vs.includes(String(r[k])))
        return query
      },
      gt(k: string, v: string | number) {
        cursor = k === 'id'
        rows = rows.filter((r) => r[k] !== null && r[k]! > v)
        return query
      },
      gte(k: string, v: string) {
        rows = rows.filter((r) => r[k] !== null && String(r[k]) >= v)
        return query
      },
      lt(k: string, v: string) {
        rows = rows.filter((r) => r[k] !== null && String(r[k]) < v)
        return query
      },
      lte(k: string, v: string) {
        rows = rows.filter((r) => r[k] !== null && String(r[k]) <= v)
        return query
      },
      then(resolve: (result: unknown) => void) {
        const data = rows.slice(0, 2)
        if (corrupt && cursor && data.length) data[0] = { ...data[0], company_id: 'B' }
        resolve({
          data,
          count: rows.length,
          error: failure === table || (failure === 'cursor' && cursor) ? {} : null,
        })
      },
    }
    return query
  })
})

function supply(id: string, customer: string, start: string, end: string | null, status = 'active') {
  return { company_id: 'A', id, customer_id: customer, start_date: start, end_date: end, status }
}

it('counts customers across points and short pages without counting a returning customer as new', async () => {
  tables.customer_supply_periods = [
    supply('1', 'first', '2027-01-01', period.from),
    supply('2', 'first', period.from, null),
    supply('3', 'second', period.to, null),
    supply('4', 'third', '2027-02-01', period.to),
    supply('5', 'second', '2026-01-01', null, 'cancelled'),
    { ...supply('6', 'outside', period.to, null), company_id: 'B' },
  ]
  expect(await readActivityMetrics('A', period)).toMatchObject({
    'Nya och återkommande kunder': 1,
    Avslut: 1,
    'Aktiva kunder vid periodstart': 2,
    'Aktiva kunder vid periodslut': 2,
    'Nettoförändring av aktiva kunder': 0,
    'Kundbortfall (%)': 50,
  })
  expect(select.mock.calls.every(([id]) => id === 'A')).toBe(true)
  expect(select.mock.calls.filter(([, table]) => table === 'customer_supply_periods')).toHaveLength(2)
})

it('counts only current non-quarantined values using the exclusive end across the Stockholm DST boundary', async () => {
  const meter = {
    company_id: 'A',
    status: 'stored',
    revision_status: 'current',
    period_start: period.start,
    revision_number: 1,
  }
  const point = {
    company_id: 'A',
    'observations.company_id': 'A',
    'observations.period_start': period.start,
    'observations.status': 'stored',
    'observations.revision_status': 'current',
  }
  tables.metering_points = [
    point,
    { ...point, 'observations.company_id': 'B' },
    { ...point, 'observations.status': 'quarantined' },
  ]
  tables.normalized_metering_values = [
    meter,
    { ...meter, quality_status: 'PRELIMINARY' },
    { ...meter, revision_number: 2 },
    { ...meter, revision_status: 'replaced' },
    { ...meter, status: 'quarantined' },
    { ...meter, company_id: 'B' },
    { ...meter, period_start: period.end },
  ]
  tables.metering_series_watch = ['efterlys', 'forsenad', 'saknas', 'mottagen'].map((status) => ({
    company_id: 'A',
    status,
    measurement_day: period.to,
  }))
  expect(await readActivityMetrics('A', period)).toMatchObject({
    'Unika mätpunkter med mätvärden': 1,
    'Mätvärden för perioden (aktuella versioner)': 3,
    'Preliminära eller beräknade mätvärden': 1,
    'Reviderade mätvärden': 1,
    'Bevakningsdygn per mätpunkt under perioden, öppna nu': 3,
  })
  expect(select).toHaveBeenCalledWith('A', 'normalized_metering_values', 'id', { head: true, count: 'exact' })
})

it('counts current E66 energy observations once in the total and separates temporary from calculated values', async () => {
  const meter = {
    company_id: 'A', revision_status: 'current', status: 'stored', period_start: period.start,
    source_type: 'ediel_utilts', unit: 'kWh', quality_status: '21',
    'raw_payload->consumptionContract->>companyId': 'A',
    'raw_payload->consumptionContract->>environment': 'production',
    'raw_payload->consumptionContract->>messageCode': 'E66',
    'raw_payload->consumptionContract->>seriesKind': 'actual',
    'raw_payload->consumptionContract->metering->>capability': 'write',
    'links.company_id': 'A', 'links.source_type': 'ediel_utilts', 'links.source.company_id': 'A',
    'links.source.environment': 'production', 'links.source.test_flag': 0, 'links.source.direction': 'inbound',
    'links.source.message_family': 'UTILTS', 'links.source.message_code': 'E66',
  }
  tables.normalized_metering_values = [
    meter,
    { ...meter, quality_status: '56', 'links.source.resolved_company_id': 'A', revision_number: 2 },
    { ...meter, quality_status: '56', quantity_kwh: 0 },
    { ...meter, source_type: 'manual', quality_status: 'ESTIMATED' },
    ...[null, '46', '113', '125'].map(quality_status => ({ ...meter, quality_status })),
    ...Object.entries({
      company_id: 'B', status: 'quarantined', revision_status: 'replaced', period_start: period.end,
      source_type: 'manual', unit: 'kW', 'links.company_id': 'B', 'links.source_type': 'manual',
      'links.source.company_id': 'B', 'links.source.resolved_company_id': 'B', 'links.source.test_flag': 1,
      'links.source.environment': 'test', 'links.source.direction': 'outbound',
      'links.source.message_family': 'PRODAT', 'links.source.message_code': 'S07',
      'raw_payload->consumptionContract->>companyId': 'B',
      'raw_payload->consumptionContract->>environment': 'test',
      'raw_payload->consumptionContract->>seriesKind': 'forecast',
      'raw_payload->consumptionContract->>messageCode': 'S02',
      'raw_payload->consumptionContract->metering->>capability': 'skip',
    }).map(([field, value]) => ({ ...meter, [field]: value })),
  ]
  expect(await readActivityMetrics('A', period)).toMatchObject({
    'Preliminära eller beräknade mätvärden': 4,
    'Varav temporära E66-värden (21)': 1,
    'Varav fastställda beräknade E66-värden (56)': 2,
  })
  expect(select).toHaveBeenCalledWith('A', 'normalized_metering_values',
    'id,links:metering_value_sources!metering_value_sources_normalized_metering_value_id_fkey!inner(' +
    'source:ediel_messages!metering_value_sources_source_ediel_message_id_fkey!inner(id))',
    { head: true, count: 'exact' })
})

it('withholds the combined metric when E66 evidence cannot be counted', async () => {
  failure = 'normalized_metering_values'
  expect(await readActivityMetrics('A', period)).toMatchObject({
    'Preliminära eller beräknade mätvärden': null,
    'Varav temporära E66-värden (21)': null,
    'Varav fastställda beräknade E66-värden (56)': null,
  })
})

it('separates recorded events from current statuses and excludes other companies', async () => {
  const own = { company_id: 'A', created_at: period.start, status: 'active' }
  tables.powers_of_attorney = [
    { ...own, revoked_at: period.start, signed_at: period.end, status: 'revoked' },
    { ...own, company_id: 'B', signed_at: period.start },
    { ...own, created_at: period.end },
  ]
  tables.customer_contracts = [{ ...own, id: '1', customer_id: 'a', signed_at: period.start }]
  tables.customers = [own]
  tables.metering_permissions = [own, { ...own, status: 'ended' }]
  expect(await readActivityMetrics('A', period)).toMatchObject({
    'Skapade fullmakter': 1,
    'Signerade fullmakter': 0,
    'Återkallade fullmakter': 1,
    'Fullmakter med status aktiv nu': 1,
    'Signerade avtal': 1,
    'Aktiva avtal nu': 1,
    'Registrerade kundposter': 1,
    'Aktiva mättillstånd nu': 1,
    'Avslutade mättillstånd nu': 1,
  })
})

it.each(['cursor', 'foreign'])(
  'withholds partial counts when a later page fails validation (%s)',
  async (mode) => {
    tables.customer_supply_periods = ['1', '2', '3'].map((id) => supply(id, id, period.from, null))
    failure = mode
    corrupt = mode === 'foreign'
    expect((await readActivityMetrics('A', period))['Nya och återkommande kunder']).toBeNull()
  },
)

it('keeps unavailable metrics separate from a real zero and rejects blank scope before reads', async () => {
  await expect(readActivityMetrics(' ', period)).rejects.toThrow()
  expect(select).not.toHaveBeenCalled()
  failure = 'customers'
  expect(await readActivityMetrics('A', period)).toMatchObject({
    'Registrerade kundposter': null,
    'Signerade avtal': 0,
    'Kundbortfall (%)': null,
  })
})

it('counts only the first signing per linked customer and does not infer a signing from a delivery', async () => {
  const agreement = { company_id: 'A', signed_at: period.start, customer_id: 'a' }
  tables.customer_contracts = [
    { ...agreement, id: '1' },
    { ...agreement, id: '2' },
    { ...agreement, id: '3', customer_id: 'b' },
    { ...agreement, id: '4', customer_id: 'b', signed_at: '2027-01-01T10:00:00Z' },
    { ...agreement, id: '5', customer_id: null },
    { ...agreement, id: '6', customer_id: 'c', signed_at: period.end },
  ]
  expect(await readActivityMetrics('A', period)).toMatchObject({
    'Nya kunder vid första signering': 1,
    'Signerade avtal': 4,
    'Nya och återkommande kunder': 0,
  })
})

it('PROD-270: counts an exit when supply has a gap, but not when supply points adjoin', async () => {
  tables.customer_supply_periods = [
    supply('1', 'first', '2027-01-01', period.from),
    supply('2', 'first', period.from, period.to),
    supply('3', 'second', '2027-01-01', period.from),
    supply('4', 'second', period.to, null),
  ]
  const result = await readActivityMetrics('A', period)
  expect(result).toMatchObject({
    // 'second' leaves at the start of the period and returns at its end. 'first' continues without a gap until period.to.
    'Nya och återkommande kunder': 1, Avslut: 2, 'Aktiva kunder vid periodstart': 2, 'Kundbortfall (%)': 100,
  })
  expect(Object.keys(result).filter((k) => /utflytt|leverantörsbyte|uppsagda/i.test(k))).toEqual([])
})

it('counts open point-days, including repeated days for one point, without counting resolved or foreign rows', async () => {
  const watch = { company_id: 'A', metering_point_id: 'P1', measurement_day: period.from, status: 'saknas' }
  tables.metering_series_watch = [
    watch,
    { ...watch, measurement_day: period.to, status: 'efterlys' },
    { ...watch, metering_point_id: 'P2', status: 'forsenad' },
    { ...watch, metering_point_id: 'P3', status: 'mottagen' },
    { ...watch, company_id: 'B' },
    { ...watch, measurement_day: '2027-02-28' },
    { ...watch, measurement_day: '2027-04-01' },
  ]
  const result = await readActivityMetrics('A', period)
  expect(result['Bevakningsdygn per mätpunkt under perioden, öppna nu']).toBe(3)
  expect(result).not.toHaveProperty('Saknade mätserier för perioden, öppna nu')
})

it('NK09 counts requests separately from current production E66 series and excludes foreign sources', async () => {
  const request = { company_id: 'A', request_scope: 'meter_values', requested_at: period.start }
  tables.grid_owner_data_requests = [
    request, { ...request, request_scope: 'billing_underlay' }, { ...request, request_scope: 'customer_masterdata' },
    { ...request, company_id: 'B' }, { ...request, requested_at: period.end },
  ]
  const series = {
    company_id: 'A', is_current: true, message_code: 'E66', series_kind: 'actual', period_start: period.start,
    'source.company_id': 'A', 'source.environment': 'production', 'source.test_flag': 0, 'source.direction': 'inbound',
    'source.message_family': 'UTILTS', 'source.message_code': 'E66',
  }
  tables.meter_reading_series = [
    series, { ...series, 'source.resolved_company_id': 'A' }, { ...series, company_id: 'B' },
    { ...series, 'source.company_id': 'B' }, { ...series, 'source.resolved_company_id': 'B' },
    { ...series, 'source.test_flag': 1 }, { ...series, 'source.environment': 'test' },
    { ...series, 'source.direction': 'outbound' }, { ...series, message_code: 'S02' },
    { ...series, 'source.message_family': 'PRODAT' }, { ...series, 'source.message_code': 'S02' },
    { ...series, is_current: false }, { ...series, series_kind: 'forecast' }, { ...series, period_start: period.end },
  ]
  expect(await readActivityMetrics('A', period)).toMatchObject({
    'Registrerade nätbegäranden för mätvärden och fakturaunderlag': 2,
    'Aktuella E66-mätserier med start i perioden': 2,
  })
  expect(select).toHaveBeenCalledWith('A', 'meter_reading_series',
    'id,source:ediel_messages!meter_reading_series_source_ediel_message_id_fkey!inner(id)', { head: true, count: 'exact' })
})

it('G22 keeps an unavailable series source distinct from zero network requests', async () => {
  failure = 'meter_reading_series'
  expect(await readActivityMetrics('A', period)).toMatchObject({
    'Registrerade nätbegäranden för mätvärden och fakturaunderlag': 0,
    'Aktuella E66-mätserier med start i perioden': null,
  })
})

const terminations = 'Uppsägningar (alla typer)'
function contract(id: string, customer: string, fields: Row = {}): Row {
  return {
    company_id: 'A', id, customer_id: customer, status: 'active', signed_at: '2026-06-01T10:00:00Z',
    termination_notice_date: null, withdrawal_requested_at: null, termination_reason: null, ...fields,
  }
}

it('counts every registered termination and withdrawal once per contract, also where the exit metric does not', async () => {
  tables.customer_supply_periods = [
    // (a) Withdrawal before delivery start: the only delivery period was cancelled.
    supply('s1', 'regret', '2027-04-15', null, 'cancelled'),
    // (b) Notice received in the period, delivery ends later.
    supply('s2', 'later', '2026-01-01', '2027-06-30'),
    // (c) Customer ends in the period and returns later.
    supply('s3', 'back', '2026-01-01', '2027-03-15'),
    supply('s4', 'back', '2027-05-01', null),
  ]
  tables.customer_contracts = [
    // (a) The lifecycle decision stores both the withdrawal time and the notice day.
    contract('c1', 'regret', {
      status: 'cancelled', termination_reason: 'customer_withdrawal',
      withdrawal_requested_at: '2027-03-05T09:00:00Z', termination_notice_date: '2027-03-05',
    }),
    // (b)
    contract('c2', 'later', { termination_notice_date: '2027-03-10', termination_reason: 'customer_request' }),
    // (c) The old contract is terminated in the period; the new one is still active.
    contract('c3', 'back', { status: 'terminated', termination_notice_date: '2027-03-02', termination_reason: 'move_out' }),
    contract('c4', 'back', { signed_at: '2027-02-01T10:00:00Z' }),
    // Withdrawal only, at 00:30 Stockholm time on the first day.
    contract('c5', 'night', { status: 'cancelled', withdrawal_requested_at: '2027-02-28T23:30:00Z' }),
    // Notice in the period, the earlier withdrawal is outside: still one contract.
    contract('c6', 'mixed', { termination_notice_date: period.to, withdrawal_requested_at: '2027-01-10T10:00:00Z' }),
    // Outside the period on both sides of every boundary.
    contract('c7', 'before', { termination_notice_date: '2027-02-28', withdrawal_requested_at: '2027-02-28T22:59:59Z' }),
    contract('c8', 'after', { termination_notice_date: '2027-04-01', withdrawal_requested_at: period.end }),
    // Another company is never counted, whatever its dates.
    { ...contract('c9', 'regret', { termination_notice_date: '2027-03-05', withdrawal_requested_at: period.start }), company_id: 'B' },
  ]
  const result = await readActivityMetrics('A', period)
  expect(result[terminations]).toBe(5)
  // The exit metric keeps the portfolio definition. PROD-270: (c) left in the period and returns later.
  expect(result.Avslut).toBe(1)
  expect(Object.keys(result).filter((k) => /utflytt|leverantörsbyte|uppsagda|ånger|flytt/i.test(k))).toEqual([])
  const reads = select.mock.calls.filter(([, table]) => table === 'customer_contracts')
  expect(select.mock.calls.every(([id]) => id === 'A')).toBe(true)
  expect(reads).toContainEqual(['A', 'customer_contracts', 'id', { head: true, count: 'exact' }])
})

it('counts two contracts of the same customer separately and each contract once', async () => {
  tables.customer_contracts = [
    contract('1', 'same', { termination_notice_date: period.from, withdrawal_requested_at: period.start }),
    contract('2', 'same', { termination_notice_date: '2027-03-20' }),
    contract('3', null as unknown as string, { termination_notice_date: '2027-03-20' }),
  ]
  expect((await readActivityMetrics('A', period))[terminations]).toBe(3)
  tables.customer_contracts = []
  expect((await readActivityMetrics('A', period))[terminations]).toBe(0)
})

it('keeps an unavailable contract source distinct from zero terminations', async () => {
  tables.customer_contracts = [contract('1', 'a', { termination_notice_date: period.from })]
  failure = 'customer_contracts'
  const result = await readActivityMetrics('A', period)
  expect(result[terminations]).toBeNull()
  expect(result).toHaveProperty(terminations)
})

// Ägarbeslut 2026-12-21: en uppsägning eller ånger görs av kund eller leverantör.
// Ett avvisat avtal eller ett avbrutet kundflöde (status cancelled utan ångerbegäran)
// räknas i stället som avvisat eller avbrutet. Fälten motsvarar vad
// gridex_register_customer_lifecycle_decision_v1 och gridex_archive_customer_v1 skriver.
const rejectedOrCancelled = 'Avvisade och avbrutna avtal'

it('räknar avvisade och avbrutna avtal separat och aldrig som uppsägningar', async () => {
  tables.customer_contracts = [
    // Avvisad ansökan (decision rejected): cancelled, rejected_reason, ingen ånger.
    contract('r1', 'nekad', {
      status: 'cancelled', termination_reason: 'other', rejected_reason: 'Kreditprövning', status_reason_code: 'rejected',
      termination_notice_date: '2027-03-05',
    }),
    // Avbrutet kundflöde (decision cancelled).
    contract('r2', 'avbruten', {
      status: 'cancelled', termination_reason: 'customer_request', status_reason_code: 'cancelled', termination_notice_date: period.from,
    }),
    // Arkiverad kund: avtalsprocessen avbröts administrativt.
    contract('r3', 'arkiverad', { status: 'cancelled', termination_reason: 'other', rejected_reason: 'Arkiverad', termination_notice_date: period.to }),
    // Ånger: cancelled men med ångerbegäran räknas som uppsägning.
    contract('w1', 'anger', {
      status: 'cancelled', termination_reason: 'customer_withdrawal', status_reason_code: 'cancelled_by_customer',
      withdrawal_requested_at: '2027-03-08T10:00:00Z', termination_notice_date: '2027-03-08',
    }),
    // Kundens uppsägning (avtalet löper ännu) och avslut vid flytt.
    contract('t1', 'kund', { termination_notice_date: '2027-03-09' }),
    contract('t2', 'flytt', { status: 'terminated', termination_reason: 'move_out', termination_notice_date: '2027-03-10' }),
    // Avvisad utanför perioden.
    contract('r4', 'sen', { status: 'cancelled', rejected_reason: 'Nekad', termination_notice_date: '2027-04-01' }),
    contract('r5', 'tidig', { status: 'cancelled', rejected_reason: 'Nekad', termination_notice_date: '2027-02-28' }),
    // Annat bolag räknas aldrig, varken avvisat eller ånger.
    { ...contract('b1', 'nekad', { status: 'cancelled', rejected_reason: 'Nekad', termination_notice_date: '2027-03-05' }), company_id: 'B' },
    { ...contract('b2', 'anger', { status: 'cancelled', withdrawal_requested_at: period.start, termination_notice_date: period.from }), company_id: 'B' },
  ]
  const result = await readActivityMetrics('A', period)
  expect(result[terminations]).toBe(3)
  expect(result[rejectedOrCancelled]).toBe(3)
  expect(select.mock.calls.every(([id]) => id === 'A')).toBe(true)
  expect((await readActivityMetrics('B', period))).toMatchObject({ [terminations]: 1, [rejectedOrCancelled]: 1 })
})

it('håller ett otillgängligt avtalsunderlag skilt från noll avvisade avtal', async () => {
  tables.customer_contracts = [contract('r1', 'a', { status: 'cancelled', termination_notice_date: period.from })]
  expect((await readActivityMetrics('A', period))[rejectedOrCancelled]).toBe(1)
  failure = 'customer_contracts'
  const result = await readActivityMetrics('A', period)
  expect(result[rejectedOrCancelled]).toBeNull()
  expect(result[terminations]).toBeNull()
})

it('counts Stockholm supply days equally across date and timestamptz storage at both offsets', async () => {
  tables.customer_supply_periods = [supply('1', 'first', period.from, '2027-04-01')]
  const expected = await readActivityMetrics('A', period)
  expect(expected).toMatchObject({ 'Nya och återkommande kunder': 1, Avslut: 0, 'Aktiva kunder vid periodslut': 1 })
  tables.customer_supply_periods = [supply('1', 'first', period.start, period.end)]
  expect(await readActivityMetrics('A', period)).toEqual(expected)
  tables.customer_supply_periods = [supply('1', 'first', period.start, '2027-02-31T12:00:00Z')]
  expect(await readActivityMetrics('A', period)).toMatchObject({ 'Nya och återkommande kunder': null, Avslut: null })
})
