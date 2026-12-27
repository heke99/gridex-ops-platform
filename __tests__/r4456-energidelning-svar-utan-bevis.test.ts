// r4456: D27, D43.2, D43.4 (25.21 G4)
// Ett svar om energidelning (S19) till ett bolag där energidelning inte är öppnad: ingen rätt öppnas,
// inget affärssvar skickas av sig självt och bolaget får en uppgift. Hela mottagningen körs mot
// databasens egna funktioner. Påhittade parter, inget sänds.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { mailIn, mailWire, startProdatMailStack } from './helpers/prodatMailStack'
import { clientB, smtpEnvironment } from './helpers/supplyReceptionStack'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, sendMail: vi.fn(), held: [] as unknown[] }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: io.sendMail }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return { supabaseService: { from: client.from, rpc: (name: string, args?: Record<string, unknown>) => {
    const reply = Promise.resolve(client.rpc(name, args)).then(own => { if (name === 'gridex_ediel_smode_inbound_hold_v1') io.held.push((own as { data: { result?: string } | null }).data?.result ?? own); return own })
    return Object.assign(reply, { abortSignal: () => reply })
  } } }
})
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'

beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  io.db = await startProdatMailStack()
}, 300_000)
afterAll(async () => { vi.useRealTimers(); await io.db?.close() })

const rows = async (sql: string, args: unknown[] = []) => (await io.db.query<Record<string, unknown>>(sql, args)).rows
const rights = () => rows(`select (select count(*) from metering_permissions) permissions,(select count(*) from metering_permission_sites) sites,(select count(*) from ediel_data_access_grants) grants,
  (select count(*) from ediel_energy_sharing_s_relations) relations,(select count(*) from ediel_energy_sharing_s_inbound) inbound`)

const receive = async (code: string, reason: string, edition: 'E2SE6A' | 'E2SE7A', at: string) => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(at) })
  io.held.length = 0
  const local = (length: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', dateStyle: 'short', timeStyle: 'short' }).format(new Date(at)).replace(/[-: ]/g, '').slice(12 - length)
  const wire = mailWire(clientB, { code, objects: [{ reason }] }).replace('E2SE6A', edition)
    .replaceAll('261222:1200', local(10).replace(/(.{6})/, '$1:')).replace('202612221200', local(12))
  const id = (await mailIn(io.db, clientB, wire))!
  expect(id).toBeTruthy()
  await processInboundEdielMessage({ actorUserId: clientB.actor, edielMessageId: id })
  const own = { message: id, answers: await rows('select message_family,ack_outcome from ediel_messages where related_message_id=$1 order by message_family', [id]),
    tasks: await rows("select company_id,task_type,status from customer_operation_tasks where metadata->>'sourceId' like $1 or metadata::text like $1", [`%${id}%`]) }
  return own
}
const open = [{ company_id: clientB.id, task_type: 'ediel_answer_review', status: 'open' }]

it.each(['Z14', 'Z15'] as const)('%s med S19 utan bolagets bevis: en uppgift, inget affärssvar och ingen rätt', async code => {
  const before = await rights()
  const own = await receive(code, 'S19', 'E2SE7A', '2027-04-02T08:00:00Z')
  expect(io.held).toEqual(['not_active'])
  // Filen är läsbar och kvitteras tekniskt. S19 är ingen felaktig transaktionstyp i utgåvan och avvisas inte.
  expect(own.answers).toEqual([{ message_family: 'CONTRL', ack_outcome: 'positive' }])
  expect(own.tasks).toEqual(open)
  expect(await rights()).toEqual(before)
}, 180_000)

it('i den gamla utgåvan finns inte S19: anläggningen avvisas som förut', async () => {
  const before = await rights()
  const own = await receive('Z14', 'S19', 'E2SE6A', '2027-03-30T08:00:00Z')
  expect(own.answers).toEqual([{ message_family: 'APERAK', ack_outcome: 'negative' }, { message_family: 'CONTRL', ack_outcome: 'positive' }])
  expect(await rights()).toEqual(before)
}, 180_000)
