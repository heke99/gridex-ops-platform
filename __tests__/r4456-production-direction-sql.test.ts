// r4456: NY.61, PM.14
// The real migration, table definitions and object-batch comparator in PGlite. The protected source owner is a
// declared fixture port, so this proves the comparator, the link and the company boundary, not native authority.
import { createHash } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { resolveProdatDirection } from '@/lib/ediel/prodat/productDirection'
import { schemaBefore } from './helpers/forwardMigration'
import { productionDirectionSql, wireProjectionAfter, wireProjectionBefore, wireProjectionBeforeDirection, supplyScopeBeforeDirection } from './helpers/productionDirectionMigration'

type Json = Record<string, unknown>
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), SOURCE = id(3), ACTOR = id(4), ASSESSMENT = id(5), CUSTOMER_A = id(6), CUSTOMER_B = id(7)
const PRODUCTION = '735999100000000016', CONSUMPTION = '735999100000000023'
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const TARGET = 'gridex_prodat_object_batch.require_wire_projection_v1(text,jsonb,jsonb,text,uuid)'
let db: PGlite

// 640001 ändrar samma funktioner senare. Provet börjar före den.
const schema = schemaBefore('20270120640001_shared_grid_owner_scope.sql', '69e2cac0e50834de581a57c4fce4624f250ca94d')
const fn = (name: string) => {
  const start = schema.indexOf(`CREATE FUNCTION ${name}(`)
  const tail = schema.slice(start), quote = /\bAS (\$\w*\$)/.exec(tail)
  if (start < 0 || !quote) throw Error(`missing:${name}`)
  return tail.slice(0, tail.indexOf(`${quote[1]};`, quote.index + quote[0].length) + quote[1].length + 1)
}
/** The table as it was before the migration, also when a later capture already holds the new columns. */
const table = (name: string) => {
  const ddl = new RegExp(String.raw`CREATE TABLE public\.${name} \(.*?\n\);`, 's').exec(schema)?.[0]
  if (!ddl) throw Error(`missing:${name}`)
  return ddl.split('\n').filter(line => !/consumption_point_reference|consumption_metering_point_id|metering_points_consumption_point_check/.test(line)).join('\n')
}
const count = async (query: string, values: unknown[] = []) => (await db.query(query, values)).rows.length
const signature = async () => (await db.query<Json>(`SELECT to_jsonb(p)-'prosrc' meta,encode(sha256(convert_to(prosrc,'UTF8')),'hex') body FROM pg_proc p WHERE oid=$1::regprocedure`, [TARGET])).rows[0]

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE ROLE batch_owner;CREATE SCHEMA auth;CREATE SCHEMA extensions;
 CREATE SCHEMA gridex_received_sources;CREATE SCHEMA gridex_prodat_object_batch;CREATE SCHEMA gridex_utilts_binding;
 CREATE FUNCTION extensions.gen_random_bytes(n int) RETURNS bytea LANGUAGE sql AS $$SELECT substring(decode(md5(random()::text)||md5(random()::text),'hex') from 1 for n)$$;
 CREATE TABLE public.ediel_messages(id uuid PRIMARY KEY,company_id uuid,environment text,direction text,message_standard text,message_family text,message_code text,raw_payload text);
 CREATE TABLE gridex_received_sources.sources(source_message_id uuid PRIMARY KEY,company_id uuid,environment text,raw_payload text,payload_hash text,message_code text);
 CREATE TABLE gridex_received_sources.prodat_ignored_field_facets(canonical_assessment_id uuid PRIMARY KEY,company_id uuid,environment text,source_message_id uuid,source_payload_hash text,fields_text text,fields_hash text);
 CREATE TABLE public.application_fixture(source_id uuid,facet jsonb);CREATE TABLE public.grid_owners(id uuid PRIMARY KEY,company_id uuid,owner_code text);
 CREATE FUNCTION gridex_received_sources.require_prodat_application_objects_v1(uuid,uuid) RETURNS jsonb LANGUAGE sql AS $$SELECT facet FROM public.application_fixture WHERE source_id=$2$$;`)
  for (const name of ['public.gridex_new_public_resource_reference', 'public.gridex_normalize_facility_id', 'public.gridex_normalize_metering_point_id',
    'gridex_utilts_binding.wire_tokens_by_split_v1', 'gridex_received_sources.wire_tokens_bounded_v1', 'gridex_received_sources.closure_wire_tokens_v2', 'gridex_prodat_object_batch.raw_segments_v1']) await db.exec(fn(name))
  await db.exec(`${table('customer_sites')}\n${table('metering_points')}
 ALTER TABLE public.metering_points ADD PRIMARY KEY(id);
 CREATE UNIQUE INDEX metering_points_company_id_id_uidx ON public.metering_points(company_id,id);
 CREATE UNIQUE INDEX metering_points_company_ediel_reference_uk ON public.metering_points(company_id,ediel_reference) WHERE company_id IS NOT NULL AND ediel_reference IS NOT NULL;
 CREATE UNIQUE INDEX ux_metering_points_company_meter_id ON public.metering_points(company_id,normalized_metering_point_id) WHERE normalized_metering_point_id IS NOT NULL;`)
  await db.exec(wireProjectionBeforeDirection(fn('gridex_prodat_object_batch.require_wire_projection_v1')))
  await db.exec(`CREATE SCHEMA gridex_regulated_supply;SET check_function_bodies=off;${supplyScopeBeforeDirection(fn('gridex_regulated_supply.scope_v1'))}`)
  await db.exec(`ALTER FUNCTION ${TARGET} OWNER TO batch_owner;REVOKE ALL ON FUNCTION ${TARGET} FROM PUBLIC;ALTER FUNCTION ${TARGET} OWNER TO postgres`)
  const before = await signature()
  expect(before.body).toBe(wireProjectionBefore)
  await db.exec(productionDirectionSql); await db.exec('RESET check_function_bodies')
  const after = await signature()
  expect(after).toEqual({ meta: before.meta, body: wireProjectionAfter })
}, 60_000)
afterAll(() => db.close())
beforeEach(() => db.exec('DELETE FROM public.metering_points;DELETE FROM public.customer_sites;DELETE FROM public.grid_owners;DELETE FROM public.application_fixture;DELETE FROM gridex_received_sources.prodat_ignored_field_facets;DELETE FROM gridex_received_sources.sources;DELETE FROM public.ediel_messages'))

const insertPoint = (n: number, company: string, point: string, extra: Json = {}) => {
  const row: Json = { id: id(n), company_id: company, customer_id: company === A ? CUSTOMER_A : CUSTOMER_B, site_id: id(n + 500), meter_point_id: point, metering_point_id: point, ...extra }
  const keys = Object.keys(row)
  return db.query(`INSERT INTO public.metering_points(${keys.join(',')}) VALUES(${keys.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row))
}
const link = async (n: number) => (await db.query<{ link: string | null }>('SELECT consumption_metering_point_id link FROM public.metering_points WHERE id=$1', [id(n)])).rows[0].link
const production = { product_direction: 'production', measurement_type: 'production', metering_type: 'production', consumption_point_reference: CONSUMPTION }

describe('field 319 links production to its own company consumption point', () => {
  it.each(['consumption first', 'production first'])('%s', async order => {
    if (order === 'consumption first') await insertPoint(20, A, CONSUMPTION)
    await insertPoint(21, A, PRODUCTION, production)
    if (order === 'production first') { expect(await link(21)).toBeNull(); await insertPoint(20, A, CONSUMPTION) }
    expect(await link(21)).toBe(id(20))
    expect((await db.query('SELECT product_direction,measurement_type,consumption_metering_point_id FROM public.metering_points WHERE id=$1', [id(20)])).rows)
      .toEqual([{ product_direction: null, measurement_type: 'consumption', consumption_metering_point_id: null }])
  })

  it('two production points share one consumption point whose ediel_reference is its own id', async () => {
    await insertPoint(20, A, CONSUMPTION, { ediel_reference: CONSUMPTION })
    await insertPoint(21, A, PRODUCTION, production)
    await insertPoint(22, A, '735999100000000030', production)
    expect([await link(21), await link(22)]).toEqual([id(20), id(20)])
  })

  it('never links to a production point and never to itself', async () => {
    await insertPoint(20, A, CONSUMPTION, { product_direction: 'production', measurement_type: 'production' })
    await insertPoint(21, A, PRODUCTION, production)
    expect(await link(21)).toBeNull()
    for (const stated of [20, 21]) {
      await db.query('UPDATE public.metering_points SET consumption_metering_point_id=$1 WHERE id=$2', [id(stated), id(21)])
      expect(await link(21)).toBeNull()
    }
    // The other order: a production point that arrives later under the id in field 319 is not linked either.
    await insertPoint(22, A, '735999100000000030', { ...production, consumption_point_reference: '735999100000000047' })
    await insertPoint(23, A, '735999100000000047', { product_direction: 'production', measurement_type: 'production' })
    expect(await link(22)).toBeNull()
  })

  it('a changed reference is resolved again and a deleted consumption point only clears the link', async () => {
    await insertPoint(20, A, CONSUMPTION); await insertPoint(23, A, '735999100000000047'); await insertPoint(21, A, PRODUCTION, production)
    await db.query('UPDATE public.metering_points SET consumption_point_reference=$1 WHERE id=$2', ['735999100000000047', id(21)])
    expect(await link(21)).toBe(id(23))
    await db.query('DELETE FROM public.metering_points WHERE id=$1', [id(23)])
    expect((await db.query('SELECT company_id,consumption_point_reference,consumption_metering_point_id FROM public.metering_points WHERE id=$1', [id(21)])).rows)
      .toEqual([{ company_id: A, consumption_point_reference: '735999100000000047', consumption_metering_point_id: null }])
  })

  it('the link follows the id and direction of the consumption point, and a cleared reference clears it', async () => {
    const other = '735999100000000047', set = (column: string, value: string | null, n: number) => db.query(`UPDATE public.metering_points SET ${column}=$1 WHERE id=$2`, [value, id(n)])
    await insertPoint(20, A, CONSUMPTION); await insertPoint(21, A, PRODUCTION, production)
    await db.query('UPDATE public.metering_points SET meter_point_id=$1,metering_point_id=$1 WHERE id=$2', [other, id(20)]); expect(await link(21)).toBeNull()
    await db.query('UPDATE public.metering_points SET meter_point_id=$1,metering_point_id=$1 WHERE id=$2', [CONSUMPTION, id(20)]); expect(await link(21)).toBe(id(20))
    await set('product_direction', 'production', 20); expect(await link(21)).toBeNull()
    await set('product_direction', 'consumption', 20); expect(await link(21)).toBe(id(20))
    await set('consumption_point_reference', null, 21); expect(await link(21)).toBeNull()
  })

  it('company B with the same consumption id is never linked, in either order, and a stated link is never taken', async () => {
    await insertPoint(30, B, CONSUMPTION)
    await insertPoint(21, A, PRODUCTION, production)
    expect(await link(21)).toBeNull()
    await db.query('UPDATE public.metering_points SET measurement_type=$1 WHERE id=$2', ['consumption', id(30)])
    expect(await link(21)).toBeNull()
    await db.query('UPDATE public.metering_points SET consumption_metering_point_id=$1 WHERE id=$2', [id(30), id(21)]); expect(await link(21)).toBeNull()
    await insertPoint(22, A, '735999100000000030', { ...production, consumption_metering_point_id: id(30) }); expect(await link(22)).toBeNull()
    await insertPoint(20, A, CONSUMPTION); expect([await link(21), await link(22)]).toEqual([id(20), id(20)])
    // Behind the trigger the key itself still refuses another company's point.
    await db.exec('BEGIN;ALTER TABLE public.metering_points DISABLE TRIGGER metering_points_link_production_before_trg')
    await expect(db.query('UPDATE public.metering_points SET consumption_metering_point_id=$1 WHERE id=$2', [id(30), id(21)])).rejects.toThrow('metering_points_company_consumption_point_fk')
    await db.exec('ROLLBACK')
  })

  it('clients cannot call the link function', async () => {
    for (const role of ['anon', 'authenticated']) expect((await db.query<{ ok: boolean }>("SELECT has_function_privilege($1,'public.gridex_link_production_point_v1()','EXECUTE') ok", [role])).rows[0].ok).toBe(false)
  })
})

type Own = { point: string; code?: string; reason?: string; reference?: string }
type Batch = { raw: string; objects: Json[]; registers: Json[]; own: Own[] }
/** One received PRODAT with an object per entry. Field values are the ones the comparator reads itself. */
async function received(own: Own[]): Promise<Batch> {
  const body = ['BGM+Z04+DOC+9', 'NAD+FR+12345:160:SVK', 'NAD+DO+54321:160:SVK', ...own.flatMap(({ point, code, reason, reference }, index) => [
    `LIN+${index + 1}++${point}:::9`, ...(reason ? ['CCI++Z13', `CAV+${reason}`] : []), ...(code ? ['CCI++Z14', `CAV+:::${code}`] : []),
    'RFF+Z05:TES', ...(reference ? [`RFF+Z07:${reference}`] : []), 'NAD+UD+5566778899:SE1:260++Synthetic Customer'])]
  const raw = ["UNB+UNOC:3+54321:14+12345:14+261018:1200+I++23-DDQ-PRODAT", 'UNH+M+PRODAT:D:97A:UN:E2SE6A', ...body, `UNT+${body.length + 2}+M`, 'UNZ+1+I'].join("'") + "'"
  const { tokens, parts } = (await db.query<{ tokens: { tag: string; index: number }[]; parts: string[] }>(
    'SELECT gridex_received_sources.closure_wire_tokens_v2($1) tokens,gridex_prodat_object_batch.raw_segments_v1($1) parts', [raw])).rows[0]
  const lines = tokens.filter(token => token.tag === 'LIN')
  const objects = own.map(({ point }, i) => ({ objectId: point, identityAgency: '9', messageReference: 'M',
    registers: [{ segmentIndex: lines[i].index, lineIndex: i, lineNumber: String(i + 1), registerPosition: 1, registerIndex: null }] }))
  const registers = own.map(({ point }, i) => ({ meteringPointId: point, identityAgency: '9', lineSequenceNumber: String(i + 1), sourceOrder: i, registerIndex: null, annualConsumption: null,
    rawSegments: parts.slice(lines[i].index, tokens.find(token => token.index > lines[i].index && ['LIN', 'UNT'].includes(token.tag))!.index) }))
  await db.query("INSERT INTO public.ediel_messages VALUES($1,$2,'test','inbound','edifact','PRODAT','Z04',$3) ON CONFLICT(id) DO UPDATE SET raw_payload=excluded.raw_payload", [SOURCE, A, raw])
  await db.query("INSERT INTO gridex_received_sources.sources VALUES($1,$2,'test',$3,$4,'Z04') ON CONFLICT(source_message_id) DO UPDATE SET raw_payload=excluded.raw_payload,payload_hash=excluded.payload_hash", [SOURCE, A, raw, hash(raw)])
  await db.query('DELETE FROM public.application_fixture'); await db.query('INSERT INTO public.application_fixture VALUES($1,$2)', [SOURCE, { assessmentId: ASSESSMENT, sourcePayloadHash: hash(raw), objects }])
  await db.query("INSERT INTO gridex_received_sources.prodat_ignored_field_facets VALUES($1,$2,'test',$3,$4,'[]',$5) ON CONFLICT(canonical_assessment_id) DO UPDATE SET source_payload_hash=excluded.source_payload_hash", [ASSESSMENT, A, SOURCE, hash(raw), hash('[]')])
  return { raw, objects, registers, own }
}
const newShape = (batch: Batch, index: number, direction: string, change: Json = {}): Json => {
  const { point, reference } = batch.own[index]
  return { company_id: A, customer: { full_name: 'Synthetic Customer' }, site: { facility_id: point, site_type: direction },
    metering_point: { meter_point_id: point, measurement_type: direction, metering_type: direction, product_direction: direction, ediel_metering_point_id: point,
      grid_area_code: 'TES', grid_owner_ediel_id: '12345', ...(direction === 'production' ? { consumption_point_reference: reference ?? null } : {}), ...change },
    application: { payload_snapshot: { edielMessageId: SOURCE, prodatRegisters: [batch.registers[index]] } } }
}
const oldShape = (batch: Batch, index: number, direction: string | null): Json => {
  const { point, reference } = batch.own[index]
  return { ...newShape(batch, index, 'consumption'), site: { facility_id: point, ...(direction ? { site_type: direction } : {}) },
    metering_point: { meter_point_id: point, ediel_reference: reference ?? null, ...(direction ? { measurement_type: direction } : {}) } }
}
const compare = (batch: Batch, command: Json, index = 0, mode = 'create_new_customer') =>
  db.query(`SELECT ${TARGET.split('(')[0]}($1,$2,$3,$4,$5)`, [batch.raw, batch.objects[index], command, mode, ACTOR])

describe('the object batch comparator reads the same direction as TypeScript', () => {
  const codes = ['L633Q', 'L634Q', 'L635Q', 'L636Q', 'L637Q', 'L638Q', 'L641Q', 'L642Q', 'L651Q', 'L652Q', 'L639Q', 'L640Q', 'L653Q', 'L654Q', 'L917', 'L999Q', 'L918', '6109', undefined]
  it.each(codes.flatMap(code => ['Z22', 'Z70', undefined].map(reason => [code, reason] as const)))('242=%s 223=%s', async (code, reason) => {
    const batch = await received([{ point: PRODUCTION, code, reason }]), { direction } = resolveProdatDirection({ productCode: code, reasonForTransaction: reason })
    for (const tried of ['consumption', 'production']) {
      for (const command of [newShape(batch, 0, tried), oldShape(batch, 0, tried)]) {
        if (tried === direction) await expect(compare(batch, command)).resolves.toBeDefined()
        else await expect(compare(batch, command)).rejects.toThrow(direction ? 'prodat_object_batch_plan_direction_obsolete' : 'prodat_object_batch_direction_unknown')
      }
    }
  })
})

describe('object batch commands stay bound to the original', () => {
  const mixed = () => received([{ point: PRODUCTION, code: 'L635Q', reason: 'Z70', reference: CONSUMPTION }, { point: CONSUMPTION, code: 'L639Q', reason: 'Z22' }])

  it('accepts one production and one consumption object in the same message, and neither as the other', async () => {
    const batch = await mixed()
    await compare(batch, newShape(batch, 0, 'production')); await compare(batch, newShape(batch, 1, 'consumption'), 1)
    await expect(compare(batch, newShape(batch, 0, 'consumption'))).rejects.toThrow('plan_direction_obsolete')
    await expect(compare(batch, newShape(batch, 1, 'production'), 1)).rejects.toThrow('plan_direction_obsolete')
  })

  it.each(Object.entries({ metering_type: 'consumption', product_direction: 'consumption', ediel_metering_point_id: CONSUMPTION, grid_area_code: 'XXX', grid_owner_ediel_id: '99999',
    consumption_point_reference: '735999100000000047' }))('stops %s when it is not in the original', async (key, value) => {
    const batch = await mixed()
    await expect(compare(batch, newShape(batch, 0, 'production', { [key]: value }))).rejects.toThrow('prodat_object_batch_wire_meter_required')
  })

  it('stops an unknown key, an omitted reference, a half stated direction and field 319 as this point own reference', async () => {
    const batch = await mixed(), without = (key: string) => { const command = newShape(batch, 0, 'production'); delete (command.metering_point as Json)[key]; return command }
    await expect(compare(batch, newShape(batch, 0, 'production', { consumption_metering_point_id: id(20) }))).rejects.toThrow('meter_field_not_source_bound')
    for (const key of ['consumption_point_reference', 'metering_type']) await expect(compare(batch, without(key))).rejects.toThrow('wire_meter_required')
    await expect(compare(batch, newShape(batch, 0, 'production', { ediel_reference: CONSUMPTION }))).rejects.toThrow('wire_meter_required')
  })

  it('stops production on the consumption id', async () => {
    const batch = await received([{ point: CONSUMPTION, code: 'L635Q', reason: 'Z70', reference: CONSUMPTION }])
    await expect(compare(batch, newShape(batch, 0, 'production'))).rejects.toThrow('prodat_object_batch_production_own_id_required')
  })

  it('an old plan resumes only when every row it creates gets the direction of the original', async () => {
    const batch = await mixed()
    await compare(batch, oldShape(batch, 0, 'production'))
    await expect(compare(batch, oldShape(batch, 0, 'consumption'))).rejects.toThrow('plan_direction_obsolete')
    // The old update shape states no direction, so the row would get the column default: consumption.
    await compare(batch, oldShape(batch, 1, null), 1, 'update_existing_customer')
    await expect(compare(batch, oldShape(batch, 0, null), 0, 'update_existing_customer')).rejects.toThrow('plan_direction_obsolete')
    await compare(batch, { ...oldShape(batch, 0, null), existing_site_id: id(1), existing_metering_point_id: id(2) }, 0, 'update_existing_customer')
  })

  it('never states a direction for a selected point or site', async () => {
    const batch = await mixed(), selected = { existing_site_id: id(1), existing_metering_point_id: id(2) }
    await expect(compare(batch, { ...newShape(batch, 0, 'production'), ...selected }, 0, 'update_existing_customer')).rejects.toThrow('existing_direction_immutable')
    await expect(compare(batch, { ...oldShape(batch, 0, null), ...selected, site: { facility_id: PRODUCTION, site_type: 'production' } }, 0, 'update_existing_customer')).rejects.toThrow('existing_direction_immutable')
    for (const key of ['product_direction', 'metering_type', 'measurement_type', 'ediel_metering_point_id', 'grid_area_code', 'grid_owner_ediel_id', 'consumption_point_reference', 'consumption_metering_point_id']) {
      await expect(compare(batch, { ...oldShape(batch, 0, null), ...selected, metering_point: { meter_point_id: PRODUCTION, [key]: 'x' } }, 0, 'update_existing_customer')).rejects.toThrow('existing_direction_immutable')
    }
    await compare(batch, { ...oldShape(batch, 0, null), ...selected }, 0, 'update_existing_customer')
  })

  it('stops a selected point or site that has the opposite direction when the plan is saved', async () => {
    const batch = await mixed(), run = () => compare(batch, { ...oldShape(batch, 0, null), existing_site_id: id(50), existing_metering_point_id: id(51) }, 0, 'update_existing_customer')
    await db.query("INSERT INTO public.customer_sites(id,company_id,customer_id,facility_id,site_type) VALUES($1,$2,$3,$4,'production')", [id(50), A, CUSTOMER_A, PRODUCTION])
    await insertPoint(51, A, PRODUCTION, { product_direction: 'production' }); await run()
    await db.query("UPDATE public.metering_points SET product_direction='consumption'"); await expect(run()).rejects.toThrow('existing_direction_conflict')
    await db.query("UPDATE public.metering_points SET product_direction='production'"); await db.query("UPDATE public.customer_sites SET site_type='consumption'"); await expect(run()).rejects.toThrow('existing_direction_conflict')
    await db.query("UPDATE public.customer_sites SET site_type='mixed'"); await run()
  })

  it('stops when this company already has the id with another direction, and ignores company B', async () => {
    const batch = await mixed(), run = () => compare(batch, newShape(batch, 0, 'production'), 0, 'update_existing_customer')
    await insertPoint(30, B, PRODUCTION)
    await db.query("INSERT INTO public.customer_sites(id,company_id,customer_id,facility_id,site_type) VALUES($1,$2,$3,$4,'consumption')", [id(41), B, CUSTOMER_B, PRODUCTION]); await run()
    await insertPoint(20, A, PRODUCTION); await expect(run()).rejects.toThrow('existing_direction_conflict')
    await db.query('UPDATE public.metering_points SET product_direction=$1 WHERE id=$2', ['production', id(20)]); await run()
    await db.query("INSERT INTO public.customer_sites(id,company_id,customer_id,facility_id,site_type) VALUES($1,$2,$3,$4,'mixed')", [id(40), A, CUSTOMER_A, PRODUCTION])
    await expect(run()).rejects.toThrow('existing_direction_conflict')
  })

  it('refuses to patch a function it does not know and can be run again on its own result', async () => {
    const patch = productionDirectionSql.slice(productionDirectionSql.indexOf('DO $r4456_direction$'))
    const before = await signature(); await db.exec(patch); expect(await signature()).toEqual(before)
    await db.exec('BEGIN')
    await db.exec(`CREATE OR REPLACE FUNCTION gridex_prodat_object_batch.require_wire_projection_v1(raw text,own jsonb,command jsonb,mode text,actor uuid) RETURNS void LANGUAGE plpgsql AS $$BEGIN NULL;END$$`)
    await expect(db.exec(patch)).rejects.toThrow('r4456_direction_unknown_predecessor'); await db.exec('ROLLBACK')
    expect(await count("SELECT 1 FROM pg_trigger WHERE tgname LIKE 'metering_points_link_production%'")).toBe(2)
  })
})
