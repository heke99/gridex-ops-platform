// Endast för ett eget, tomt lokalt PostgreSQL-kluster med R4456_NATIVE_SOCKET och R4456_NATIVE_PORT.
// Samma skydd för socketen och samma provschema som i r4456-new-principal-native.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { mailIn, mailWire, startProdatMailStack } from './helpers/prodatMailStack'
import { clientA, smtpEnvironment } from './helpers/supplyReceptionStack'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, sendMail: vi.fn() }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: io.sendMail }) } }))
vi.mock('server-only', () => ({}))
vi.mock('./helpers/fullCanonicalSchemaDatabase', async original => ({
  ...(await original<object>()),
  createFullCanonicalDatabase: (await import('../scripts/helpers/newPrincipalNativeDatabase')).nativeDatabase,
}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return { supabaseService: { from: client.from, rpc: (name: string, args?: Record<string, unknown>) => {
    const reply = client.rpc(name, args)
    return Object.assign(reply, { abortSignal: () => reply })
  } } }
})
afterAll(() => io.db?.close())

it.runIf(process.env.GRIDEX_PRODAT_NATIVE === '1')('två samtidiga körningar av samma stora PRODAT ger ett enda aktuellt avslag, en CONTRL och en APERAK', async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  io.db = await startProdatMailStack()
  const raw = mailWire(clientA, { code: 'Z05', objects: Array.from({ length: 300 }, () => ({ reason: 'Z22', point: null })) })
  expect(raw.length).toBeGreaterThan(65536)
  const id = await mailIn(io.db, clientA, raw)
  if (!id) throw Error('originalet_sparades_inte')
  const args = { actorUserId: clientA.actor, edielMessageId: id }
  // Varje körning har sin egen turordning för stora filer. Varje transaktion öppnar en egen anslutning.
  const first = await import('@/lib/ediel/flows/inboundProcessing')
  vi.resetModules()
  const second = await import('@/lib/ediel/flows/inboundProcessing')
  expect(first.processInboundEdielMessage).not.toBe(second.processInboundEdielMessage)
  await io.db.exec('begin; lock table gridex_received_sources.validation_assessments in share mode')
  const runs = Promise.allSettled([first.processInboundEdielMessage(args), second.processInboundEdielMessage(args)])
  try {
    // Släpp först fram prövningen när två olika databassessioner faktiskt väntar på att skriva.
    await vi.waitFor(async () => {
      await io.db.exec('select pg_stat_clear_snapshot()')
      const pending = await io.db.query(`select pid from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid()
        and state='active' and wait_event_type='Lock' and query like '%gridex_record_prodat_source_validation_v6%'`)
      expect(pending.rows).toHaveLength(2)
    }, { timeout: 30000, interval: 25 })
  } finally {
    await io.db.exec('rollback')
    await runs
  }
  expect((await runs).filter(run => run.status === 'rejected')).toEqual([])
  const answers = await io.db.query(`select company_id, message_family, ack_outcome from ediel_messages where related_message_id=$1 order by message_family desc`, [id])
  expect(answers.rows).toEqual([
    { company_id: clientA.id, message_family: 'CONTRL', ack_outcome: 'positive' },
    { company_id: clientA.id, message_family: 'APERAK', ack_outcome: 'negative' },
  ])
  // 20261007051400 tillåter återanvändning av en bedömning endast för helt godkända original.
  // Vid avslag sparas båda prövningarna i en kedja. Bara den sista får vara aktuell.
  const validation = await io.db.query<{ id: string; previous: string | null; n: number }>(`
    select id, previous_assessment_id as previous, jsonb_array_length(facts_text::jsonb#>'{registerValidation,objects}') n
    from gridex_received_sources.validation_assessments where source_message_id=$1 order by previous_assessment_id nulls first`, [id])
  expect(validation.rows).toHaveLength(2)
  expect(validation.rows[0]).toMatchObject({ previous: null, n: 300 })
  expect(validation.rows[1]).toMatchObject({ previous: validation.rows[0].id, n: 300 })
  const outbox = await io.db.query(`select message_family from ediel_outbox where source_message_id=$1 order by message_family desc`, [id])
  expect(outbox.rows).toEqual([{ message_family: 'CONTRL' }, { message_family: 'APERAK' }])
  expect(io.sendMail).not.toHaveBeenCalled()
}, 240_000)
