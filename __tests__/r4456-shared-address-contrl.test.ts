// r4456: NY.54, R5.20, TR.08, NY.53, PROV.A14
// Flera bolag på samma Ediel-adress. En mottagen fil får exakt en CONTRL, från bolaget som själv har id:t. Varje
// meddelande hör bara till sitt eget bolag. Riktig mottagning, motor, kvittensmotor och databas. Inget sänds.
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyE66Series } from './helpers/e66SeriesMigrations'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { A, ACTOR, ADDRESS, ADDRESS as OWN, AGENT, B, file, ID_A, ID_B, id, MEMBER_A, MEMBER_AGENT, MEMBER_B, prepareSharedAddress, prodat, SENDER, sharedAddress, SMTP_ENV, UNKNOWN } from './helpers/sharedAddressStack'

const stack = createNativeRestStack()
const inbox = vi.hoisted(() => ({ sources: [] as Array<{ uid: number; source: Buffer }> }))
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/ediel/automationActor', () => ({ resolveConfiguredEdielAutomationActorId: async () => 'a2210000-0000-4000-8000-000000000013' }))
vi.mock('@/lib/inbound-mail/normalSwitchBirthProfile', () => ({ resolveNormalSwitchBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-2', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-2')>()
  return { ...actual, pollEdielMailbox: async ({ mailbox: box }: Parameters<typeof actual.pollEdielMailbox>[0]) => {
    const stored: string[] = []
    for (const { uid, source } of inbox.sources.splice(0)) stored.push((await actual.storeMailboxFetchMessage({ mailbox: box, message: { uid, internalDate: new Date(Date.now() - 60_000 + uid * 1000), source },
      transport: { accountScope: 'c'.repeat(64), folder: 'INBOX', uidValidity: 1 } })).id)
    return { mailboxId: box.id, mailboxName: box.mailbox_name, companyId: box.company_id, environment: box.environment, outcome: 'complete', fetched: stored.length, stored: stored.length, deduped: 0, errors: [], inboundEmailMessageIds: stored, dedupedInboundEmailMessageIds: [] }
  } }
})

import { POST } from '@/app/api/internal/inbound-mail/cron/route'
import { processInboundEmailMessage } from '@/lib/inbound-mail/edielInboundProcessor'
import { readFileAcknowledgement } from '@/lib/ediel/ack/interchangeFile'

const s = sharedAddress(stack, inbox, request => POST(request as NextRequest))
const uci = (raw: string) => raw.split("'").filter(segment => segment.startsWith('UCI+'))
/** Exakt en CONTRL finns, från adressens eget bolag, för hela filen och köad en gång. */
async function expectOneContrl(outcome: '1' | '4' = '1', reference = 'FIL1', owner = AGENT) {
  const answers = await s.contrl()
  expect(answers.map(row => [row.company_id, uci(row.raw_payload)]), JSON.stringify(await s.blocked())).toEqual([[owner, [`UCI+${reference}+${SENDER}:ZZ+${ADDRESS}:ZZ+${outcome}`]]])
  expect(await s.rows(`select company_id, status from ediel_outbox where message_family = 'CONTRL'`)).toEqual([{ company_id: owner, status: 'queued' }])
  return answers[0]
}

beforeAll(async () => {
  for (const [key, value] of Object.entries(SMTP_ENV)) vi.stubEnv(key, value)
  await stack.start(async db => {
    await prepareSharedAddress(db)
    await applyE66Series(db)
  })
}, 600_000)
afterAll(async () => { expect(delivery).not.toHaveBeenCalled(); vi.unstubAllEnvs(); await stack.stop() })
beforeEach(async () => { await s.clear() }, 60_000)

/** NY.54: den första filen har sin positiva CONTRL. En ny mottagning med samma referens har sin egen, negativa. */
async function expectAnswerPerReception() {
  const sent = (await s.outbound()).filter(row => row.message_family === 'CONTRL')
  const outcome = (row: { raw_payload: string }) => /UCI\+[^']*\+(\d)'/.exec(row.raw_payload)?.[1]
  expect(sent.map(outcome).sort()).toEqual(['1', '4'])
  expect(new Set(sent.map(row => row.related_message_id)).size).toBe(2)
  return sent.find(row => outcome(row) === '1')!
}

describe('en fil på den delade adressen', () => {
  it('till ombudet, A och B ger tre delar, ett filoriginal och en CONTRL', async () => {
    const wire = file([prodat('1', OWN), prodat('2', ID_A), prodat('3', ID_B)])
    s.deliver(wire)
    const run = await s.runJob()
    expect(run.debug.autoProcessErrors).toEqual([])
    const all = await s.inbound()
    expect(all.map(row => row.company_id).sort()).toEqual([A, AGENT, B, null].sort())
    const original = all.find(row => row.company_id === null)!
    expect(original.raw_payload).toBe(wire)
    const answer = await expectOneContrl()
    expect(answer.related_message_id).toBe(original.id)
    expect((await s.cases()).filter(item => item.cause === 'interchange_file_contrl_held')).toEqual([])

    for (const [user, own, foreign] of [[MEMBER_A, 'DOK2', /DOK1|DOK3|44444|UNZ\+3/], [MEMBER_B, 'DOK3', /DOK1|DOK2|33333|UNZ\+3/], [MEMBER_AGENT, 'DOK1', /DOK2|DOK3|33333|44444|UNZ\+3/]] as const) {
      const seen = (await Promise.all(['ediel_messages', 'inbound_email_messages', 'ediel_unresolved_items'].map(table => s.visibleTo(user, table)))).join('')
      expect(seen).toContain(own)
      expect(seen).not.toMatch(foreign)
    }
    // Varje bolag kan läsa att filen är kvitterad. Med fel bolag lämnas inget ut.
    const part = (company: string) => all.find(row => row.company_id === company)!
    for (const company of [A, B, AGENT]) expect(await readFileAcknowledgement({ companyId: company, messageId: part(company).id }))
      .toEqual({ status: 'prepared', outcome: 'positive', reference: answer.interchange_reference, sentAt: null })
    expect(await readFileAcknowledgement({ companyId: B, messageId: part(A).id })).toBeNull()
    await s.seed(`update ediel_messages set message_sent_at = '2026-12-24T10:00:00Z' where id = '${answer.id}'`)
    expect(await readFileAcknowledgement({ companyId: A, messageId: part(A).id })).toMatchObject({ status: 'sent' })
  }, 180_000)

  it('som kommer två gånger behåller sin CONTRL, och bara dubbletten får en ny negativ', async () => {
    const wire = file([prodat('1', ID_A), prodat('2', ID_B)])
    s.deliver(wire)
    await s.runJob()
    const answer = await expectOneContrl()
    const before = (await s.inbound()).map(row => row.id)
    s.deliver(wire)
    await s.runJob()
    const [first, second] = (await s.mails()).filter(row => !row.split_parent_id)
    expect(second.match_status).toBe('interchange_file_rejected')
    await processInboundEmailMessage({ inboundEmailMessageId: first.id, actorUserId: ACTOR })
    await s.runJob()
    const kept = await expectAnswerPerReception()
    expect(kept.id).toBe(answer.id)
    expect((await s.inbound()).map(row => row.id)).toEqual(expect.arrayContaining(before))
    expect((await s.inbound()).filter(row => row.company_id !== null)).toHaveLength(2)
  }, 180_000)

  it('som tas emot två gånger samtidigt ger en CONTRL per mottagning', async () => {
    const wire = file([prodat('1', ID_A), prodat('2', ID_B)])
    s.deliver(wire); s.deliver(wire)
    await s.runJob()
    await expectAnswerPerReception()
    expect((await s.inbound()).filter(row => row.company_id !== null)).toHaveLength(2)
    expect((await s.cases()).map(item => item.cause)).toContain('interchange_file_rejected')
  }, 180_000)

  it('stoppar en annan fil med samma UNB-referens', async () => {
    s.deliver(file([prodat('1', ID_A), prodat('2', ID_B)]))
    await s.runJob()
    s.deliver(file([prodat('3', ID_A), prodat('4', ID_B)]))
    await s.runJob()
    await expectAnswerPerReception()
    expect((await s.inbound()).filter(row => row.company_id !== null).map(row => row.raw_payload).join('')).not.toMatch(/DOK3|DOK4/)
    expect((await s.cases()).map(item => item.cause)).toContain('interchange_file_rejected')
  }, 180_000)

  it('med en okänd mottagare bland kända kvitteras, och den okända syns bara för plattformen', async () => {
    s.deliver(file([prodat('1', ID_A), prodat('2', UNKNOWN), prodat('3', ID_B)]))
    await s.runJob()
    await expectOneContrl()
    expect((await s.inbound()).map(row => row.company_id).sort()).toEqual([A, B, null].sort())
    const open = (await s.cases()).filter(item => item.status === 'open')
    expect(open.length).toBeGreaterThan(0)
    expect(open.every(item => item.company_id === null)).toBe(true)
    for (const user of [MEMBER_A, MEMBER_B]) expect(await s.visibleTo(user, 'ediel_messages')).not.toMatch(/DOK2|55555/)
  }, 180_000)

  it('med bara okända mottagare kvitteras också en gång', async () => {
    s.deliver(file([prodat('1', UNKNOWN), prodat('2', UNKNOWN)]))
    await s.runJob()
    await expectOneContrl()
    expect((await s.cases()).filter(item => item.status === 'open').length).toBeGreaterThan(0)
  }, 180_000)

  it.each(['paused', 'archived'])('kvitteras även när A är %s, och B och ombudet påverkas inte', async status => {
    await s.seed(`update companies set status = '${status}', is_active = false where id = '${A}'`)
    try {
      s.deliver(file([prodat('1', ID_A), prodat('2', ID_B), prodat('3', OWN)]))
      await s.runJob()
      await expectOneContrl()
      expect((await s.inbound()).map(row => row.company_id)).toEqual(expect.arrayContaining([A, AGENT, B, null]))
    } finally { await s.seed(`update companies set status = 'active', is_active = true where id = '${A}'`) }
  }, 180_000)

  it('till bara ombudet kräver ingen ombudsrelation', async () => {
    s.deliver(file([prodat('1', OWN), prodat('2', OWN)]))
    await s.runJob()
    await expectOneContrl()
    expect((await s.inbound()).map(row => row.company_id).sort()).toEqual([AGENT, AGENT, null].sort())
  }, 180_000)
})

describe('en fil med ett enda meddelande', () => {
  it.each([['A', ID_A, A, /DOK1/], ['ombudet', OWN, AGENT, /DOK1/]])('till %s kvitteras från bolagets eget original', async (_name, receiver, owner, own) => {
    s.deliver(file([prodat('1', receiver)]))
    await s.runJob()
    const [original, ...others] = await s.inbound()
    expect(others).toEqual([])
    expect(original.company_id).toBe(owner)
    expect((await expectOneContrl('1', 'FIL1', owner)).related_message_id).toBe(original.id)
    for (const [user, company] of [[MEMBER_A, A], [MEMBER_B, B], [MEMBER_AGENT, AGENT]]) {
      const seen = await s.visibleTo(user, 'ediel_messages')
      if (company === owner) expect(seen).toMatch(own); else expect(seen).toBe('[]')
    }
  }, 180_000)
})

describe('ett bolag som själv har id:t saknas eller är inte ensamt', () => {
  const file2 = () => file([prodat('1', ID_A), prodat('2', ID_B)])
  it.each([
    ['ingen inställning', `update ediel_actor_settings set is_active = false where company_id = '${AGENT}'`, `update ediel_actor_settings set is_active = true where company_id = '${AGENT}'`],
    ['två bolag', `insert into companies(id,name,status,lifecycle_status,is_active) values ('${id(4)}','Bolag Gamma','active','active',true); insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values ('${id(4)}','production','${id(43)}','EdielId','${ADDRESS}',now()-interval '1 day'); insert into ediel_actor_settings(company_id,actor_name,actor_ediel_id,ediel_id,environment,is_active) values ('${id(4)}','Bolag Gamma','${ADDRESS}','${ADDRESS}','production',true)`,
      `delete from ediel_actor_settings where company_id = '${id(4)}'; delete from tenant_actor_identifiers where company_id = '${id(4)}'; delete from companies where id = '${id(4)}'`],
  ])('håller filens CONTRL med ett ärende och skapar den när felet är rättat: %s', async (_name, change, restore) => {
    // Ett aktivt id per miljö vaktas av ett index. Här prövas att databasen ändå aldrig väljer ett av två.
    const index = (await s.rows<{ definition: string; name: string }>(`select indexdef definition, indexname name from pg_indexes where tablename = 'ediel_actor_settings' and indexdef like '%UNIQUE%' and indexname <> 'ediel_actor_settings_pkey'`))
    for (const row of index) await stack.db().exec(`drop index ${row.name}`)
    await s.seed(change)
    try {
      s.deliver(file2())
      await s.runJob()
      expect(await s.contrl()).toEqual([])
      expect((await s.inbound()).map(row => row.company_id).sort()).toEqual([A, B].sort())
      const failures = (await s.cases()).filter(item => item.cause === 'interchange_file_contrl_held')
      expect(failures).toHaveLength(1)
      const [held] = failures
      expect(held).toMatchObject({ company_id: null, status: 'open', issue_type: 'inbound_mail_processing_blocked' })
      expect(held.reason).toContain('Svaret (CONTRL) har ännu inte gått ut')
      expect(held.everything).not.toMatch(/DOK\d|33333|44444|Alfa|Beta|Gamma/)
      const part = (await s.inbound()).find(row => row.company_id === A)!
      expect(await readFileAcknowledgement({ companyId: A, messageId: part.id })).toMatchObject({ status: 'missing', reference: null })
      expect(await s.rows(`select t.id from customer_operation_tasks t join ediel_messages m
        on m.company_id=t.company_id and t.metadata->>'edielMessageId'=m.id::text
        where t.task_type='ediel_answer_review' and t.metadata->'contrlMissing'='true'::jsonb`)).toEqual([])
    } finally {
      await s.seed(restore)
      for (const row of index) await stack.db().exec(row.definition)
    }
    const [mail] = (await s.mails()).filter(row => !row.split_parent_id)
    await processInboundEmailMessage({ inboundEmailMessageId: mail.id, actorUserId: ACTOR })
    const { processInboundEdielMessage } = await import('@/lib/ediel/flows/inboundProcessing')
    await processInboundEdielMessage({ actorUserId: ACTOR, edielMessageId: (await s.inbound()).find(row => row.company_id === null)!.id })
    await expectOneContrl()
    expect((await s.inbound()).filter(row => row.company_id !== null)).toHaveLength(2)
  }, 240_000)
})
