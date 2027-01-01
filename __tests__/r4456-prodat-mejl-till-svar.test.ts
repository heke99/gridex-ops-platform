// r4456: GR.15, T.02, FK-PF-Z02L-209, FK-PF-Z02L-258, FK-PF-Z04C-209, FK-PF-Z04C-258, FK-PF-Z05L-209, FK-PF-Z05L-258, FK-PF-Z05C-258, FK-PF-Z14N-258, FK-PF-Z15C-209, FK-PF-Z15V-226
// PRODAT från mejl till svar: den riktiga mejlfunktionen sparar originalet, det riktiga flödet svarar, i hela databasen.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { mailIn, mailWire, startProdatMailStack, type MailObject, type MailWire } from './helpers/prodatMailStack'
import { clientA, clientB, ownPoint, smtpEnvironment } from './helpers/supplyReceptionStack'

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
import { PRODAT_SUBTYPE_RULES } from '@/lib/ediel/rulebook/prodatSubtypeRegistry'

beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  io.db = await startProdatMailStack()
}, 300_000)
afterAll(() => io.db?.close())

const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await io.db.query<T>(sql, params)).rows
const company = (code: string) => code === 'Z14' || code === 'Z15' ? clientB : clientA
/** Alla rader där ett meddelande kan ge verkan hos en kund. */
const effects = () => rows(`select (select count(*) from customers) customers,(select count(*) from customer_sites) sites,(select count(*) from metering_points) points,
  (select count(*) from customer_contracts) contracts,(select count(*) from supplier_switch_requests) switches,(select count(*) from customer_authorization_documents) documents`)
const answers = async (id: string) => (await rows<{ company_id: string; family: string; outcome: string; raw: string }>(
  `select company_id,message_family family,ack_outcome outcome,raw_payload raw from ediel_messages where related_message_id=$1 order by message_family desc`, [id]))
/** Svaren som text: `APERAK negative 34 41/209@<LI>`. */
const read = async (id: string) => (await answers(id)).map(answer => [answer.family, answer.outcome, ...answer.family === 'APERAK'
  ? [answer.raw.match(/'BGM\+[^']*\+(\d+)'/)?.[1], ...answer.raw.split(/(?=ERC\+)/).slice(1).map(group =>
    `${group.match(/ERC\+(\d+)/)![1]}/${group.match(/FTX\+AAO\+\+(\d+)/)?.[1]}@${group.match(/RFF\+LI:([^']+)/)?.[1]?.split('-')[1]}`)] : []].join(' '))

async function receive(input: MailWire, edit: (wire: string) => string | Promise<string> = wire => wire) {
  const own = company(input.code), before = await effects(), id = await mailIn(io.db, own, await edit(mailWire(own, input)))
  if (!id) throw Error('originalet_sparades_inte')
  const process = () => processInboundEdielMessage({ actorUserId: own.actor, edielMessageId: id })
  await process()
  expect(await effects()).toEqual(before)
  expect((await answers(id)).every(answer => answer.company_id === own.id)).toBe(true)
  return { id, process, own }
}
/** Bolagets egen sända Z13 med samma ärendereferenser. Utan den är svaret 42/226 (ACK-T26). */
const asked = async (wire: string) => {
  await io.db.transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    await tx.query(`insert into ediel_messages(company_id,direction,message_standard,message_family,message_code,environment,status,raw_payload)
      values($1,'outbound','edifact','PRODAT','Z13',$2,'sent',$3)`, [clientB.id, 'test', wire.match(/RFF\+LI:[^']+'/g)!.join('')])
  })
  return wire
}
const missing = (reason: string, extra: Partial<MailObject> = {}): MailObject => ({ reason, point: null, ...extra })

describe('registerindex som inte används (258) stoppar inte meddelandet', () => {
  it.each([['Z02', 'Z22'], ['Z02', 'Z23'], ['Z04', 'Z24'], ['Z04', 'Z25'], ['Z04', 'Z22'], ['Z05', 'Z24'], ['Z05', 'Z25'], ['Z05', 'Z22'], ['Z05', 'Z23']])(
    '%s med %s sparas och kvitteras som utan index', async (code, reason) => {
      const outcomes: string[][] = []
      for (const register of [undefined, '1:1', '1:BAD']) {
        const { id, process } = await receive({ code, objects: [{ reason, register }] }).catch((error: Error) => {
          // Z04H och Z05H kräver ett bilateralt avtal för att gå vidare, med eller utan index.
          expect(reason).toBe('Z25'); expect(error.message).toContain('prodat_bilateral_capability_required'); return { id: null, process: null }
        })
        if (!id) { outcomes.push(['avtal saknas']); continue }
        outcomes.push(await read(id))
        await process!()
        expect(await read(id)).toEqual(outcomes.at(-1))
      }
      expect(outcomes[1]).toEqual(outcomes[0])
      expect(outcomes[2]).toEqual(outcomes[0])
      // Inget i bolaget liknar byte eller inflyttning i Z04: nej automatiskt, också med ett index som inte används.
      const unknown = code === 'Z04' && reason === 'Z22' ? ['APERAK negative 34 40/105@1'] : []
      if (reason !== 'Z25') expect(outcomes[0]).toEqual(['CONTRL positive', ...unknown])
    }, 120_000)

  it('Z04C med två register och fel registernummer sparas och får inget negativt svar', async () => {
    const { id } = await receive({ code: 'Z04', objects: [{ reason: 'Z24', point: ownPoint(0), register: '1:1' }, { reason: null, point: ownPoint(0), register: '1:3', references: [] }] })
    expect(await read(id)).toEqual(['CONTRL positive'])
  }, 120_000)

  it.each(['1:1', '1:BAD'])('Z14N med flera rader behåller varje rads prövning när en rad saknar anläggning och har %s', async register => {
    const { id } = await receive({ code: 'Z14', objects: [{ reason: 'Z96', point: null, register }, { reason: 'Z96', point: null }, { reason: 'Z96' }] }, asked)
    expect(await read(id)).toEqual(['CONTRL positive'])
    const [facts] = await rows<{ objects: { objectId: string | null; disposition: string }[] }>(
      `select o.facts_text::jsonb->'objects' objects from gridex_received_sources.prodat_object_validation_facets o join gridex_received_sources.validation_assessments a on a.id=o.assessment_id where a.source_message_id=$1`, [id])
    expect(facts.objects.map(object => [object.objectId, object.disposition])).toEqual([[null, 'accepted'], [null, 'accepted'], [ownPoint(2), 'accepted']])
  }, 120_000)
})

describe('anläggning saknas (209)', () => {
  it.each([['Z02', 'Z22'], ['Z02', 'Z23'], ['Z04', 'Z22'], ['Z04', 'Z24'], ['Z05', 'Z22'], ['Z05', 'Z23'], ['Z05', 'Z24'], ['Z05', 'Z25'], ['Z15', 'S17'], ['Z15', 'S18'], ['Z15', 'Z24']])(
    '%s med %s sparas och avvisas med 41/209 på sin rad, en gång', async (code, reason) => {
      for (const register of [undefined, '1:1']) {
        const { id, process } = await receive({ code, objects: [missing(reason, { register }), missing(reason)] })
        const expected = ['CONTRL positive', 'APERAK negative 34 41/209@1 41/209@2']
        expect(await read(id)).toEqual(expected)
        await process()
        expect(await read(id)).toEqual(expected)
      }
    }, 120_000)

  // Enbart kodlista ger ingen identitet. 209 saknas där det krävs.
  it.each([['Z02', 'Z22', 41], ['Z02', 'Z23', 41], ['Z04', 'Z22', 41], ['Z04', 'Z24', 41], ['Z05', 'Z22', 41], ['Z05', 'Z24', 41], ['Z15', 'S17', 41], ['Z15', 'S18', 41]] as const)(
    '%s med %s där bara kodlistan är ifylld (:::9) avvisas med %i/209, en gång', async (code, reason, error) => {
      const { id, process } = await receive({ code, objects: [missing(reason), missing(reason)] }, wire => wire.replaceAll(/LIN\+(\d)'/g, "LIN+$1++:::9'"))
      const expected = ['CONTRL positive', `APERAK negative 34 ${error}/209@1 ${error}/209@2`]
      expect(await read(id)).toEqual(expected)
      await process()
      expect(await read(id)).toEqual(expected)
    }, 120_000)

  it('Z14N med bara kodlistan ifylld får inget svar, och en person får en uppgift', async () => {
    const id = (await mailIn(io.db, clientB, mailWire(clientB, { code: 'Z14', objects: [missing('Z96')] }).replace("LIN+1'", "LIN+1++:::9'")))!
    await expect(processInboundEdielMessage({ actorUserId: clientB.actor, edielMessageId: id })).rejects.toThrow()
    expect(await read(id)).toEqual(['CONTRL positive'])
    expect(await rows(`select company_id from customer_operation_tasks where task_type='ediel_answer_review' and status='open' and metadata->>'edielMessageId'=$1`, [id])).toEqual([{ company_id: clientB.id }])
  }, 120_000)

  it('en rätt anläggning i samma meddelande avvisas aldrig', async () => {
    const { id } = await receive({ code: 'Z05', objects: [{ reason: 'Z22' }, missing('Z22')] })
    expect((await read(id)).some(answer => answer.includes('@1'))).toBe(false)
  }, 120_000)

  it('ett annat bolag kan varken behandla originalet eller få svaret', async () => {
    const id = await mailIn(io.db, clientA, mailWire(clientA, { code: 'Z02', objects: [missing('Z22')] }))
    await expect(processInboundEdielMessage({ actorUserId: clientB.actor, edielMessageId: id! })).rejects.toThrow()
    expect(await answers(id!)).toEqual([])
  }, 120_000)
})

describe('två ärendereferenser på samma rad i Z15V (226)', () => {
  it('sparas utan påhittat fel, och en person får en uppgift innan svarstiden går ut', async () => {
    const { id, own } = await receive({ code: 'Z15', objects: [{ reason: 'S17', references: ['A1', 'B1'] }] })
    expect(await read(id)).toEqual(['CONTRL positive'])
    const [timer] = await rows<{ minutes: number }>(`update ediel_sla_timers t set status='critical' from ediel_messages m
      where m.id=t.ediel_message_id and m.id=$1 and t.timer_type='aperak_due' and t.critical_at<t.due_at returning extract(epoch from t.due_at-m.message_received_at)/60 minutes`, [id])
    expect(Number(timer.minutes)).toBe(30)
    expect(await rows(`select company_id,status,task_type from customer_operation_tasks where metadata->>'edielMessageId'=$1 order by task_type`, [id])).toEqual([
      { company_id: own.id, status: 'open', task_type: 'ediel_answer_review' }, { company_id: own.id, status: 'open', task_type: 'ediel_response_risk' }])
  }, 120_000)
})

it('databasens undertyper per kod är samma som i regelregistret', async () => {
  const codes = ['Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z08', 'Z09', 'Z10', 'Z13', 'Z14', 'Z15', 'Z18']
  const reasons = [...new Set(PRODAT_SUBTYPE_RULES.map(rule => rule.transactionReasonCode)), 'Z99', '']
  const received = await rows<{ code: string; reason: string }>(`select code,reason from unnest($1::text[]) code cross join unnest($2::text[]) reason where gridex_received_sources.prodat_reason_allowed_v1(code,reason)`, [codes, reasons])
  const registry = PRODAT_SUBTYPE_RULES.flatMap(rule => rule.allowedMessageCodes.filter(code => ['Z02', 'Z04', 'Z05', 'Z06', 'Z10', 'Z14', 'Z15'].includes(code)).map(code => ({ code: code as string, reason: rule.transactionReasonCode as string })))
  const sorted = (list: { code: string; reason: string }[]) => [...new Set(list.map(item => `${item.code}:${item.reason}`))].sort()
  expect(sorted(received)).toEqual(sorted(registry))
  for (const role of ['anon', 'authenticated', 'service_role']) {
    expect(await rows(`select has_function_privilege($1,'gridex_received_sources.prodat_reason_allowed_v1(text,text)','execute') ok`, [role])).toEqual([{ ok: false }])
  }
})
