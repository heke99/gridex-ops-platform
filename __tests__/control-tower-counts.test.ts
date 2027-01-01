// OPS-016. Syntetiska rader i en egen databas, med de båda ordinarie kvittensvyerna.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
it('räknar i rätt bolag, skiljer hela plattformen från okänt bolag och kräver tjänsterollen', async () => {
  const db = new PGlite()
  try {
    const schema = readFileSync('supabase/schema.sql', 'utf8')
    const fixture = readFileSync('__tests__/helpers/controlTowerCounts.sql', 'utf8').replace(/^-- (ediel_\w+_v)$/gm, (_, name: string) => {
      const start = schema.indexOf('CREATE VIEW public.' + name + ' ')
      if (start < 0) throw new Error(name)
      return schema.slice(start, schema.indexOf(';', start) + 1)
    })
    await db.exec(fixture)
    await db.exec(readFileSync('supabase/migrations/20270120680569_control_tower_counts.sql', 'utf8'))
    const rights = await db.query(`select rolname from pg_roles where rolname in ('service_role','authenticated','anon')
      and has_function_privilege(oid,'public.gridex_control_tower_counts_v1(uuid,boolean,timestamptz)','execute')`)
    expect(rights.rows).toEqual([{ rolname: 'service_role' }])
    await db.exec('set role service_role')
    const get = async (id: string | null, platform: boolean) => (await db.query<{ counters: Record<string, number> | null }>(
      "select public.gridex_control_tower_counts_v1($1,$2,'2026-12-01Z') as counters", [id, platform])).rows[0].counters
    expect(await get(null, false)).toBeNull()
    expect(await get(A, true)).toBeNull()
    expect(await get(A, false)).toEqual({
      totalMessages: 4, failedMessages: 1, inbound24h: 1, sent24h: 1, queuedOutbound: 2, ackOverdue: 1,
      missingContrl: 1, missingAperak: 1, duplicateBlocked: 1, ackConflicts: 1, unresolvedOutbound: 1,
      routeLessOutbound: 3, failedPreflight: 1, failedEvents: 1, activeActorSettings: 1, enabledRouteProfiles: 1,
      disabledRouteProfiles: 1, activeRules: 0, productionQueued: 1, activeMailboxes: 1, negativeAcks: 1,
      unresolvedEdielItems: 1, outboundQueued: 1,
    })
    expect(await get(B, false)).toMatchObject({ totalMessages: 1, inbound24h: 0, activeRules: 1, failedEvents: 1 })
    expect(await get(null, true)).toMatchObject({ totalMessages: 6, failedEvents: 2, activeRules: 1, disabledRouteProfiles: 2 })
  } finally { await db.close() }
}, 60_000)
