// r4456: NY.58, NY.53, NY.54
// Ombudsuppdraget för A tar slut. Det som kom före slutet kvitteras, också när det behandlas efteråt. B och ombudets
// eget bolag påverkas inte. Riktig mottagning, motor, kvittensmotor och databas. Inget sänds.
import { applyForwardMigration } from './helpers/forwardMigration'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { A, ADDRESS as OWN, AGENT, B, file, ID_A, ID_B, prepareSharedAddress, prodat, sharedAddress, SMTP_ENV } from './helpers/sharedAddressStack'

const stack = createNativeRestStack()
const inbox = vi.hoisted(() => ({ sources: [] as Array<{ uid: number; source: Buffer }>, stored: undefined as undefined | (() => Promise<unknown>) }))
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
    await inbox.stored?.()
    return { mailboxId: box.id, mailboxName: box.mailbox_name, companyId: box.company_id, environment: box.environment, outcome: 'complete', fetched: stored.length, stored: stored.length, deduped: 0, errors: [], inboundEmailMessageIds: stored, dedupedInboundEmailMessageIds: [] }
  } }
})

import { POST } from '@/app/api/internal/inbound-mail/cron/route'

const s = sharedAddress(stack, inbox, request => POST(request as NextRequest))
beforeAll(async () => {
  for (const [key, value] of Object.entries(SMTP_ENV)) vi.stubEnv(key, value)
  await stack.start(prepareSharedAddress)
  await applyForwardMigration(stack.db(),'20270120540400_response_own_identity_at_receipt')
}, 600_000)
afterAll(async () => { expect(delivery).not.toHaveBeenCalled(); vi.unstubAllEnvs(); await stack.stop() })
beforeEach(async () => { inbox.stored = undefined; await s.seed('update tenant_counterparty_relations set valid_to = null, is_enabled = true'); await s.clear() }, 60_000)

/** Uppdraget slutar vid en given tidpunkt. Brevlådan säger att provets mejl kom för en knapp minut sedan. */
const end = (at: string) => s.seed(`update tenant_counterparty_relations set valid_to = ${at} where company_id = '${A}'`)
const sendCheck = async (company: string, message: string) => {
  try { await stack.db().query('select public.ediel_require_scoped_capability_for_message_v1($1,$2)', [company, message]); return 'ok' } catch (error) { return (error as Error).message }
}
const evidence = async (company: string) => (await s.rows<{ status: string; assigned: string | null; saved: boolean }>(`select t.status, evidence->>'assignmentAt' assigned, (evidence->>'observedAt')::timestamptz = observed_at saved
  from gridex_ediel_technical_ack.sources t join ediel_messages m on m.id = t.source_message_id where m.company_id = $1`, [company]))
const answers = async (family: string) => (await s.outbound()).filter(row => row.message_family === family)
const FILE = () => file([prodat('1', OWN), prodat('2', ID_A), prodat('3', ID_B)])

describe('en fil till alla tre som kom före slutet', () => {
  it('men behandlades efteråt ger APERAK från varje bolag och en CONTRL, och alla får sändas', async () => {
    inbox.stored = () => end('clock_timestamp()')
    s.deliver(FILE())
    await s.runJob()
    const aperak = await answers('APERAK')
    expect(aperak.map(row => row.company_id).sort(), JSON.stringify(await s.blocked())).toEqual([A, AGENT, B].sort())
    expect(await answers('CONTRL')).toHaveLength(1)
    const mine = aperak.find(row => row.company_id === A)!
    expect(mine.raw_payload).toContain(`+${OWN}:ZZ+11111:ZZ+`)
    expect(mine.raw_payload).toContain(`NAD+FR+${ID_A}:`)
    for (const row of await s.outbound()) expect(await sendCheck(row.company_id!, row.id)).toBe('ok')
    // När originalet sparades ändras inte. Att uppdraget prövades vid mottagningen står för sig, och bara hos A.
    expect(await evidence(A)).toEqual([{ status: 'ready', assigned: expect.any(String), saved: true }])
    expect(await evidence(B)).toEqual([{ status: 'ready', assigned: null, saved: true }])
  }, 180_000)

  it('och behandlades före slutet får sändas efteråt', async () => {
    s.deliver(FILE())
    await s.runJob()
    await end('clock_timestamp()')
    expect((await answers('APERAK')).map(row => row.company_id).sort()).toEqual([A, AGENT, B].sort())
    for (const row of await s.outbound()) expect(await sendCheck(row.company_id!, row.id)).toBe('ok')
  }, 180_000)
})

it('ett ensamt meddelande till A som kom före slutet får både CONTRL och APERAK', async () => {
  inbox.stored = () => end('clock_timestamp()')
  s.deliver(file([prodat('2', ID_A)]))
  await s.runJob()
  const sent = await s.outbound()
  expect(sent.map(row => [row.company_id, row.message_family]).sort(), JSON.stringify(await s.blocked())).toEqual([[A, 'APERAK'], [A, 'CONTRL']])
  for (const row of sent) expect(await sendCheck(A, row.id)).toBe('ok')
}, 180_000)

describe('ger inget undantag', () => {
  it.each([
    ['ett meddelande som kom efter slutet', () => end(`clock_timestamp() - interval '10 minutes'`)],
    ['ett uppdrag som började efter meddelandet', () => s.seed(`update tenant_counterparty_relations set valid_from = clock_timestamp() - interval '2 seconds', valid_to = clock_timestamp() where company_id = '${A}'`)],
    ['ett uppdrag som har stängts av', () => s.seed(`update tenant_counterparty_relations set is_enabled = false where company_id = '${A}'`)],
    // Bara brevlådans egen tid räknas.
    ['en tid utan känd källa', async () => { await end('clock_timestamp()'); await s.seed('update inbound_email_messages set received_at_source = null') }],
  ])('%s: A svarar inte och får ett ärende, B och ombudet svarar', async (_name, change) => {
    inbox.stored = change
    s.deliver(FILE())
    await s.runJob()
    expect((await answers('APERAK')).map(row => row.company_id).sort()).toEqual([AGENT, B].sort())
    expect((await s.cases()).filter(item => item.status === 'open').length).toBeGreaterThan(0)
    await s.seed(`update tenant_counterparty_relations set valid_from = now() - interval '2 days' where company_id = '${A}'`)
  }, 180_000)
})

const ownFacts = ['tenant_actor_identifiers','tenant_actor_roles','tenant_ediel_profiles']
it.each(ownFacts)('10.4 %s gäller vid ankomsten men inte vid bearbetning', async table => {
  inbox.stored = () => s.seed(`update ${table} set valid_to=clock_timestamp() where company_id='${A}'`)
  try {
    s.deliver(FILE())
    await s.runJob()
    const {resolveCanonicalTenantEdielIdentity} = await import('@/lib/ediel/tenant/tenantEdielIdentity')
    await expect(resolveCanonicalTenantEdielIdentity({companyId:A,environment:'production'})).rejects.toThrow()
    expect(await evidence(A)).toEqual([{status:'ready',assigned:expect.any(String),saved:true}])
    expect(await evidence(B)).toEqual([{status:'ready',assigned:null,saved:true}])
    const aperak = await answers('APERAK')
    expect(aperak.map(row => row.company_id).sort(),JSON.stringify(await s.blocked())).toEqual([A,AGENT,B].sort())
    for(const row of aperak) expect(await sendCheck(row.company_id!, row.id)).toBe('ok')
  } finally { await s.seed(`update ${table} set valid_to=null where company_id='${A}'`) }
},180_000)
it.each(ownFacts)('10.4 %s har löpt ut när originalet kommer', async table => {
  await s.seed(`update ${table} set valid_to=clock_timestamp()-interval '10 minutes' where company_id='${A}'`)
  try {
    s.deliver(file([prodat('2',ID_A)]))
    await s.runJob()
    expect(await answers('APERAK')).toHaveLength(0)
  } finally { await s.seed(`update ${table} set valid_to=null where company_id='${A}'`) }
},180_000)

it.each(ownFacts)('10.4 %s upphör efter behandlingen men före sändkontrollen', async table => {
  s.deliver(FILE())
  await s.runJob()
  await s.seed(`update ${table} set valid_to=clock_timestamp() where company_id='${A}'`)
  try {
    expect(await answers('APERAK')).toHaveLength(3)
    for (const row of await s.outbound()) expect(await sendCheck(row.company_id!,row.id)).toBe('ok')
  } finally { await s.seed(`update ${table} set valid_to=null where company_id='${A}'`) }
},180_000)
