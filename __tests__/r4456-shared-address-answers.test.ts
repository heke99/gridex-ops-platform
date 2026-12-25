// r4456: NY.54, NY.53, NY.58, R5.20, TR.08
// Flera bolag på samma Ediel-adress. APERAK går per bolag, och en mottagen kvittens hör till bolaget som sände
// meddelandet, inte till adressen. Riktig mottagning, motor, kvittensmotor och databas. Inget sänds.
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { A, ACTOR, ADDRESS, ADDRESS as OWN, AGENT, B, file, ID_A, ID_B, MEMBER_A, MEMBER_AGENT, MEMBER_B, prepareSharedAddress, prodat, SENDER, sharedAddress, SMTP_ENV } from './helpers/sharedAddressStack'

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

const s = sharedAddress(stack, inbox, request => POST(request as NextRequest))
beforeAll(async () => {
  for (const [key, value] of Object.entries(SMTP_ENV)) vi.stubEnv(key, value)
  await stack.start(prepareSharedAddress)
}, 600_000)
afterAll(async () => { expect(delivery).not.toHaveBeenCalled(); vi.unstubAllEnvs(); await stack.stop() })
beforeEach(async () => { await s.clear() }, 60_000)

const segments = (raw: string, tag: string) => raw.split("'").filter(segment => segment.startsWith(`${tag}+`))
/** Avsändarens CONTRL på ett meddelande som vi har sänt. */
const contrlOn = (reference: string, own: string) => `UNA:+.? 'UNB+UNOC:3+${SENDER}:ZZ+${ADDRESS}:ZZ+261224:1300+${own}++23-DDQ-PRODAT'UNH+1+CONTRL:2:2:UN:EDIEL2'UCI+${reference}+${ADDRESS}:ZZ+${SENDER}:ZZ+1'UNT+3+1'UNZ+1+${own}'`
async function fileToAll() {
  s.deliver(file([prodat('1', OWN), prodat('2', ID_A), prodat('3', ID_B)]))
  await s.runJob()
  const parts = (await s.inbound()).filter(row => row.company_id), answers = (await s.outbound()).filter(row => row.message_family === 'APERAK')
  return { parts, answers, answer: (company: string) => answers.find(row => row.company_id === company)! }
}
const legal = { [AGENT]: OWN, [A]: ID_A, [B]: ID_B }

describe('APERAK på en gemensam fil', () => {
  it('tar emot hela filen under produktionspaus och behåller ett svar per bolag vid omstart', async () => {
    await s.seed(`
      insert into ediel_production_state(company_id,state,paused_at,pause_reason)
        values ('${A}','paused',now(),'Prov');
      insert into ediel_send_locks(company_id,environment,lock_key,locked,locked_reason)
        values ('${A}','production','paus',true,'Prov')`)
    try {
      const {parts, answers} = await fileToAll()
      expect(parts.map(m => m.company_id).sort()).toEqual([A, AGENT, B].sort())
      expect(answers).toHaveLength(3)
      for (const part of parts) {
        expect(answers.filter(m => m.company_id === part.company_id && m.related_message_id === part.id)).toHaveLength(1)
      }
      expect(await s.contrl()).toHaveLength(1)
      const before = (await s.outbound()).map(m => m.id).sort()
      await s.seed(`update ediel_production_state set state='live' where company_id='${A}';
        update ediel_send_locks set locked=false where company_id='${A}'`)
      await s.runJob()
      expect((await s.outbound()).map(m => m.id).sort()).toEqual(before)
    } finally {
      await s.seed(`delete from ediel_send_locks where company_id='${A}';
        delete from ediel_production_state where company_id='${A}'`)
    }
  }, 180_000)

  it.each(['active', 'paused', 'archived'])('går från varje bolag för dess eget meddelande, också när A är %s', async status => {
    await s.seed(`update companies set status = '${status}', is_active = ${status === 'active'} where id = '${A}'`)
    try {
      const { parts, answers } = await fileToAll()
      expect(answers.map(row => row.company_id).sort(), JSON.stringify(await s.blocked())).toEqual([A, AGENT, B].sort())
      for (const row of answers) {
        const part = parts.find(item => item.company_id === row.company_id)!
        expect(row.related_message_id).toBe(part.id)
        expect(segments(row.raw_payload, 'UNB')[0]).toContain(`+${ADDRESS}:ZZ+${SENDER}:ZZ+`)
        expect(segments(row.raw_payload, 'NAD')[0]).toMatch(new RegExp(`^NAD\\+FR\\+${legal[row.company_id!]}:`))
        expect(segments(row.raw_payload, 'RFF')[0]).toBe(`RFF+ACW:${/BGM\+Z04\+(DOK\d)/.exec(part.raw_payload)![1]}`)
      }
      // Alla som sänder med adressen delar en nummerserie, också filens CONTRL.
      const references = (await s.outbound()).map(row => row.interchange_reference)
      expect(references).toHaveLength(4)
      expect(new Set(references).size).toBe(4)
      expect((await s.rows<{ n: number }>(`select count(*)::int n from ediel_outbox where company_id <> (select company_id from ediel_messages m where m.id = ediel_message_id)`))[0].n).toBe(0)
      for (const [user, company] of [[MEMBER_A, A], [MEMBER_B, B], [MEMBER_AGENT, AGENT]] as const) {
        const seen = JSON.parse(await s.visibleTo(user, 'ediel_messages')) as Array<{ company_id: string }>
        // Ett arkiverat bolags egna användare läser ingenting, som förut.
        expect(seen.length > 0).toBe(!(company === A && status === 'archived'))
        expect(seen.every(row => row.company_id === company)).toBe(true)
      }
    } finally { await s.seed(`update companies set status = 'active', is_active = true where id = '${A}'`) }
  }, 180_000)

  it('stoppas inte hos B och ombudet när A:s del felar, och A:s del tas i nästa försök', async () => {
    await stack.db().exec(`create function public.prov_stopp() returns trigger language plpgsql as $$ begin if new.company_id = '${A}' and new.direction = 'inbound' then raise exception 'prov_fel_hos_a'; end if; return new; end $$;
      create trigger prov_stopp before insert on ediel_messages for each row execute function public.prov_stopp()`)
    try {
      const { parts } = await fileToAll()
      expect(parts.map(row => row.company_id).sort()).toEqual([AGENT, B].sort())
    } finally { await stack.db().exec('drop trigger prov_stopp on ediel_messages; drop function public.prov_stopp()') }
    const [mail] = (await s.mails()).filter(row => !row.split_parent_id)
    await processInboundEmailMessage({ inboundEmailMessageId: mail.id, actorUserId: ACTOR })
    expect((await s.inbound()).map(row => row.company_id).sort()).toEqual([A, AGENT, B, null].sort())
    expect(await s.contrl()).toHaveLength(1)
  }, 180_000)
})

describe('en mottagen CONTRL', () => {
  it.each([['B', B], ['A', A], ['ombudet', AGENT]])('på ett meddelande från %s kopplas till det meddelandet och det bolaget', async (_name, company) => {
    const { answer } = await fileToAll()
    await s.seed(`update ediel_messages set status = 'sent', message_sent_at = now() where direction = 'outbound'`)
    const mine = answer(company)
    s.deliver(contrlOn(mine.interchange_reference!, 'KVITTO1'))
    await s.runJob()
    const received = (await s.inbound()).filter(row => row.message_family === 'CONTRL')
    expect(received.map(row => row.company_id), JSON.stringify((await s.cases()).map(item => item.reason))).toEqual([company])
    const paired = await s.rows<{ source: string }>(`select payload#>>'{evidence,0,details,sourceMessageId}' source from ediel_message_events where ediel_message_id = $1 and event_type = 'linked' and payload ? 'evidence'`, [received[0].id])
    expect([...new Set(paired.map(row => row.source))]).toEqual([mine.id])
    for (const [user, own] of [[MEMBER_A, A], [MEMBER_B, B], [MEMBER_AGENT, AGENT]] as const) {
      expect((await s.visibleTo(user, 'ediel_messages')).includes('KVITTO1')).toBe(own === company)
    }
  }, 180_000)

  it('utan ett sänt meddelande hos oss väljer inget bolag', async () => {
    s.deliver(contrlOn('FINNSINTE', 'KVITTO2'))
    await s.runJob()
    expect((await s.inbound()).filter(row => row.company_id !== null)).toEqual([])
    expect((await s.cases()).filter(item => item.status === 'open').every(item => item.company_id === null)).toBe(true)
  }, 180_000)
})

describe('databasens egen gräns', () => {
  const insert = (company: string, related: string, raw: string) => stack.db().query(`insert into ediel_messages(company_id,environment,direction,message_standard,message_family,message_code,application_reference,sender_ediel_id,receiver_ediel_id,related_message_id,raw_payload,status,created_by)
    values ($1,'production','outbound','edifact','CONTRL','CONTRL','23-DDQ-PRODAT','${ADDRESS}','${SENDER}',$2,$3,'draft','${ACTOR}')`, [company, related, raw])
  it('ger ingen CONTRL på en del av filen, och inget 0020 två gånger för samma avsändare', async () => {
    const { parts } = await fileToAll()
    const [contrl] = await s.contrl()
    const partA = parts.find(row => row.company_id === A)!
    const again = contrl.raw_payload.replaceAll(contrl.interchange_reference!, 'NYTTNUMMER')
    await expect(insert(A, partA.id, again)).rejects.toThrow('ediel_technical_ack_file_part_has_no_contrl')
    await expect(insert(A, partA.id, contrl.raw_payload)).rejects.toThrow(/ediel_wire_reference|duplicate key|file_part/)
    expect(await s.contrl()).toHaveLength(1)
  }, 180_000)
})
