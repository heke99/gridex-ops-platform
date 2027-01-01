import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import { applyForwardMigration, topLevelStatements } from './helpers/forwardMigration'
import { loadFullCanonicalSchema } from './helpers/fullCanonicalSchemaDatabase'

const capture = vi.hoisted(() => ({ file: '20270120680658_shared_outbound_pause.sql', schema: '' }))

// Simulera nästa fångst utan att läsa hela schema.sql eller ändra dess kvitto.
vi.mock('node:fs', async original => {
  const fs = await original<typeof import('node:fs')>()
  return { ...fs, readFileSync: new Proxy(fs.readFileSync, {
    apply(read, receiver, args) {
      if (args[0] === 'scripts/supabase-types-manifest.json') return JSON.stringify({ latest_migration: capture.file })
      if (args[0] === 'supabase/schema.sql') return capture.schema
      return Reflect.apply(read, receiver, args)
    },
  }) }
})

it('läser stoppknappens startläge ur en tom fångst och bevarar ett senare stopp vid omtag', async () => {
  const statements = topLevelStatements(readFileSync('supabase/migrations/' + capture.file, 'utf8'))
  const objects = statements.filter(sql => /^create (schema|table|function) /i.test(sql))
  const original = statements.find(sql => /^insert into gridex_outbound_pause\.state /i.test(sql))!
  capture.schema = 'create schema gridex_ediel_retention; create table gridex_ediel_retention.blob_tombstones(id int);' + objects.join('\n')
  const db = new PGlite({ extensions: { btree_gist } })
  try {
    await loadFullCanonicalSchema(db)
    const state = async () => (await db.query('select * from gridex_outbound_pause.state')).rows
    const initial = await state()
    expect(initial).toEqual([{ singleton: true, stopped: false, revision: 0 }])
    await db.exec('truncate gridex_outbound_pause.state')
    await db.exec(original)
    expect(await state()).toEqual(initial)
    await db.exec('update gridex_outbound_pause.state set stopped=true,revision=3')
    await applyForwardMigration(db, capture.file)
    await applyForwardMigration(db, capture.file)
    expect(await state()).toEqual([{ singleton: true, stopped: true, revision: 3 }])
    expect((await db.query('select public.gridex_outbound_paused_v1() as stopped')).rows).toEqual([{stopped:true}])
    await db.exec('truncate gridex_outbound_pause.state')
    expect((await db.query('select public.gridex_outbound_paused_v1() as stopped')).rows).toEqual([{stopped:true}])
    await applyForwardMigration(db, capture.file)
    expect(await state()).toEqual(initial)
  } finally { await db.close() }
}, 60_000)
