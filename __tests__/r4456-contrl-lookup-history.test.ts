// r4456: NY.54, SC-014
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

it('behåller CONTRL-kedjan och nekar tvetydiga original även utan indexnyckel', async () => {
  const db = await createFullCanonicalDatabase()
  try {
    await applyForwardMigration(db, '20270120628001_contrl_source_lookup')
    await db.exec('begin')
    await db.exec(readFileSync('scripts/sql/ediel-contrl-lookup-fixture.sql', 'utf8'))
    await db.exec('select pg_temp.fill_contrl(20, 32)')
    const { rows } = await db.query<{ result: string }>('select pg_temp.measure_contrl() result')
    expect(rows[0].result).toContain('require_contrl')
    await db.exec('select pg_temp.check_contrl()')
    await db.exec('rollback')
  } finally {
    await db.close()
  }
}, 120_000)
