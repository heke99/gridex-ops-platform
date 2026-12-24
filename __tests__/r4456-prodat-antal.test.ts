// r4456: R5.22, KQ7, NY.60, FK-PF-Z02L-223, FK-PF-Z05L-209, FK-PF-Z04A-209
// Ett meddelande med fler än 16 anläggningar: från mejl till svar i hela databasen, med ett utfall per anläggning.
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
import { PRODAT_MAX_INSTALLATIONS, prodatRpcDeadlineMs, rememberMessageReading } from '@/lib/ediel/prodat/prodatLargeMessage'
import { parseUna } from '@/lib/ediel/core/una'

beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  io.db = await startProdatMailStack(['20261230900000_ediel_prodat_receive_every_subtype'])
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
  it('uppdelningen i segment är lika för 400 filer, även de som nekas', async () => {
    const wires = [...files(), mailWire(clientA, { code: 'Z02', objects: many(30, { reason: 'Z22' }) })]
    const read = async (fast: boolean) => io.db.transaction(async tx => {
      if (!fast) await tx.exec(`create or replace function gridex_utilts_binding.wire_tokens_by_split_v1(p_body text,component_sep text,data_sep text,release_char text,terminator text,max_segments integer,max_lines integer) returns jsonb language sql immutable as 'select null::jsonb';
        create or replace function gridex_ediel_technical_ack.envelope_segments_v1(p_body text,release_char text,terminator text) returns text language sql immutable as 'select p_body'`)
      await tx.exec(`create function pg_temp.try_v1(own text,raw text) returns text language plpgsql as $$ declare r text;begin execute format('select %s($1)::text',own) into r using raw;return coalesce(r,'null');exception when others then return sqlerrm;end $$`)
      const found = (await tx.query(`select n,pg_temp.try_v1('gridex_utilts_binding.wire_tokens_v1',w) a,pg_temp.try_v1('gridex_received_sources.closure_wire_tokens_v2',w) b,pg_temp.try_v1('gridex_ediel_technical_ack.envelope',w) c
        from jsonb_array_elements_text($1::jsonb) with ordinality x(w,n) order by n`, [JSON.stringify(wires)])).rows as { a: string }[]
      await tx.rollback()
      return found
    })
    const fast = await read(true)
    expect(fast).toEqual(await read(false))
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

  it('bara servern når de nya funktionerna, och bara de stora anropen har längre tid', async () => {
    const open = await rows(`select p.oid::regprocedure::text f from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join unnest(array['anon','authenticated','service_role']) r
      where n.nspname like 'gridex%' and p.proname in('wire_tokens_by_split_v1','envelope_segments_v1','rejected_identity_scopes_v1','identity_omission_scopes_v1','identity_omission_from_segments_v1','supply_wire_from_segments_v1','supply_wires_for_scopes_v1',
       'normal_switch_scope_effect_read_v1','other_supply_scope_effect_read_v1','answer_groups_v1','objects_by_v1') and has_function_privilege(r,p.oid,'execute')`)
    expect(open).toEqual([])
    expect(await rows(`select count(*)::int n from pg_proc where 'statement_timeout=120s'=any(proconfig)`)).toEqual([{ n: 10 }])
  }, T)
})
