// r443: J01, T24
// R44.3 rad 119 (J01, EU24 art. 3, 12 och tabell III.1). Faktiska tider för de tekniska
// stegen 1.13–1.19 binds till samma normala byte på styrkt arbetsdag och prövas med T24.
// Tabellerna körs ur migreringen 20261222200200 i PGlite; bara bolagsbehörigheten är en
// testinställning.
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
  const run = async () => {
    const db = port.db as PGlite
    const params: unknown[] = []
    const where = filters.map(([col, op, value]) => {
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
    const rows = (await db.query<Row>(`SELECT ${columns} FROM public.${table}${where ? ` WHERE ${where}` : ''}${limit ? ` LIMIT ${limit}` : ''}`, params)).rows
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
    limit: (n: number) => { limit = n; return q },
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
import { observeSwitchT24, recordSwitchT24Process, recordSwitchT24Step, T24_WORKING_DAY_SOURCE, type SwitchT24ProcessInput } from '@/lib/ediel/operations/switchT24Evidence'
import { switchTimeline } from '@/lib/ediel/rulebook/r443'

const db = () => port.db as PGlite
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), actor = id(3)

beforeAll(async () => {
  port.db = new PGlite()
  await db().exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    GRANT USAGE ON SCHEMA public TO authenticated, service_role;
    CREATE FUNCTION public.gridex_can_read_company(uuid) RETURNS boolean LANGUAGE sql STABLE
      AS $$ SELECT $1::text = current_setting('test.company', true) $$;
    CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text);
    CREATE TABLE public.companies (id uuid PRIMARY KEY, archived_at timestamptz);
  `)
  await db().exec(readFileSync('supabase/migrations/20261222200200_ediel_switch_t24_step_evidence.sql', 'utf8'))
  // r4456: tabelldelen av T24-migreringen (rättelser och en process per Z03).
  await db().exec(readFileSync('supabase/migrations/20261226800000_switch_t24_from_messages.sql', 'utf8').split('-- KANDIDATER.')[0])
  await db().query(`INSERT INTO companies VALUES ($1, NULL), ($2, NULL)`, [A, B])
}, 60_000)
afterAll(async () => { await db().close() })

let n = 100
const processInput = (patch: Partial<SwitchT24ProcessInput> = {}): SwitchT24ProcessInput => ({
  companyId: A, environment: 'test', switchRequestId: id(n++), pointId: '735999999999999999', legalSenderId: '12345',
  legalReceiverId: '54321', originalMessageId: 'Z03L-ORIG-1', li: 'LI-1', request: 'Z03L', normalProcess: true,
  workingDaySource: T24_WORKING_DAY_SOURCE, actorUserId: actor, ...patch,
})
/** Seven step times, the first at start, each `gap` microseconds-precise ISO strings. */
const times = (start: string, minutes: number[]) => minutes.map(m => new Date(Date.parse(start) + m * 60_000).toISOString())
async function process(stepsAt: string[], patch: Partial<SwitchT24ProcessInput> = {}, steps = [13, 14, 15, 16, 17, 18, 19]) {
  const processId = await recordSwitchT24Process(processInput(patch))
  for (const [i, step] of steps.entries()) {
    if (stepsAt[i]) await recordSwitchT24Step({ companyId: patch.companyId ?? A, processId, step, occurredAt: stepsAt[i],
      reference: 'REF-' + step, source: 'driftlogg leverantörsbyte', actorUserId: actor })
  }
  return processId
}
const ordinary = times('2027-01-04T08:00:00Z', [0, 10, 60, 120, 300, 600, 900])

describe('J01 faktiska tider för T24-stegen i samma normala byte', () => {
  it('prövar sju steg från ursprungliga tider och behåller varje klockslag', async () => {
    const original = ['2027-01-04T09:00:00.123456+01:00', ...ordinary.slice(1)]
    const processId = await process(original)
    const result = await observeSwitchT24(A, processId)
    expect(result).toMatchObject({ rule: 'T24', status: 'within', missingSteps: [], canSend: false, grantAccess: false, externalCode: null })
    expect(result.steps.map(step => [step.step, step.occurred_at, step.reference]))
      .toEqual(original.map((at, i) => [13 + i, at, 'REF-' + (13 + i)]))
  })

  it('tidsgränsen är 24 timmar inklusive; en mikrosekund efter är försenat slut', async () => {
    const start = '2027-01-04T08:00:00.000000Z'
    // T24, BD-03: de 24 timmarna gäller 1.13–1.19. 1.14, 1.15 och 1.17 kan göra bytet sent. För 1.16, 1.18
    // och 1.19 avgör inte källorna om en senare tid är tillåten, så då utreds bytet (VD01-116, VD01-119).
    const result = async (step: number, last: string) => {
      const steps = [start, ordinary[1], ordinary[2], ordinary[3], ordinary[4], ordinary[5], ordinary[6]]
      steps[step - 13] = last
      if (step === 15) steps[3] = last
      return (await observeSwitchT24(A, await process(steps))).status
    }
    for (const step of [15, 16, 17, 18, 19]) expect(await result(step, '2027-01-05T08:00:00.000000Z')).toBe('within')
    for (const step of [15, 17]) expect(await result(step, '2027-01-05T08:00:00.000001Z')).toBe('late')
    for (const step of [16, 18, 19]) for (const at of ['2027-01-05T08:00:00.000001Z', '2027-01-19T08:00:00Z']) expect(await result(step, at)).toBe('investigate')
  })

  it('en bytesdag på en helg döljer inte att nätföretagets besked var sent', async () => {
    const late = [ordinary[0], ordinary[1], '2027-01-05T09:00:00Z', '2027-01-05T09:05:00Z', '2027-01-05T09:06:00Z', '2027-01-16T08:00:00Z', '2027-01-16T08:00:00Z']
    expect(await observeSwitchT24(A, await process(late))).toMatchObject({ status: 'late', workingDayVerified: true })
  })

  it('saknat steg, fel ordning och saknad process hålls för utredning', async () => {
    const missing = await observeSwitchT24(A, await process(ordinary, {}, [13, 15, 16, 17, 18, 19]))
    expect(missing).toMatchObject({ status: 'investigate', missingSteps: [14] })
    // Ett känt sent steg är sent även när de sista saknas; utan 1.19 räknas inget som i tid.
    expect((await observeSwitchT24(A, await process(ordinary.slice(0, 6), {}, [13, 14, 15, 16, 17, 18])))).toMatchObject({ status: 'investigate', missingSteps: [19] })
    expect((await observeSwitchT24(A, await process([...ordinary.slice(0, 2), '2027-01-05T09:00:00Z'], {}, [13, 14, 15]))).status).toBe('late')
    const swapped = [...ordinary]; [swapped[1], swapped[2]] = [swapped[2], swapped[1]]
    expect((await observeSwitchT24(A, await process(swapped))).status).toBe('investigate')
    expect(await observeSwitchT24(A, id(999))).toMatchObject({ status: 'investigate', missingSteps: [13, 14, 15, 16, 17, 18, 19], steps: [] })
  })

  it('kräver normalt byte, styrkt arbetsdag och Z03L; Z04LK prövas aldrig automatiskt', async () => {
    for (const patch of [{ normalProcess: false }, { workingDaySource: null }, { request: 'Z03LK' as const }]) {
      expect((await observeSwitchT24(A, await process(ordinary, patch))).status).toBe('investigate')
    }
  })

  it('börjar 31 december 2026 svensk tid; tidigare slutförda byten ingår inte', async () => {
    const before = times('2026-12-30T12:00:00Z', [0, 1, 2, 3, 4, 5, 6])
    expect((await observeSwitchT24(A, await process(before))).status).toBe('excluded')
    // 2026-12-30T23:00Z är midnatt 31 december i Stockholm. Nyårsafton är ingen vardag enligt
    // kalendern (lag 1930:173 2 §), så bytet den dagen utreds i stället för att prövas.
    const midnight = times('2026-12-30T23:00:00Z', [0, 1, 2, 3, 4, 5, 6])
    expect(await observeSwitchT24(A, await process(midnight))).toMatchObject({ status: 'investigate', workingDayVerified: false })
    // Första vardagen efter årsskiftet (måndag 4 januari 2027) prövas.
    expect((await observeSwitchT24(A, await process(times('2027-01-03T23:00:00Z', [0, 1, 2, 3, 4, 5, 6])))).status).toBe('within')
    // Den interna 24-timmarsbevakningen och T25 är skilda från T24-stegen.
    expect(switchTimeline({ received: midnight[0], available: midnight[0], accepted: true })).toMatchObject({ internalHours: 24, T25: null })
  })

  it('isolerar bolag: steg hör bara till samma bolags process och läses bara där', async () => {
    const processA = await process(ordinary.slice(0, 2), {}, [13, 14])
    // Ett annat bolag kan inte fästa steg 1.19 på A:s byte.
    await expect(recordSwitchT24Step({ companyId: B, processId: processA, step: 19, occurredAt: ordinary[6], reference: 'REF-19',
      source: 'driftlogg B', actorUserId: actor })).rejects.toThrow(/ediel_switch_t24_steps_process_fk/)
    // B:s egna kompletta byte med samma bytesbegäran syns inte för A.
    const switchRequestId = (await db().query<{ switch_request_id: string }>('SELECT switch_request_id FROM ediel_switch_t24_processes WHERE id=$1', [processA])).rows[0].switch_request_id
    const processB = await process(ordinary, { companyId: B, switchRequestId })
    expect(await observeSwitchT24(A, processA)).toMatchObject({ status: 'investigate', missingSteps: [15, 16, 17, 18, 19] })
    expect(await observeSwitchT24(A, processB)).toMatchObject({ status: 'investigate', steps: [] })
    expect((await observeSwitchT24(B, processB)).status).toBe('within')
    await db().exec(`BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('test.company', '${B}', true)`)
    try {
      const companies = (await db().query<{ company_id: string }>('SELECT DISTINCT company_id FROM ediel_switch_t24_steps')).rows
      expect(companies).toEqual([{ company_id: B }])
    } finally { await db().exec('ROLLBACK') }
  })

  it('ett sparat steg är oföränderligt och sparas en gång', async () => {
    const processId = await process(ordinary)
    await expect(recordSwitchT24Step({ companyId: A, processId, step: 19, occurredAt: ordinary[6], reference: 'REF-19b',
      source: 'driftlogg', actorUserId: actor })).rejects.toThrow(/ediel_switch_t24_steps_once/)
    await expect(recordSwitchT24Step({ companyId: A, processId, step: 20, occurredAt: ordinary[6], reference: 'R',
      source: 'driftlogg', actorUserId: actor })).rejects.toThrow('switch_t24_step_invalid')
    await expect(recordSwitchT24Step({ companyId: A, processId: await recordSwitchT24Process(processInput()), step: 13,
      occurredAt: '2027-01-04 09:00', reference: 'R', source: 'driftlogg', actorUserId: actor })).rejects.toThrow(/occurred_at/)
    await db().exec('BEGIN; SET LOCAL ROLE service_role')
    try {
      await expect(db().query(`UPDATE ediel_switch_t24_steps SET occurred_at='2027-01-04T08:00:00Z' WHERE process_id=$1`, [processId])).rejects.toThrow(/permission denied/)
    } finally { await db().exec('ROLLBACK') }
  })
})
