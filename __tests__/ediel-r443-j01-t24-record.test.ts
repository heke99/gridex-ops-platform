// r443: J01, T24
// R44.3 rad 119 (J01). Stegen 1.13–1.19 registreras genom den ordinarie serveråtgärden på
// bytessidan för bolagets eget utskickade Z03. Processen härleds ur det sparade ärendet,
// originalmeddelandet och dess intent i samma bolag; varje rad ger en revisionsrad.
// Arbetsdagen avgörs av registrets vardagskalender (lag 1930:173), vars källa sparas på processen.
// Migreringarna 20261222200200 och 200500 körs i PGlite; bara inloggningen och
// bolagsprövningen mot användaren är testersättningar.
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
const guard = vi.hoisted(() => ({ value: { userId: '', companyId: '' }, permissions: ['switching.write'] }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async (required: string[]) => {
  if (!required.every(p => guard.permissions.includes(p))) throw new Error('Forbidden')
  return guard.value
} }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: async (companyId: string, g: { companyId: string }) => {
  if (companyId !== g.companyId) throw new Error('Du saknar behörighet för valt bolag.')
  return companyId
} }))
import { renderToStaticMarkup } from 'react-dom/server'
import { recordSwitchT24StepAction } from '@/app/admin/operations/switches/[id]/t24-actions'
import SwitchT24Panel, { readSwitchT24Observation } from '@/components/admin/operations/SwitchT24Panel'
import { ensureSwitchT24Process, observeSwitchT24ForSwitch, T24_WORKING_DAY_SOURCE } from '@/lib/ediel/operations/switchT24Evidence'

vi.setConfig({ testTimeout: 30_000 })
const db = () => port.db as PGlite
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), actor = id(3), actorB = id(4)

beforeAll(async () => {
  port.db = new PGlite()
  await db().exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE FUNCTION public.gridex_can_read_company(uuid) RETURNS boolean LANGUAGE sql STABLE
      AS $$ SELECT $1::text = current_setting('test.company', true) $$;
    CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text);
    CREATE TABLE public.companies (id uuid PRIMARY KEY, archived_at timestamptz);
    CREATE TABLE public.audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text NOT NULL,
      entity_id text NOT NULL, action text NOT NULL, old_values jsonb, new_values jsonb, metadata jsonb);
    CREATE TABLE public.supplier_switch_requests (id uuid PRIMARY KEY, company_id uuid NOT NULL, request_type text, metering_point_id uuid, outbound_z03_message_id uuid);
    CREATE TABLE public.ediel_messages (id uuid PRIMARY KEY, company_id uuid NOT NULL, environment text, direction text, message_family text,
      message_code text, switch_request_id uuid, sender_ediel_id text, receiver_ediel_id text, intent_id uuid);
    CREATE TABLE public.ediel_message_intents (id uuid PRIMARY KEY, company_id uuid NOT NULL, supplier_switch_request_id uuid, ediel_message_id uuid,
      transaction_reference text, payload jsonb);
  `)
  for (const file of ['20261222200200_ediel_switch_t24_step_evidence', '20261222200500_ediel_switch_t24_audit'])
    await db().exec(readFileSync(`supabase/migrations/${file}.sql`, 'utf8'))
  // r4456: tabelldelen av T24-migreringen (rättelser och en process per Z03).
  await db().exec(readFileSync('supabase/migrations/20261226800000_switch_t24_from_messages.sql', 'utf8').split('-- KANDIDATER.')[0])
  await db().query(`INSERT INTO companies VALUES ($1, NULL), ($2, NULL)`, [A, B])
}, 60_000)
afterAll(async () => { await db().close() })

let n = 100
/** Bolagets byte med eget utskickat Z03 av angiven undertyp. */
async function ownSwitch(company = A, subtype = 'L', requestType = 'switch') {
  const switchId = id(n++), messageId = id(n++), intentId = id(n++)
  await db().query(`INSERT INTO supplier_switch_requests VALUES ($1,$2,$3,$4,$5)`, [switchId, company, requestType, id(n++), messageId])
  await db().query(`INSERT INTO ediel_messages VALUES ($1,$2,'test','outbound','PRODAT','Z03',$3,'12345','54321',$4)`, [messageId, company, switchId, intentId])
  await db().query(`INSERT INTO ediel_message_intents VALUES ($1,$2,$3,$4,$5,$6)`, [intentId, company, switchId, messageId, `LI-${n}`,
    JSON.stringify({ transactionSubtype: subtype })])
  return switchId
}
const as = (company: string, user: string) => { guard.value = { userId: user, companyId: company } }
const z03Of = async (switchId: string) => (await db().query<{ id: string }>('SELECT outbound_z03_message_id::text id FROM supplier_switch_requests WHERE id=$1', [switchId])).rows[0]?.id ?? id(1)
async function step(switchId: string, stepNo: number, occurredAt: string, company = A) {
  const form = new FormData()
  for (const [k, v] of Object.entries({ company_id: company, switch_request_id: switchId, original_message_id: await z03Of(switchId), step: String(stepNo), occurred_at: occurredAt,
    reference: `REF-${stepNo}`, source: 'nätägarens driftlogg 2027-01-12' })) form.set(k, v)
  return recordSwitchT24StepAction(form)
}
// T24, BD-03: de 24 timmarna gäller 1.13–1.19.
const seven = ['2027-01-12T09:00:00+01:00', '2027-01-12T09:10:00.5+01:00', '2027-01-12T12:00:00+01:00', '2027-01-12T12:10:00+01:00',
  '2027-01-12T12:11:00+01:00', '2027-01-13T08:00:00+01:00', '2027-01-13T08:59:59.999999+01:00']

describe('J01 registrering av tekniska steg på bytessidan', () => {
  it('stegen sparas med ursprunglig tid för bolagets eget byte och visas på sidan med arbetsdagens källa', async () => {
    as(A, actor)
    const switchId = await ownSwitch()
    for (const [i, at] of seven.entries()) await step(switchId, 13 + i, at)
    const observed = await observeSwitchT24ForSwitch(A, switchId)
    expect(observed).toMatchObject({ request: 'Z03L', normalProcess: true, workingDaySource: T24_WORKING_DAY_SOURCE,
      workingDayVerified: true, status: 'within', missingSteps: [] })
    expect(T24_WORKING_DAY_SOURCE).toContain('1930:173')
    expect(observed!.steps.map(s => s.occurred_at)).toEqual(seven)
    const html = renderToStaticMarkup(SwitchT24Panel({ companyId: A, switchRequestId: switchId, originalMessageId: await z03Of(switchId), canRecord: true, observed: await readSwitchT24Observation(A, switchId, true) }))
    expect(html).toContain('2027-01-13T08:59:59.999999+01:00')
    expect(html).toContain('Arbetsdag enligt: Lag (1930:173) 2 §')
    expect(html).toContain('Stegen 1.13–1.19 slutfördes inom 24 timmar.')
    expect(html).not.toContain('Registrera steg')
    const audit = (await db().query<{ entity_type: string; actor_user_id: string }>(
      `SELECT entity_type, actor_user_id FROM audit_logs WHERE company_id=$1 ORDER BY entity_type`, [A])).rows
    expect(audit.filter(row => row.entity_type === 'ediel_switch_t24_step')).toHaveLength(7)
    expect(audit.filter(row => row.entity_type === 'ediel_switch_t24_process')).toHaveLength(1)
    expect(new Set(audit.map(row => row.actor_user_id))).toEqual(new Set([actor]))
  }, 30_000)

  it('arbetsdagen avgörs av kalendern: inom eller över 24 timmar på vardagar, utreds på helg, helgdag och utanför kalendern', async () => {
    as(A, actor)
    const run = async (times: string[]) => {
      const switchId = await ownSwitch()
      for (const [i, at] of times.entries()) await step(switchId, 13 + i, at)
      return observeSwitchT24ForSwitch(A, switchId)
    }
    expect((await run(seven))?.status).toBe('within')
    expect((await run([...seven.slice(0, 4), '2027-01-13T09:00:00.000001+01:00', ...seven.slice(5)]))?.status).toBe('late')
    // Uppgifterna lämnade först på bytesdagen: varken i tid eller sent.
    expect((await run([...seven.slice(0, 5), '2027-02-01T00:00:00+01:00', '2027-02-01T08:00:00+01:00']))?.status).toBe('investigate')
    // Fredag 15 januari till lördag 16 januari 2027: beskedet på en lördag.
    const weekend = ['2027-01-15T12:00:00+01:00', '2027-01-15T12:10:00+01:00', '2027-01-16T08:00:00+01:00', '2027-01-16T08:10:00+01:00',
      '2027-01-16T08:20:00+01:00', '2027-01-16T08:30:00+01:00', '2027-01-16T08:40:00+01:00']
    expect(await run(weekend)).toMatchObject({ status: 'investigate', workingDayVerified: false })
    // Trettondedag jul 2027 (onsdag) är en helgdag.
    expect(await run(seven.map(at => at.replace('2027-01-12', '2027-01-06').replace('2027-01-13', '2027-01-07'))))
      .toMatchObject({ status: 'investigate', workingDayVerified: false })
    // 2031 ligger utanför kalenderns år: ingen källa avgör dagen.
    expect(await run(seven.map(at => at.replace('2027-01-12', '2031-01-14').replace('2027-01-13', '2031-01-15'))))
      .toMatchObject({ status: 'investigate', workingDayVerified: false })
    const html = renderToStaticMarkup(SwitchT24Panel({ companyId: A, switchRequestId: 'x', originalMessageId: 'x', canRecord: false,
      observed: await run(weekend.map(at => at.replace('2027-01-15', '2027-02-19').replace('2027-01-16', '2027-02-20'))) }))
    expect(html).toContain('Minst ett steg ligger inte på en vardag enligt kalendern')
  }, 30_000)

  it('en process utan sparad eller med annan arbetsdagskälla utreds', async () => {
    as(A, actor)
    // Processer sparade före kalenderkällan saknar källa; en okänd källa godtas inte heller.
    for (const source of [null, 'arbetsdagskalender 2027 v.2']) {
      const switchId = await ownSwitch()
      await db().query(`INSERT INTO ediel_switch_t24_processes (id, company_id, environment, switch_request_id, point_id, legal_sender_id,
        legal_receiver_id, original_message_id, li, request, normal_process, working_day_source)
        SELECT gen_random_uuid(), s.company_id, 'test', s.id::text, s.metering_point_id::text, '12345', '54321', s.outbound_z03_message_id::text,
          'LI-ALT', 'Z03L', true, $2 FROM supplier_switch_requests s WHERE s.id = $1`, [switchId, source])
      for (const [i, at] of seven.entries()) await step(switchId, 13 + i, at)
      expect(await observeSwitchT24ForSwitch(A, switchId)).toMatchObject({ workingDaySource: source, status: 'investigate', workingDayVerified: false })
    }
  }, 30_000)

  it('saknat steg visas och kan registreras; samma steg en gång; omkörning ger samma process', async () => {
    as(A, actor)
    const switchId = await ownSwitch()
    await step(switchId, 13, seven[0])
    await expect(step(switchId, 13, seven[1])).rejects.toThrow()
    const first = await ensureSwitchT24Process(A, switchId, await z03Of(switchId), actor)
    expect(await ensureSwitchT24Process(A, switchId, await z03Of(switchId), actor)).toBe(first)
    const html = renderToStaticMarkup(SwitchT24Panel({ companyId: A, switchRequestId: switchId, originalMessageId: await z03Of(switchId), canRecord: true, observed: await readSwitchT24Observation(A, switchId, true) }))
    expect(html).toContain('Steg saknas: 1.14, 1.15, 1.16, 1.17, 1.18, 1.19.')
    expect(html).toContain('Registrera steg')
    expect(html).not.toContain('<option value="13">')
    await expect(step(switchId, 14, '2027-01-12 09:10')).rejects.toThrow('Ange tiden som i källan')
    await expect(step(switchId, 12, seven[0])).rejects.toThrow('Välj ett steg')
  })

  it('Z03LK och inflyttning prövas aldrig automatiskt', async () => {
    as(A, actor)
    const moveIn = await ownSwitch(A, 'LK', 'move_in')
    for (const [i, at] of seven.entries()) await step(moveIn, 13 + i, at)
    const observed = await observeSwitchT24ForSwitch(A, moveIn)
    expect(observed).toMatchObject({ request: 'Z03LK', normalProcess: false, status: 'investigate' })
    // Ett byte utan eget Z03 får ingen process.
    const none = id(n++)
    await db().query(`INSERT INTO supplier_switch_requests VALUES ($1,$2,'switch',$3,NULL)`, [none, A, id(n++)])
    await expect(step(none, 13, seven[0])).rejects.toThrow('inte skickat någon anmälan om det här bytet')
  })

  it('behörighet och bolag: annat bolags byte och användare utan switching.write registrerar inget', async () => {
    const switchA = await ownSwitch(A)
    as(B, actorB)
    // B pekar ut sitt eget bolag men A:s byte: ärendet finns inte i B.
    await expect(step(switchA, 13, seven[0], B)).rejects.toThrow('inte skickat någon anmälan om det här bytet')
    // B kan inte ange A som bolag.
    await expect(step(switchA, 13, seven[0], A)).rejects.toThrow('Du saknar behörighet för valt bolag.')
    expect(await observeSwitchT24ForSwitch(B, switchA)).toBeNull()
    guard.permissions = ['switching.read']
    as(A, actor)
    await expect(step(switchA, 13, seven[0])).rejects.toThrow('Forbidden')
    guard.permissions = ['switching.write']
    expect((await db().query(`SELECT 1 FROM ediel_switch_t24_processes WHERE switch_request_id = $1`, [switchA])).rows).toHaveLength(0)
    const html = renderToStaticMarkup(SwitchT24Panel({ companyId: A, switchRequestId: switchA, originalMessageId: await z03Of(switchA), canRecord: false, observed: await readSwitchT24Observation(A, switchA, true) }))
    expect(html).not.toContain('Registrera steg')
  })
})
