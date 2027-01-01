import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { createFullCanonicalDatabase } from '../__tests__/helpers/fullCanonicalSchemaDatabase'

// Only within a single Vitest run. Workers receive a pristine database, never
// another test's changes. No repository cache, artifact or hosted connection.
export default async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'gridex-schema-'))
  const cleanup = () => {
    delete process.env.GRIDEX_VITEST_BASE_IMAGE
    rmSync(dir, { recursive: true, force: true })
  }
  try {
    const db = await createFullCanonicalDatabase()
    try {
      const file = join(dir, 'schema.tar.gz')
      const bytes = Buffer.from(await (await db.dumpDataDir('gzip')).arrayBuffer())
      writeFileSync(file, bytes, { mode: 0o400, flag: 'wx' })
      process.env.GRIDEX_VITEST_BASE_IMAGE = JSON.stringify([file, createHash('sha256').update(bytes).digest('hex')])
    } finally { await db.close() }
    return cleanup
  } catch (error) { cleanup(); throw error }
}
