// r4456: R5.22, KQ7, NY.60, FK-PF-Z02L-223, FK-PF-Z05L-209, FK-PF-Z04A-209
// Ett meddelande med fler än 16 anläggningar: från mejl till svar i hela databasen, med ett utfall per anläggning.
import { readFileSync } from 'node:fs'
import { pendingConsumption } from './helpers/productionReference'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { mailIn, mailWire, startProdatMailStack, type MailObject } from './helpers/prodatMailStack'
import { clientA, clientB, noticeWire, smtpEnvironment, type Company } from './helpers/supplyReceptionStack'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, sendMail: vi.fn() }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: io.sendMail }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return { supabaseService: { from: client.from, rpc: (name: string, args?: Record<string, unknown>) => {
    const reply = Promise.resolve(client.rpc(name, args))
    return Object.assign(reply, { abortSignal: () => reply })
  } } }
})
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { isInterruption, readInTurn, takeTurn } from '@/lib/ediel/core/interruptedAnswers'
import { PRODAT_MAX_INSTALLATIONS, prodatRpcDeadlineMs, rememberMessageReading } from '@/lib/ediel/prodat/prodatLargeMessage'
import { parseUna } from '@/lib/ediel/core/una'

beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  io.db = await startProdatMailStack()
}, 300_000)
afterAll(() => io.db?.close())

const T = 600_000
const rows = async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await io.db.query<R>(sql, params)).rows
const answers = (id: string) => rows<{ id: string; company_id: string; family: string; outcome: string; raw: string }>(
  `select id,company_id,message_family family,ack_outcome outcome,raw_payload raw from ediel_messages where related_message_id=$1 order by message_family desc`, [id])
/** Radens nummer och utfall: `3 41/209`, eller `3 100` när raden godtas. */
const lines = (raw: string) => raw.split(/(?=ERC\+)/).slice(1).map(group => {
  const field = group.match(/FTX\+AAO\+\+(\d+)/)?.[1]
  return `${group.match(/RFF\+LI:([^']+)/)?.[1]?.split('-')[1]} ${group.match(/ERC\+(\d+)/)![1]}${field ? `/${field}` : ''}`
})
const many = (count: number, own: MailObject, wrong: Record<number, MailObject> = {}) => Array.from({ length: count }, (_, index) => wrong[index + 1] ?? own)
async function receive(own: Company, code: string, objects: MailObject[]) {
  const id = await mailIn(io.db, own, mailWire(own, { code, objects }))
  if (!id) throw Error('originalet_sparades_inte')
  await processInboundEdielMessage({ actorUserId: own.actor, edielMessageId: id })
  return id
}
const process = (own: Company, id: string) => processInboundEdielMessage({ actorUserId: own.actor, edielMessageId: id })

describe('fler än 16 anläggningar besvaras var för sig', () => {
  it.each([[17], [20], [120]])('%i anläggningar utan fel tas emot, prövas och får positiv CONTRL', async count => {
    const id = await receive(clientA, 'Z02', many(count, { reason: 'Z22' })), sent = await answers(id)
    expect(sent.map(answer => `${answer.family} ${answer.outcome} ${answer.company_id === clientA.id}`)).toEqual(['CONTRL positive true'])
    const [{ n }] = await rows<{ n: number }>(`select jsonb_array_length(facts_text::jsonb#>'{registerValidation,objects}') n from gridex_received_sources.validation_assessments where source_message_id=$1`, [id])
    expect(n).toBe(count)
    await process(clientA, id)
    expect(await answers(id)).toEqual(sent)
  }, T)

  it.each([[17], [20], [120]])('%i anläggningar utan fält 209 avvisas på var sin rad, och en omkörning ger inget nytt', async count => {
    const id = await receive(clientA, 'Z05', many(count, { reason: 'Z22', point: null })), sent = await answers(id)
    expect(sent.map(answer => `${answer.family} ${answer.outcome}`)).toEqual(['CONTRL positive', 'APERAK negative'])
    expect(lines(sent[1].raw)).toEqual(Array.from({ length: count }, (_, index) => `${index + 1} 41/209`))
    await process(clientA, id)
    expect(await answers(id)).toEqual(sent)
  }, T)

  it('blandat rätt och fel: bara raderna med fel undertyp avvisas', async () => {
    const id = await receive(clientA, 'Z05', many(20, { reason: 'Z22' }, { 2: { reason: 'Z99' }, 17: { reason: null }, 20: { reason: 'Z99' } }))
    const [, answer] = await answers(id)
    expect(answer.outcome).toBe('negative')
    expect(lines(answer.raw)).toEqual(['2 42/223', '17 41/223', '20 42/223'])
  }, T)

  it.each([['A', 17], ['D', 20]] as const)('Z04%s med %i anläggningar får ett kvitto och ett positivt svar för varje rad', async (subtype, count) => {
    // PM.13 requires the referenced consumption point to exist at the recipient.
    if (subtype === 'D') await pendingConsumption(io.db, clientA, '735123456789012352')
    const id = await mailIn(io.db, clientA, noticeWire(clientA, { subtype, count, reference: `ANTAL${subtype}`, document: '202612221200', start: '202701150000' }))
    await process(clientA, id!)
    const sent = await answers(id!)
    expect(sent.map(answer => `${answer.family} ${answer.outcome}`)).toEqual(['CONTRL positive', 'APERAK positive'])
    expect(lines(sent[1].raw)).toEqual(Array.from({ length: count }, (_, index) => `${index ? index + 1 : undefined} 100`))
    const receipts = () => rows<{ n: number }>(`select count(*)::int n from gridex_received_sources.supply_reception_receipts where source_message_id=$1`, [id])
    expect(await receipts()).toEqual([{ n: count }])
    await process(clientA, id!)
    expect(await answers(id!)).toEqual(sent)
    expect(await receipts()).toEqual([{ n: count }])
  }, T)

  it('ett annat bolag kan varken behandla eller läsa det stora meddelandet', async () => {
    const id = await mailIn(io.db, clientA, mailWire(clientA, { code: 'Z05', objects: many(20, { reason: 'Z22', point: null }) }))
    await expect(process(clientB, id!)).rejects.toThrow()
    expect(await answers(id!)).toEqual([])
  }, T)

  it('999 är gränsen: ett meddelande med 1000 är ett syntaxfel, och databasen har samma gräns', async () => {
    expect(PRODAT_MAX_INSTALLATIONS).toBe(999)
    const id = await mailIn(io.db, clientA, mailWire(clientA, { code: 'Z05', objects: many(1000, { reason: 'Z22' }) }))
    await process(clientA, id!)
    expect((await answers(id!)).map(answer => `${answer.family} ${answer.outcome}`)).toEqual(['CONTRL negative'])
    expect(await rows('select 1 from gridex_received_sources.prodat_application_facets where source_message_id=$1', [id])).toEqual([])
    expect(await rows(`select 1 from pg_proc where proname='append_validation_before_reference_profile_v1' and prosrc like '%> 999 THEN RAISE EXCEPTION ''prodat_installation_limit_exceeded''%'`)).toHaveLength(1)
  }, T)
})

// 1.14: samma prov som körs i den riktiga databasen. Ett tomt original och ett med bara blanktecken sparas oförändrade med sitt eget kontrollvärde.
it('mottagna original sparas byte för byte, även tomma', async () => {
  // Provstacken saknar en del av gallringens egna klasser, som ett nytt bolag behöver.
  const classes = readFileSync('supabase/migrations/20261001012305_ediel_customer_record_class_retention.sql', 'utf8').match(/^INSERT INTO gridex_ediel_retention\.record_class_catalog[\s\S]*?;$/m)![0].replace(/;$/, ' on conflict do nothing;')
  const service = 'sparat_som_tjanst'
  const script = readFileSync('scripts/ediel-inbound-prodat-source-regression.sql', 'utf8')
    .replace(/^begin;$/m, () => `begin;${classes}`)
    .replace(/^select (pg_temp\.source_row\(.*\)) as service_source_id \\gset$/m, `select set_config('prov.${service}',$1::text,true);`)
    // Provstacken har profilen för Z04A. Vilken profil raden bär påverkar inte hur originalet sparas.
    .replace('PRODAT:Z04:L:26.A:r3', 'PRODAT:Z04:A:26.A:r3')
    .replace(":'service_source_id'::uuid", `current_setting('prov.${service}')::uuid`)
  expect(script).not.toContain('\\gset')
  try {
    const results = (await io.db.exec(script)).flatMap(result => result.rows as { name?: string; passed?: boolean }[]).filter(row => row.name)
    expect(results.filter(row => !row.passed)).toEqual([])
    expect(results).toHaveLength(63)
  } finally { await io.db.exec('rollback') }
}, T)

describe('den snabba läsningen ger samma svar som den gamla', () => {
  /** Filer med frisläppta tecken, tomma element, radbyten, egna skiljetecken och brutna slut. */
  function files() {
    let seed = 44_56
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
    const pieces = ['A', '1', '', '?+', '??', "?'", '?:', ' ', 'Å', '+', ':', '++', '::', 'x'.repeat(40), '?x']
    return Array.from({ length: 400 }, (_, index) => {
      const una = index % 4 === 0 ? "UNA:+.? '" : '', gap = index % 5 === 0 ? '\r\n' : ''
      const body = Array.from({ length: 1 + next(8) }, () => `${['UNB', 'UNH', 'LIN', 'RFF', 'FTX', 'uN1', 'UNT'][next(7)]}${next(9) ? '+' : ''}${Array.from({ length: next(6) }, () => pieces[next(pieces.length)]).join('')}`).join(`'${gap}`)
      return `${una}${body}${next(6) ? "'" : ''}${next(12) ? '' : "''"}`
    })
  }
  /** Text som inte är en fil: tom, bara blanktecken, avklippt, skräp, udda skiljetecken och mycket lång. */
  const odd = ['', ' ', ' \t\r\n', '\r\n', "'", "'''", '?', "?'", 'UNA', 'UNA:+', "UNA:+.? '", "UNA:+.? '\r\n", 'UNA:+.? \n', "UNA++++++UNB+", 'UNB', 'UNB+UNOC:3+12345', "UNA:+.? 'UNB+UN",
    "UNA^|.? ~UNB|UNOC^3|1^14|2^14|261222^1200|R~UNH|1|PRODAT^D^97A^UN^E2SE6A~", 'hej detta är ingen fil', '{"a":[1,2]}', '\u0001\u0002\u0003\u0004', "UNB+\u0001\u0004'UNH+1'", 'x'.repeat(40_000), ' '.repeat(40_000), '\r\n'.repeat(20_000), "'".repeat(40_000)]
  it('uppdelningen i segment är lika för 400 filer och för text som inte är en fil, även de som nekas', async () => {
    const wires: (string | null)[] = [null, ...odd, ...files(), mailWire(clientA, { code: 'Z02', objects: many(30, { reason: 'Z22' }) })]
    const read = async (fast: boolean) => io.db.transaction(async tx => {
      if (!fast) await tx.exec(`create or replace function gridex_utilts_binding.wire_tokens_by_split_v1(p_body text,component_sep text,data_sep text,release_char text,terminator text,max_segments integer,max_lines integer) returns jsonb language sql immutable as 'select null::jsonb';
        create or replace function gridex_ediel_technical_ack.envelope_segments_v1(p_body text,release_char text,terminator text) returns text language sql immutable as 'select p_body'`)
      await tx.exec(`create function pg_temp.try_v1(own text,raw text) returns text language plpgsql as $$ declare r text;begin execute format('select %s($1)::text',own) into r using raw;return coalesce(r,'null');exception when others then return sqlerrm;end $$`)
      const found = (await tx.query(`select n,pg_temp.try_v1('gridex_utilts_binding.wire_tokens_v1',w) a,pg_temp.try_v1('gridex_received_sources.closure_wire_tokens_v2',w) b,pg_temp.try_v1('gridex_ediel_technical_ack.envelope',w) c
        from jsonb_array_elements_text($1::jsonb) with ordinality x(w,n) order by n`, [JSON.stringify(wires)])).rows as { a: string; c: string }[]
      await tx.rollback()
      return found
    })
    const fast = await read(true)
    expect(fast).toEqual(await read(false))
    // Tom text och bara blanktecken är inget fel i läsningen: den svarar att det inte finns något kuvert.
    expect(fast.slice(0, 5).map(row => row.c)).toEqual(Array(5).fill('null'))
    expect(fast.filter(row => row.a.startsWith('[')).length).toBeGreaterThan(50)
  }, T)

  it('alla anläggningar på en gång och en i taget ger samma utfall', async () => {
    const wire = mailWire(clientA, { code: 'Z05', objects: many(18, { reason: 'Z22', point: null }, { 3: { reason: 'Z22' }, 5: { reason: 'Z22', point: null, references: [] } }) })
    const id = await mailIn(io.db, clientA, wire)
    const [{ apart, together }] = await rows<{ apart: string[]; together: string[] }>(`with t as (select x from jsonb_array_elements(gridex_received_sources.closure_wire_tokens_v2($1)) x),
      o as (select jsonb_build_object('messageIndex',0,'messageReference',(select x#>>'{elements,1,0}' from t where x->>'tag'='UNH'),'objectId',nullif(x#>>'{elements,3,0}',''),'identityAgency',nullif(x#>>'{elements,3,3}',''),'disposition','rejected','reasons','["x"]'::jsonb,
        'registers',jsonb_build_array(jsonb_build_object('lineIndex',(row_number() over(order by (x->>'index')::int))-1,'lineNumber',x#>>'{elements,1,0}','registerIndex',null,'registerPosition',1,'segmentIndex',x->'index'))) o from t where x->>'tag'='LIN')
      select (select array_agg(o#>>'{registers,0,lineNumber}' order by (o#>>'{registers,0,segmentIndex}')::int) from o where gridex_received_sources.rejected_identity_scope_v1($1,o)) apart,
       (select array_agg(o#>>'{registers,0,lineNumber}' order by (o#>>'{registers,0,segmentIndex}')::int) from o where gridex_received_sources.rejected_identity_scopes_v1($1,(select jsonb_agg(o) from o)) ? (o#>>'{registers,0,segmentIndex}')) together`, [wire])
    expect(id).toBeTruthy()
    expect(together).toEqual(apart)
    expect(together).toEqual(Array.from({ length: 18 }, (_, index) => String(index + 1)).filter(line => line !== '3' && line !== '5'))
  }, T)

  it('ett blankt land sist i en adress stoppar inte ett Z02 (GR.08), oavsett storlek', async () => {
    const read = async (count: number) => {
      const clean = mailWire(clientB, { code: 'Z02', objects: many(count, { reason: 'Z22' }) }), blank = clean.replaceAll(/(NAD\+(?:UD|IT)[^']*\+)SE'/g, "$1 '")
      expect(blank).not.toBe(clean)
      const [{ ok, lines }] = await rows<{ ok: boolean; lines: number }>(`select gridex_ack_authority.wire_v1($1) is not null ok,
        (select count(*)::int from jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1($1))) t where t->>'tag'='LIN') lines`, [blank])
      return { ok, lines, big: blank.length > 262144 }
    }
    expect(await read(2)).toEqual({ ok: true, lines: 2, big: false })
    expect(await read(999)).toEqual({ ok: true, lines: 999, big: true })
  }, T)

  it('en anläggning som får saknas (Z14N) känns igen likadant en i taget och alla på en gång', async () => {
    const wire = mailWire(clientB, { code: 'Z14', objects: many(18, { reason: 'Z96', point: null }, { 3: { reason: 'S17' }, 5: { reason: 'Z96' }, 7: { reason: 'Z99', point: null } }) })
    const [{ apart, together }] = await rows<{ apart: string[]; together: string[] }>(`with t as (select x from jsonb_array_elements(gridex_received_sources.closure_wire_tokens_v2($1)) x),
      o as (select (x->>'index')::int n,x#>>'{elements,1,0}' line,jsonb_build_object('messageIndex',0,'messageReference',(select x#>>'{elements,1,0}' from t where x->>'tag'='UNH'),'objectId',null,'identityAgency',null,
        'registers',jsonb_build_array(jsonb_build_object('lineIndex',(row_number() over(order by (x->>'index')::int))-1,'lineNumber',x#>>'{elements,1,0}','registerIndex',null,'registerPosition',1,'segmentIndex',x->'index'))) o from t where x->>'tag'='LIN'),
      every as materialized (select gridex_received_sources.identity_omission_scopes_v1($1,(select jsonb_agg(o) from o)) e)
      select (select array_agg(line order by n) from o where gridex_received_sources.identity_omission_scope_v1($1,o)) apart,(select array_agg(line order by n) from o,every where e ? n::text) together`, [wire])
    expect(together).toEqual(apart)
    expect(together).toEqual(Array.from({ length: 18 }, (_, index) => String(index + 1)).filter(line => !['3', '5', '7'].includes(line)))
  }, T)

  it('varje avslut läses med sin egen anläggning, aldrig hela meddelandet', async () => {
    const id = await receive(clientA, 'Z05', many(18, { reason: 'Z22' }))
    const found = await rows<{ point: string; own: string; same: boolean; n: number }>(`with a as (select m.raw_payload raw,f.application_facts_text::jsonb->'objects' objects from gridex_received_sources.prodat_application_facets f join ediel_messages m on m.id=f.source_message_id where m.id=$1),
      w as (select o,gridex_received_sources.supply_wires_for_scopes_v1(raw,objects)->(o#>>'{registers,0,segmentIndex}') many,gridex_received_sources.supply_wire_for_scope_v1(raw,o) single from a,jsonb_array_elements(objects) o)
      select o->>'objectId' point,many#>>'{objects,0,point}' own,many=single same,jsonb_array_length(many->'objects') n from w`, [id])
    expect(found).toHaveLength(18)
    expect(found.every(row => row.same && row.n === 1 && row.own === row.point)).toBe(true)
    // Verkställandet får inte läsa alla anläggningar som om de vore en.
    expect(await rows(`select 1 from pg_proc where proname in('other_supply_scope_effect_v1','other_supply_scope_effect_read_v1','normal_switch_scope_effect_read_v1') and prosrc like '%wire:=gridex_received_sources.normal_switch_wire_v1(m.raw_payload)%'`)).toEqual([])
  }, T)

  it('en läsning som minns ger nytt svar när innehållet ändras', () => {
    const read = vi.fn((source: readonly unknown[]) => ({ last: source.at(-1) })), remembered = rememberMessageReading(read), una = parseUna(null)
    const source: unknown[] = Array.from({ length: 150 }, (_, index) => index)
    expect(remembered(source, una, null).last).toBe(149)
    expect(remembered([...source], una, null).last).toBe(149)
    expect(read).toHaveBeenCalledTimes(1)
    source[149] = 'ändrad'
    expect(remembered(source, una, null).last).toBe('ändrad')
    expect([prodatRpcDeadlineMs('x', 2000), prodatRpcDeadlineMs('x'.repeat(70_000), 2000)]).toEqual([2000, 125_000])
  })

  it('ett stort meddelande läses före låsen: samma läsning, ny när texten ändras, och borta när anropet är klart', async () => {
    const readers = [
      'gridex_utilts_binding.wire_tokens_v1(raw)', 'gridex_received_sources.wire_tokens_bounded_v1(raw,10000)',
      'gridex_ack_authority.wire_v1(raw)', 'gridex_ediel_technical_ack.envelope(raw)',
      'gridex_ediel_ack_guide.original_parties_v1(raw)', 'gridex_received_sources.normal_switch_wire_v1(raw)',
    ]
    const read = async (raw: string, db: Pick<PGlite, 'query'> = io.db) =>
      (await db.query(`select ${readers.map((own, index) => `md5(${own}::text) r${index}`)} from (select $1::text raw)own`, [raw])).rows
    const wire = mailWire(clientA, { code: 'Z05', objects: many(200, { reason: 'Z22' }) }), changed = wire.replace(/-7'/, "-7X'")
    expect(wire.length).toBeGreaterThan(32_768)
    const plain = [await read(wire), await read(changed)]
    expect(plain[0]).not.toEqual(plain[1])
    await io.db.transaction(async tx => {
      await tx.query('select gridex_utilts_binding.prepare_readings_v1($1,true)', [wire])
      const cached = await tx.query<{ reader: string }>(`select reader from gridex_utilts_binding.prepared_readings
        where transaction_id=pg_current_xact_id() and content_sha256=sha256(convert_to($1,'UTF8'))`, [wire])
      expect(cached.rows.map(row => row.reader).sort()).toEqual(readers.map(own => own.split('(')[0]).sort())
      expect([await read(wire, tx), await read(changed, tx)]).toEqual(plain)
    })
    expect(await rows('select count(*)::int n from gridex_utilts_binding.prepared_readings')).toEqual([{ n: 0 }])
    // En läsning från en annan transaktion används aldrig.
    await rows(`insert into gridex_utilts_binding.prepared_readings(transaction_id,reader,content_sha256,reading) select '3','gridex_utilts_binding.wire_tokens_v1',sha256(convert_to($1,'UTF8')),'[]'`, [wire])
    expect(await read(wire)).toEqual(plain[0])
  }, T)

  it('varje anrop som låser meddelandena för alla bolag läser det stora meddelandet först', async () => {
    // read_v1 delegerar hela läsningen till check_v1, som även anropas direkt när ett svar skapas.
    const [{ body }] = await rows<{ body: string }>(`select prosrc body from pg_proc
      where oid='gridex_ediel_ack_replay.read_v1(uuid,text,uuid,uuid,text,text,text)'::regprocedure`)
    expect(body.replace(/\s+/g, '')).toBe('BEGINRETURNgridex_ediel_ack_replay.check_v1(c,env,source_id,actor,family,sequence_field,sequence_value,true);END')
    const order = await rows<{ f: string; ok: boolean }>(`select p.oid::regproc::text f,strpos(prosrc,'prepare_message_v1(') between 1 and least(nullif(strpos(prosrc,'LOCK TABLE'),0),nullif(strpos(prosrc,'lock_graph_v1('),0),nullif(strpos(prosrc,'PERFORM gridex_supply'),0),nullif(strpos(prosrc,'lock_current_graph_v2('),0),
      nullif(strpos(prosrc,'read_business_original_v1('),0),nullif(strpos(prosrc,'check_business_original_v1('),0),nullif(strpos(prosrc,'lock_prodat_execution_actor_graph_v1('),0)) ok from pg_proc p where p.oid::regproc::text=any($1) order by 1`,
    [['gridex_ediel_ack_replay.create_v1', 'gridex_ediel_ack_replay.create_scope_v2', 'gridex_ediel_ack_replay.check_v1', 'gridex_ediel_ack_replay.read_scope_v2',
      'gridex_read_outbound_acks_for_source_v2', 'gridex_read_outbound_acks_for_series_v1', 'ediel_read_prodat_bilateral_source_capability_v1',
      'gridex_received_sources.append_prodat_validation_v6', 'ediel_apply_supply_source_v1']])
    expect(order).toHaveLength(9)
    expect(order.filter(own => !own.ok)).toEqual([])
  }, T)

  it('bara servern når de nya funktionerna, och bara de stora anropen har längre tid', async () => {
    const open = await rows(`select p.oid::regprocedure::text f from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join unnest(array['anon','authenticated','service_role']) r
      where n.nspname like 'gridex%' and p.proname in('wire_tokens_by_split_v1','envelope_segments_v1','rejected_identity_scopes_v1','identity_omission_scopes_v1','identity_omission_from_segments_v1','supply_wire_from_segments_v1','supply_wires_for_scopes_v1',
       'normal_switch_scope_effect_read_v1','other_supply_scope_effect_read_v1','answer_groups_v1','objects_by_v1',
       'original_parties_v1','prepared_reading_v1','prepare_readings_v1','prepare_message_v1','remember_reading_v1','readings_key_v1','object_names_v1','drop_prepared_reading_v1','prodat_installations_v1','prodat_answer_obstacle_v1') and has_function_privilege(r,p.oid,'execute')`)
    expect(open).toEqual([])
    expect(await rows(`select r from unnest(array['anon','authenticated','service_role']) r where has_table_privilege(r,'gridex_utilts_binding.prepared_readings','select,insert,update,delete')`)).toEqual([])
    const extended = await rows<{ fn: string }>(`select oid::regprocedure::text fn from pg_proc where 'statement_timeout=120s'=any(proconfig)`)
    const bulkApprovals = [
      'ediel_grid_owner_send_approve_v1(uuid,uuid,text)',
      'gridex_approve_metering_mail_proposal_v1(uuid,uuid,uuid,text)',
      'gridex_metering_mail_auto_approve_v1(uuid,uuid,text)',
      'gridex_metering_mail_set_billing_gates_v1(uuid,jsonb)',
    ]
    for (const fn of bulkApprovals) {
      expect(await rows(`select r from unnest(array['anon','authenticated','service_role']) r
        where has_function_privilege(r, $1::regprocedure, 'execute')`, ['public.' + fn])).toEqual([{ r: 'service_role' }])
    }
    expect(extended.map(row => row.fn).sort()).toEqual([
      ...bulkApprovals,
      'ediel_apply_supply_source_v1(uuid,uuid,uuid)',
      'ediel_create_assigned_prodat_header_negative_v1(uuid,text,uuid,uuid,uuid,text,text)',
      'ediel_create_outbound_ack_atomic_v1(uuid,text,uuid,text,uuid,text,text,text,text,jsonb,jsonb)',
      'ediel_create_outbound_ack_scope_atomic_v2(uuid,text,uuid,text,uuid,text,text,jsonb,jsonb)',
      'ediel_read_outbound_ack_replay_v1(uuid,text,uuid,uuid,text,text,text)',
      'ediel_read_prodat_application_objects_v1(uuid,uuid)',
      'ediel_read_prodat_structural_final_response_v1(uuid,uuid,integer[])',
      'ediel_record_supply_reception_v1(uuid,uuid,text,text,timestamp with time zone,boolean,boolean)',
      'gridex_read_outbound_acks_for_series_v1(uuid,text,uuid,text,text[])',
      'gridex_read_outbound_acks_for_source_v2(uuid,text,uuid,text)',
      'gridex_record_prodat_source_validation_v6(uuid,text,uuid,text,text,text,text,text,text,text)',
    ].sort())
  }, T)
})

describe('ett stort meddelande stör inte de andra i samma jobb', () => {
  it('det behandlas ensamt, i den ordning det kom, och ett fel släpper fram nästa', async () => {
    const seen: string[] = [], wait = (ms: number) => new Promise(done => setTimeout(done, ms)), large = 'x'.repeat(70_000)
    const run = (name: string, raw: string, fail = false) => takeTurn(raw, async waited => { seen.push(`${name} in${waited ? ' efter väntan' : ''}`); await wait(20); seen.push(`${name} ut`); if (fail) throw Error(name) })
    const all = await Promise.allSettled([run('liten 1', 'x'), run('liten 2', 'x'), run('stor 1', large, true), run('stor 2', large), run('liten 3', 'x')])
    expect(all.map(own => own.status)).toEqual(['fulfilled', 'fulfilled', 'rejected', 'fulfilled', 'fulfilled'])
    expect(seen).toEqual(['liten 1 in', 'liten 2 in', 'liten 1 ut', 'liten 2 ut', 'stor 1 in efter väntan', 'stor 1 ut', 'stor 2 in efter väntan', 'stor 2 ut', 'liten 3 in efter väntan', 'liten 3 ut'])
    await run('liten 4', 'x')
    expect(seen.slice(-2)).toEqual(['liten 4 in', 'liten 4 ut'])
  })

  it('uppgiften finns innan ett stort meddelande behandlas, och det läses om efter en väntan', async () => {
    const steps: string[] = [], large = { raw_payload: 'x'.repeat(70_000) }, small = { raw_payload: 'x' }
    const run = (name: string, message: typeof large) => readInTurn(async () => { steps.push(`${name} läst`); return message }, async () => { steps.push(`${name} uppgift`) }, async () => { steps.push(`${name} behandlat`) })
    await run('litet', small)
    await run('stort', large)
    expect(steps.splice(0)).toEqual(['litet läst', 'litet behandlat', 'stort läst', 'stort uppgift', 'stort behandlat'])
    await Promise.all([run('a', large), run('b', large)])
    expect(steps.filter(step => step.startsWith('b'))).toEqual(['b läst', 'b uppgift', 'b läst', 'b behandlat'])
  })
  it('ett bolag utan rätt till meddelandet ger ingen uppgift i förväg', async () => {
    const id = (await mailIn(io.db, clientA, mailWire(clientA, { code: 'Z05', objects: many(400, { reason: 'Z22' }) })))!
    await expect(process(clientB, id)).rejects.toThrow()
    expect(await rows(`select 1 from customer_operation_tasks where metadata->>'edielMessageId'=$1`, [id])).toEqual([])
  }, T)

  it('bara lås och tidsgränser är avbrott, inte ett nej', () => {
    const cause = (inner: unknown) => new Error('ediel_common_header_rejection_basis_required', { cause: inner })
    expect([{ code: '55P03' }, { code: '57014' }, cause({ message: 'TimeoutError: The operation was aborted due to timeout', code: '' }), new Error('prodat_canonical_source_validation_unconfirmed')].map(isInterruption)).toEqual([true, true, true, true])
    expect([{ code: '42501' }, { code: '23505' }, cause({ code: 'P0001', message: 'ediel_technical_ack_basis_required' }), null].map(isInterruption)).toEqual([false, false, false, false])
  })
})

// PGlite har en enda process och visar process 0 som NULL i pg_locks.
// Tiden börjar efter låsanropet. Den sista läsningen görs innan COMMIT och
// första tidsstämpeln därefter ger en övre gräns inklusive avslut av transaktionen.
it('mäter tiden med kvittensens tabellås för en läsning av 999 anläggningar', async () => {
  const raw = mailWire(clientA, { code: 'Z05', objects: many(999, { reason: 'Z22' }) })
  const held = await io.db.transaction(async tx => {
    await tx.query('select gridex_utilts_binding.prepare_readings_v1($1,true)', [raw])
    await tx.exec('select gridex_ediel_ack_replay.lock_current_graph_v2()')
    const stamp = async () => (await tx.query<{ ms: number; locked: boolean }>(`
      select extract(epoch from clock_timestamp())::float8*1000 ms,exists(
        select from pg_locks where pid is not distinct from nullif(pg_backend_pid(),0) and granted and mode='ShareLock'
          and relation='gridex_received_sources.validation_assessments'::regclass
      ) locked`)).rows[0]
    const start = await stamp()
    const result = await tx.query<{ n: number; ack: boolean; cached: boolean }>(`
      select count(*)::int n, gridex_ack_authority.wire_v1($1) is not null ack,
        gridex_utilts_binding.prepared_reading_v1('gridex_utilts_binding.wire_tokens_v1',$1) is not null cached
      from gridex_received_sources.prodat_installations_v1(gridex_utilts_binding.wire_tokens_v1($1))`, [raw])
    return { start, end: await stamp(), measured: result.rows }
  })
  const [released] = await rows<{ ms: number; locked: boolean }>(`
    select extract(epoch from clock_timestamp())::float8*1000 ms,exists(
      select from pg_locks where pid is not distinct from nullif(pg_backend_pid(),0) and granted and mode='ShareLock'
        and relation='gridex_received_sources.validation_assessments'::regclass
    ) locked`)
  expect(held.measured).toEqual([{ n: 999, ack: true, cached: true }])
  expect([held.start.locked, held.end.locked, released.locked]).toEqual([true, true, false])
  const readingMs = held.end.ms - held.start.ms
  const throughCommitMs = released.ms - held.start.ms
  expect(throughCommitMs).toBeGreaterThanOrEqual(readingMs)
  console.info('PRODAT 999', { readingMs, throughCommitMs })
}, T)

// The isolated 999-object test needs its own snapshot and can run for several minutes.
// GRIDEX_PRODAT_LARGE_WIRE=1 vitest run r4456-prodat-antal.test.ts -t '25.2 tar'
it.runIf(globalThis.process.env.GRIDEX_PRODAT_LARGE_WIRE === '1')('25.2 tar emot 999 anläggningar och bevarar sista LIN efter segment 8192', async () => {
  const { applyForwardMigration } = await import('./helpers/forwardMigration')
  const { inspectDurableReceivedSourceInventory } = await import('@/lib/ediel/utilts/receivedSourceInventory')
  // Inventeringen omfattar alla original i bolaget. Ett tidigare gränsprov med 1000 anläggningar
  // överskrider inventeringens bytegräns och skulle göra även de övriga originalen otillgängliga.
  if ((await rows('select 1 from gridex_received_sources.sources where company_id=$1 limit 1', [clientA.id])).length) {
    await io.db.close()
    io.db = await startProdatMailStack()
  }
  await applyForwardMigration(io.db, '20270120648001_received_discovery_segment_index')
  await io.db.exec('insert into gridex_received_sources.epoch(singleton) values(true) on conflict do nothing')
  const raw = mailWire(clientA, { code: 'Z05', reference: 'A', objects: many(999, { reason: 'Z22' }) })
    .replaceAll('Synthetic Customer', 'Test').replaceAll('Street', 'Gata')
  const id = await mailIn(io.db, clientA, raw)
  expect(id).toBeTruthy()
  const [{ snapshot }] = await rows<{ snapshot: { cutoffAt: string; snapshotId: string; snapshotHash: string } }>(
    `select gridex_received_sources.open_snapshot($1,'test',clock_timestamp()) as snapshot`, [clientA.id])
  const inventory = inspectDurableReceivedSourceInventory({
    companyId: clientA.id, environment: 'test', cutoffAt: snapshot.cutoffAt, snapshot,
  })
  const source = inventory.sources.find(item => item.sourceMessageId === id)
  expect(source?.status).toBe('enumerated')
  expect(source?.occurrences).toHaveLength(999)
  expect(source?.occurrences[998].segmentIndex).toBeGreaterThan(8192)
  const append = () => rows(`select gridex_received_sources.append_discovery(
    $1,'test',$2,$3,'physical-lin-inventory-v1',$4)->>'attemptId' as attempt`,
    [clientA.id, snapshot.snapshotId, snapshot.snapshotHash, JSON.stringify(inventory)])
  expect(await append()).toEqual([{ attempt: expect.any(String) }])
  if (!source) throw new Error('missing_source')
  source.occurrences[998].segmentIndex = 65536
  await expect(append()).rejects.toThrow('received_discovery_observation_shape')
  await process(clientA, id!)
  expect((await answers(id!)).map(a => [a.family, a.outcome])).toEqual([['CONTRL', 'positive']])
  expect(await rows(`select jsonb_array_length(facts_text::jsonb#>'{registerValidation,objects}') n
    from gridex_received_sources.validation_assessments where source_message_id=$1`, [id])).toEqual([{ n: 999 }])
}, 1_800_000)
