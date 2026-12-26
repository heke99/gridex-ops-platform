// Kontrollen inför gallring av kontrollrader säger nej till allt när en funktion som använder audit_logs är ny eller ändrad.
// Provet blir rött när en migrering ändrar en sådan funktion utan att den har lästs och godkänts i en egen migrering.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { unapprovedAuditConsumers } from './helpers/auditConsumers'
import { applyPendingMigrations } from './helpers/companyIsolationDatabase'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

let db: PGlite
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyPendingMigrations(db)
}, 600_000)
afterAll(async () => { await db?.close() })

describe('funktioner som använder kontrollraderna', () => {
  it('är alla lästa och godkända i sin nuvarande form', async () => {
    const open = await unapprovedAuditConsumers(db)
    if (process.env.AUDIT_CONSUMERS_OUT) (await import('node:fs')).writeFileSync(process.env.AUDIT_CONSUMERS_OUT, JSON.stringify(open, null, 1))
    expect(open.map(item => `${item.signature} ${item.hash}`)).toEqual([])
  })
})
