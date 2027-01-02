// Run from the repository root with Node 22. Each worker exits before the next one.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFullCanonicalDatabase } from '../../__tests__/helpers/fullCanonicalSchemaDatabase.ts'

const task = process.argv[2]
if (task === 'open' || task === 'build') {
  const db = await createFullCanonicalDatabase()
  try {
    if (task === 'build') {
      const file = process.argv[3]
      const bytes = Buffer.from(await (await db.dumpDataDir('gzip')).arrayBuffer())
      writeFileSync(file, bytes, { mode: 0o400, flag: 'wx' })
      console.log(JSON.stringify([file, createHash('sha256').update(bytes).digest('hex')]))
    } else {
      const result = await db.query(`select current_setting('search_path') as path,
        current_setting('row_security') as row_security,
        current_setting('check_function_bodies') as check_bodies,
        (select count(*) from pg_class) as classes, (select count(*) from pg_proc) as functions,
        (select count(*) from public.companies) as companies`)
      await db.exec('create table public.ci_copy_probe(id integer primary key)')
      console.log(JSON.stringify(result.rows))
    }
  } finally { await db.close() }
} else {
  assert(!process.env.GRIDEX_VITEST_BASE_IMAGE)
  const dir = mkdtempSync(join(tmpdir(), 'ci-local-'))
  const worker = (...args) => execFileSync(process.execPath, ['--experimental-strip-types', process.argv[1], ...args],
    { encoding: 'utf8' }).trim()
  let expected
  try {
    for (const mode of ['fresh', 'image']) {
      const start = performance.now()
      if (mode === 'image') {
        process.env.GRIDEX_VITEST_BASE_IMAGE = worker('build', join(dir, 'schema.tar.gz'))
        console.log('setup_ms', performance.now() - start)
      }
      for (let n = 1; n <= 3; n++) {
        const result = worker('open')
        expected ??= result
        assert.equal(result, expected)
        console.log(mode, n, 'cumulative_ms', performance.now() - start)
      }
    }
  } finally {
    delete process.env.GRIDEX_VITEST_BASE_IMAGE
    rmSync(dir, { recursive: true, force: true })
  }
}
