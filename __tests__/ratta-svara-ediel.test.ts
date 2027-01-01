// masterplan: ACK-05, ACK-08
// Provfall ACK-T25 i kravspecifikationen för PRODAT, okänd anläggning.
// Ägarbeslut 2026-12-31: Svara nätägaren. Hela databasen, det riktiga mejlintaget och den riktiga kvittensvägen. Inget lämnar provet.
import type { PGlite } from '@electric-sql/pglite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { mailIn, mailWire, startProdatMailStack, type MailWire } from './helpers/prodatMailStack'
import { clientA, clientB, id, NETWORK, noticeWire, ownPoint, quietly, smtpEnvironment, type Company } from './helpers/supplyReceptionStack'

// Provstacken installerar 26.A och skapar E2SE6A. Även PGlite ska se samma
// mottagningsdag efter årsskiftet, innan 27.A tar över i april.
vi.hoisted(() => { vi.setSystemTime(new Date('2027-01-05T10:00:00+01:00')) })

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, sendMail: vi.fn() }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: io.sendMail }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/app/admin/operations/tasks/answerActions', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return { supabaseService: { from: client.from, rpc: (name: string, args?: Record<string, unknown>) => {
    const reply = Promise.resolve(client.rpc(name, args))
    return Object.assign(reply, { abortSignal: () => reply })
  } } }
})
import AnswerForm from '@/app/admin/operations/tasks/AnswerForm'
import { answeredElsewhere, checkAnswerAgain, readAnswerPage, readAnswerView, searchAnswerPoints, sendAnswer, type Reader } from '@/lib/ediel/answers/gridOwnerAnswer'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'

const OWNER_A = id(8001), OWNER_B = id(8002), VIEWER_A = id(8003), ADMIN = id(8004)
const rows = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await io.db.query<T>(sql, args)).rows
/** Den inloggades egen session: samma satser, men som authenticated med RLS. */
const session = (user: string) => {
  const db = { query: (sql: string, args: unknown[]) => io.db.query(sql, args), transaction: <T,>(work: (tx: unknown) => Promise<T>) => io.db.transaction(async tx => {
    await tx.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: user, role: 'authenticated', aal: 'aal2' })])
    return work({ query: tx.query.bind(tx), exec: (sql: string) => tx.exec(sql.replace('role service_role', 'role authenticated; set local row_security=on')) })
  }) }
  return pgliteServiceClient(() => db as unknown as PGlite) as unknown as Parameters<typeof readAnswerView>[0]
}
const STAFF: Reader = { isPlatformAdmin: false, canReadCustomer: true }, SUPER: Reader = { isPlatformAdmin: true, canReadCustomer: true }

async function received(own: Company, input: MailWire, edit = (wire: string) => wire) {
  vi.stubEnv('EDIEL_AUTOMATION_ACTOR_USER_ID', own.actor)
  const message = (await mailIn(io.db, own, edit(mailWire(own, input))))!
  await processInboundEdielMessage({ actorUserId: own.actor, edielMessageId: message })
  const [task] = await rows<{ id: string; status: string }>(`select id,status from customer_operation_tasks where task_type='ediel_answer_review' and metadata->>'edielMessageId'=$1`, [message])
  return { message, task: task?.id, status: task?.status }
}
const replies = async (message: string) => (await rows<{ raw: string; outcome: string; company_id: string }>(
  `select a.raw_payload raw,a.ack_outcome outcome,a.company_id from ediel_messages a join ediel_outbox o on o.ediel_message_id=a.id where a.related_message_id=$1 and a.message_family='APERAK' order by a.created_at`, [message]))
  .map(reply => ({ outcome: reply.outcome, company: reply.company_id, codes: [...reply.raw.matchAll(/ERC\+(\d+)[^']*'FTX\+AAO\+\+(\d+)/g)].map(found => `${found[1]}/${found[2]}`) }))
const status = async (task: string) => (await rows<{ status: string }>('select status from customer_operation_tasks where id=$1', [task]))[0].status
const html = async (user: string, task: string, reader: Reader, now = new Date().toISOString()) => {
  const client = session(user), view = (await readAnswerView(client, task))!
  return renderToStaticMarkup(React.createElement(AnswerForm, { view, page: await readAnswerPage(client, view, reader), isPlatformAdmin: reader.isPlatformAdmin, now }))
}
let next = 0
const unknownPoint = () => ownPoint(500 + next++)

beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  io.db = await startProdatMailStack()
  await applyForwardMigration(io.db, '20270120680540_answer_grid_owner')
  await io.db.exec('grant usage on schema public, auth, extensions to authenticated')
  const people: [string, string | null, string, string][] = [[OWNER_A, clientA.id, 'owner', 'Ägare A'], [OWNER_B, clientB.id, 'owner', 'Ägare B'], [VIEWER_A, clientA.id, 'viewer', 'Läsare A'], [ADMIN, null, '', 'Super']]
  for (const [user, company, role, name] of people) await quietly(io.db, `insert into auth.users(id,email,email_confirmed_at) values('${user}','${user}@example.invalid',now());
    insert into user_profiles(id,email,full_name,user_status) values('${user}','${user}@example.invalid','${name}','active');
    ${company ? `insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values('${company}','${user}','${role}','active',true,now())`
      : `insert into admin_users(user_id,role,is_active) values('${user}','super_admin',true)`}`)
  // Samma person finns redan som kund utan anläggning. Då svarar systemet inte nej själv, en person avgör.
  await quietly(io.db, `insert into customers(id,company_id,full_name,customer_number,personal_number,status) values('${id(8000)}','${clientA.id}','Känd Person','K-8000','199001011234','active')`)
}, 400_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await io.db?.close() })

describe('vem som får svara', () => {
  it('ägaren svarar nej på ett Z04 för en okänd anläggning, en gång, och uppgiften stängs själv', async () => {
    const point = unknownPoint(), { message, task } = await received(clientA, { code: 'Z04', objects: [{ reason: 'Z22', point }] })
    expect(await replies(message)).toEqual([])
    const before = await html(OWNER_A, task, STAFF)
    for (const shown of [point, 'Vi känner inte igen anläggningen', 'Finns inte hos er.', 'Skickas via Ediel', 'Kontrollera igen', 'Svara senast']) expect(before).toContain(shown)
    expect(before).not.toMatch(/ERC|105/)
    expect(await html(OWNER_A, task, STAFF, '2030-01-01T00:00:00Z')).toContain('Det går fortfarande att svara')
    const answer = () => sendAnswer(session(OWNER_A), task, [{ line: 1, choice: 'refuse', reason: 'point_unknown' }])
    const both = await Promise.all([answer(), answer()])
    expect(both.every(result => result.ok)).toBe(true)
    expect(await replies(message)).toEqual([{ outcome: 'negative', company: clientA.id, codes: ['40/105'] }])
    expect(await status(task)).toBe('done')
    expect((await answer()).message).toContain('redan fått svar')
    expect((await checkAnswerAgain(session(OWNER_A), task)).message).toContain('redan fått svar')
    expect(await replies(message)).toHaveLength(1)
    expect(await html(OWNER_A, task, STAFF)).toMatch(/Klart och på väg sedan|Skickat kl\./)
    await quietly(io.db, `update ediel_outbox set status='sent',sent_at=now() where ediel_message_id in (select id from ediel_messages where related_message_id='${message}')`)
    expect(await html(OWNER_A, task, STAFF)).toContain('Skickat kl.')
    expect(await rows(`select chosen_by from ediel_answer_choices where message_id=$1`, [message])).toEqual([{ chosen_by: OWNER_A }])
  }, 180_000)

  it('ett annat bolags ägare, en läsare och en person utan rätt i databasen kan inte svara; superadmin kan', async () => {
    const { message, task } = await received(clientA, { code: 'Z05', objects: [{ reason: 'Z22', point: unknownPoint() }] })
    const choice = [{ line: 1, choice: 'refuse' as const, reason: 'point_unknown' }]
    expect(await readAnswerView(session(OWNER_B), task)).toBeNull()
    for (const user of [OWNER_B, VIEWER_A]) {
      expect(await sendAnswer(session(user), task, choice)).toMatchObject({ ok: false, message: 'Du får inte svara på det här meddelandet.' })
      expect((await checkAnswerAgain(session(user), task)).ok).toBe(false)
      expect((await answeredElsewhere(session(user), task, 'Ringde nätägaren kl 10.')).ok).toBe(false)
    }
    const seen = await html(VIEWER_A, task, STAFF)
    expect(seen).toContain('Du får inte svara'); expect(seen).toContain('Ägare A'); expect(seen).not.toContain('Granska svaret')
    expect(await replies(message)).toEqual([])
    expect((await sendAnswer(session(ADMIN), task, choice)).ok).toBe(true)
    expect(await replies(message)).toEqual([{ outcome: 'negative', company: clientA.id, codes: ['40/105'] }])
    // Den smala rätten är inte Ediel-skrivrätten.
    expect(await rows(`select gridex_actor_has_company_permission($1,$2,'communication.write') ok`, [OWNER_A, clientA.id])).toEqual([{ ok: false }])
  }, 180_000)
})

describe('bara svar som reglerna tillåter', () => {
  it('känd anläggning ger inget nej om anläggningen, och ett påhittat skäl skickas aldrig', async () => {
    const point = unknownPoint(), site = id(8100), customer = id(8101), meter = id(8102)
    await quietly(io.db, `insert into customers(id,company_id,full_name,customer_number,status) values('${customer}','${clientA.id}','Prov Person','K-8101','active');
      insert into customer_sites(id,company_id,customer_id,site_name,street,city,facility_id) values('${site}','${clientA.id}','${customer}','Prov','Provgatan 8','Provstad','${point}');
      insert into metering_points(id,company_id,site_id,metering_point_id,meter_point_id,ediel_metering_point_id) values('${meter}','${clientA.id}','${site}','${point}','${point}','${point}');
      insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,status,incoming_supplier_name,rff_li_reference,requested_start_date,grid_owner_ediel_id)
        values('${id(8103)}','${clientA.id}','${customer}','${site}','${meter}','submitted','Prov','EGEN-REF-1','2027-02-01','${NETWORK}')`)
    const { message, task } = await received(clientA, { code: 'Z04', objects: [{ reason: 'Z22', point }] })
    const page = await html(OWNER_A, task, STAFF)
    expect(page).toContain('Finns hos oss: Prov Person'); expect(page).not.toContain('Ärendereferensen är inte vår'); expect(page).not.toContain('Vi känner inte igen anläggningen')
    expect(page).toContain('Skiljer. Ärendereferens'); expect(page).toContain('Lika: Anläggnings-id')
    expect((await sendAnswer(session(OWNER_A), task, [{ line: 1, choice: 'refuse', reason: 'point_unknown' }])).message).toContain('tillåter inte')
    // Ett byte som inte stämmer godkänns aldrig, och ett annat bolags byte går inte att välja.
    expect(await sendAnswer(session(OWNER_A), task, [{ line: 1, choice: 'match', switchId: id(8103) }])).toMatchObject({ ok: false })
    await quietly(io.db, `update supplier_switch_requests set company_id='${clientB.id}' where id='${id(8103)}'`)
    expect((await sendAnswer(session(ADMIN), task, [{ line: 1, choice: 'match', switchId: id(8103) }])).message).toContain('hör inte till bolaget')
    expect(await replies(message)).toEqual([])
    await quietly(io.db, `update supplier_switch_requests set company_id='${clientA.id}' where id='${id(8103)}'`)
    expect((await sendAnswer(session(OWNER_A), task, [{ line: 1, choice: 'refuse', reason: 'reference_unknown' }])).ok).toBe(false)
    expect(await replies(message)).toEqual([])
    expect(await status(task)).toBe('open')
  }, 240_000)

  it('en delsträng i fel fält på ett tidigare PRODAT ger inget belägg för 42/226', async () => {
    const point = unknownPoint()
    await quietly(io.db, `insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload)
      values ('${id(8301)}','${clientA.id}','test','outbound','edifact','PRODAT','Z03','sent','BGM+Z03+X${point}Y+9+AB''LIN+1++${unknownPoint()}:::9''')`)
    const { message, task } = await received(clientA, { code: 'Z04', objects: [{ reason: 'Z22', point }] })
    expect(await html(OWNER_A, task, STAFF)).not.toMatch(/Ärendereferensen är inte vår|Vi känner inte igen anläggningen/)
    const choices = [{ line: 1, choice: 'refuse' as const, reason: 'reference_unknown' }]
    expect((await sendAnswer(session(OWNER_A), task, choices)).ok).toBe(false)
    expect((await session(OWNER_A).rpc('gridex_choose_ediel_answer_v1', { p_task: task, p_choices: choices })).error).toMatchObject({ message: 'ediel_answer_reason_not_allowed' })
    expect(await replies(message)).toEqual([])
    expect(await status(task)).toBe('open')
  }, 180_000)

  it('ett dokumenterat svar stoppar sparat nej, äldre flik, ny kontroll och automatisk omprövning', async () => {
    const { message, task } = await received(clientA, { code: 'Z04', objects: [{ reason: 'Z22', point: unknownPoint() }] })
    const choices = [{ line: 1, choice: 'refuse' as const, reason: 'point_unknown' }]
    const client = session(OWNER_A)
    expect((await client.rpc('gridex_choose_ediel_answer_v1', { p_task: task, p_choices: choices })).error).toBeNull()
    expect(await answeredElsewhere(client, task, 'Ringde nätägaren kl 12.30.')).toMatchObject({ ok: true, message: expect.stringContaining('anteckning är sparad') })
    expect(await answeredElsewhere(client, task, 'Sen anteckning från en äldre flik.')).toMatchObject({ ok: false, message: expect.stringContaining('redan stängd') })
    const [stale, check] = await Promise.all([sendAnswer(client, task, choices), checkAnswerAgain(client, task),
      processInboundEdielMessage({ actorUserId: clientA.actor, edielMessageId: message })])
    expect(await replies(message)).toEqual([])
    for (const result of [stale, check]) expect(result).toMatchObject({ ok: false, message: expect.stringContaining('annat sätt') })
    expect(await status(task)).toBe('done')
    // En redan påbörjad körning läste före anteckningen och kommer nu till kön.
    const delayed = id(8302)
    await quietly(io.db, `insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,related_message_id,ack_outcome)
      values ('${delayed}','${clientA.id}','test','outbound','edifact','APERAK','APERAK','draft','${message}','negative')`)
    await expect(io.db.query("insert into ediel_outbox(company_id,ediel_message_id,lock_key,status) values($1,$2::uuid,$2::uuid::text,'queued')", [clientA.id, delayed])).rejects.toThrow('ediel_answer_elsewhere')
    expect(await replies(message)).toEqual([])
  }, 180_000)

  it('nytt automatiskt ja uteblir efter att ägaren antecknat svaret', async () => {
    const message = (await mailIn(io.db, clientA, noticeWire(clientA, { subtype: 'A', reference: 'ANDRAVAG', document: '202612221201', start: '202701150000' })))!
    await rows('select ediel_record_prodat_answer_review_v1($1,$2)', [clientA.id, message])
    const [{ id: task }] = await rows<{ id: string }>(`select id from customer_operation_tasks where task_type='ediel_answer_review' and metadata->>'edielMessageId'=$1`, [message])
    expect((await answeredElsewhere(session(OWNER_A), task, 'Svarat per telefon kl 12.21.')).ok).toBe(true)
    await processInboundEdielMessage({ actorUserId: clientA.actor, edielMessageId: message })
    expect(await replies(message)).toEqual([])
    expect(await status(task)).toBe('done')
  }, 180_000)

  it('samma meddelande en gång till avvisas automatiskt som dubblett', async () => {
    const wire = { code: 'Z04', objects: [{ reason: 'Z22', point: unknownPoint() }], reference: 'DUBBLETT0001' }
    await received(clientA, wire)
    // Det första originalet måste ha skapats strikt före dubbletten (40/103).
    vi.setSystemTime(Date.now() + 1_000)
    const { message } = await received(clientA, wire, raw => raw.replace(/(UNB[^']*)DUBBLETT0001/, '$1DUBBLETT0002').replace("UNZ+1+DUBBLETT0001'", "UNZ+1+DUBBLETT0002'"))
    expect((await replies(message)).map(reply => reply.codes)).toEqual([['40/103']])
  }, 120_000)

  it('utan entydigt svar skickas inget; uppgiften stängs bara med en anteckning och öppnas annars igen', async () => {
    const { message, task } = await received(clientB, { code: 'Z15', objects: [{ reason: 'S17', references: ['A1', 'B1'] }] })
    const page = await html(OWNER_B, task, STAFF)
    expect(page).toContain('Inget entydigt svar'); expect(page).toContain('Kontakta nätägaren'); expect(page).not.toContain('Granska svaret')
    expect((await sendAnswer(session(OWNER_B), task, [{ line: 1, choice: 'refuse', reason: 'point_unknown' }])).ok).toBe(false)
    expect((await checkAnswerAgain(session(OWNER_B), task)).message).toContain('Inget svar skickades')
    await expect(io.db.query(`update customer_operation_tasks set status='done' where id=$1`, [task])).rejects.toThrow('ediel_answer_missing')
    await quietly(io.db, `update customer_operation_tasks set status='done' where id='${task}'`)
    await rows('select ediel_record_prodat_answer_review_v1($1,$2)', [clientB.id, message])
    expect(await status(task)).toBe('open')
    expect((await answeredElsewhere(session(OWNER_B), task, 'kort')).message).toContain('minst 10 tecken')
    expect(await answeredElsewhere(session(OWNER_B), task, 'Ringde nätägaren kl 10.20 och fick bekräftelse.')).toMatchObject({ ok: true })
    await rows('select ediel_record_prodat_answer_review_v1($1,$2)', [clientB.id, message])
    expect(await status(task)).toBe('done')
    expect(await replies(message)).toEqual([])
  }, 180_000)

  it('Kontrollera igen ger ett ja när prövningen går igenom, och personen ser att svaret är klart', async () => {
    vi.stubEnv('EDIEL_AUTOMATION_ACTOR_USER_ID', clientA.actor)
    const message = (await mailIn(io.db, clientA, noticeWire(clientA, { subtype: 'A', reference: 'RATTAD1', document: '202612221200', start: '202701150000' })))!
    // Den första prövningen blev aldrig av, så uppgiften finns och svaret saknas.
    await rows('select ediel_record_prodat_answer_review_v1($1,$2)', [clientA.id, message])
    const [{ id: task }] = await rows<{ id: string }>(`select id from customer_operation_tasks where task_type='ediel_answer_review' and metadata->>'edielMessageId'=$1`, [message])
    expect(await replies(message)).toEqual([])
    expect(await checkAnswerAgain(session(OWNER_A), task)).toEqual({ ok: true, message: 'Svaret till nätägaren är klart och skickas via Ediel.' })
    expect(await replies(message)).toMatchObject([{ outcome: 'positive', company: clientA.id }])
    expect(await status(task)).toBe('done')
    expect(await html(OWNER_A, task, STAFF)).toContain('Svaret var ja.')
  }, 180_000)

  it('ett automatiskt svar som hinner före gör att personens svar inte skickas', async () => {
    const { message, task } = await received(clientA, { code: 'Z04', objects: [{ reason: 'Z22', point: unknownPoint() }] })
    const [first, second] = await Promise.all([sendAnswer(session(OWNER_A), task, [{ line: 1, choice: 'refuse', reason: 'point_unknown' }]), processInboundEdielMessage({ actorUserId: clientA.actor, edielMessageId: message })])
    expect(first.ok).toBe(true); expect(second).toBeTruthy()
    expect(await replies(message)).toHaveLength(1)
  }, 180_000)
})

describe('sökning', () => {
  it('superadmin ser träffen i ett annat bolag, ägaren får bara veta att den inte finns; skyddad kund röjs inte', async () => {
    const point = unknownPoint(), site = id(8200), customer = id(8201), meter = id(8202)
    await quietly(io.db, `insert into customers(id,company_id,full_name,customer_number,status) values('${customer}','${clientB.id}','Hemlig Grannkund','K-8201','active');
      insert into customer_sites(id,company_id,customer_id,site_name,street,city,facility_id) values('${site}','${clientB.id}','${customer}','Prov','Sökvägen 2','Provstad','${point}');
      insert into metering_points(id,company_id,site_id,metering_point_id,meter_point_id,ediel_metering_point_id) values('${meter}','${clientB.id}','${site}','${point}','${point}','${point}')`)
    const { message, task } = await received(clientA, { code: 'Z04', objects: [{ reason: 'Z22', point }] })
    for (const query of [point, 'Hemlig Grannkund', 'K-8201', 'Sökvägen']) {
      const own = (await readAnswerView(session(OWNER_A), task))!
      expect((await searchAnswerPoints(session(OWNER_A), own, STAFF, query)).hits).toEqual([])
      const all = (await readAnswerView(session(ADMIN), task))!
      expect((await searchAnswerPoints(session(ADMIN), all, SUPER, query)).hits).toMatchObject([{ company: 'Uppdragsbolag B', switches: [] }])
    }
    expect(await html(OWNER_A, task, STAFF)).not.toMatch(/Uppdragsbolag B|Hemlig/)
    expect(await html(ADMIN, task, SUPER)).toContain('Finns i ett annat bolag, Uppdragsbolag B')
    await quietly(io.db, `insert into customer_protected_identities(company_id,customer_id,protection_class,evidence_reference,evidence_date,registered_by) values('${clientB.id}','${customer}','population_registration','PROV','2026-12-01','${ADMIN}')`)
    expect(await html(ADMIN, task, SUPER)).not.toMatch(/Hemlig|Sökvägen/)
    // Svaret går alltid från bolaget som fick meddelandet.
    expect((await sendAnswer(session(ADMIN), task, [{ line: 1, choice: 'refuse', reason: 'point_unknown' }])).ok).toBe(true)
    expect(await replies(message)).toMatchObject([{ company: clientA.id }])
  }, 180_000)
})
