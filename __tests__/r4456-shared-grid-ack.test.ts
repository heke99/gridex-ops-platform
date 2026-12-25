// r4456: 24.9
import { applyForwardMigration } from './helpers/forwardMigration'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { installReceivedProdat } from './helpers/installReceivedProdat'
import { pendingConsumption } from './helpers/productionReference'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import {
  companies,
  noticeWire,
  quietly,
  receive,
  smtpEnvironment,
  startSupplyReceptionStack,
} from './helpers/supplyReceptionStack'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
const io = vi.hoisted(() => ({ db: null as unknown as PGlite, errors: [] as string[], send: vi.fn() }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: io.send }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return {
    supabaseService: {
      from: client.from,
      rpc: (name: string, args?: Record<string, unknown>) => {
        const reply = Promise.resolve(client.rpc(name, args)).then((result) => {
          if (result.error) io.errors.push(String(result.error.message))
          return result
        })
        return Object.assign(reply, { abortSignal: () => reply })
      },
    },
  }
})
beforeAll(async () => {
  for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
  io.db = await startSupplyReceptionStack(installReceivedProdat)
  await applyForwardMigration(io.db, '20270120637001_ack_shared_grid_owner')
  for (const c of companies) await pendingConsumption(io.db, c, '735123456789012352')
}, 300000)
afterAll(async () => {
  vi.unstubAllEnvs()
  await io.db?.close()
  expect(io.send).not.toHaveBeenCalled()
})
for (const [i, c] of companies.entries()) {
  const other = companies[(i + 1) % companies.length]
  for (const owner of ['shared', 'own', 'foreign'] as const) {
    it.each(['positive', 'negative'])(
      c.key + ' ' + owner + ' APERAK %s',
      async (outcome) => {
        const grid = owner === 'foreign' ? other.grid : c.grid
        const ref = 'T' + i + owner.toUpperCase() + outcome[0].toUpperCase()
        let wire = noticeWire(c, {
          subtype: 'A',
          document: '202612221200',
          start: '202701150000',
          reference: ref,
          count: 2,
        })
        if (outcome === 'negative')
          wire = wire.replace(/DTM\+92:[^']*'/, '').replace(/UNT\+(\d+)/, (_, n) => 'UNT+' + (Number(n) - 1))
        const id = await receive(io.db, c, wire, '2026-12-22T11:05:00Z')
        await quietly(
          io.db,
          `update grid_owners set company_id=${owner === 'shared' ? 'null' : "'" + c.id + "'"} where id='${c.grid}';
        update ediel_messages set grid_owner_id='${grid}' where id='${id}'`,
        )
        io.errors = []
        const run = () => processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: id })
        const answers = async () =>
          (
            await io.db.query(
              "select id,company_id,grid_owner_id,ack_outcome from ediel_messages where related_message_id=$1 and message_family='APERAK'",
              [id],
            )
          ).rows
        await run()
        const first = await answers()
        if (owner === 'foreign') {
          expect(first).toEqual([])
          expect(io.errors).toContain('ediel_ack_atomic_foreign_source_resource')
        } else {
          expect(first, JSON.stringify(io.errors)).toEqual([
            { id: expect.any(String), company_id: c.id, grid_owner_id: grid, ack_outcome: outcome },
          ])
          await run()
          expect(await answers()).toEqual(first)
        }
      },
      120000,
    )
  }
}
