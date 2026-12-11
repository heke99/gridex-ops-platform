import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

/**
 * Byggets bidrag till förmågefingeravtrycket: senaste migrering och hash av
 * Ediel-källkoden (lib/ediel, lib/inbound-mail och Ediel-routerna under app/api). Körs bara i byggsteget (next.config.ts), aldrig i en
 * request. Tester och genererade testfixturer ingår inte, så en ändring som
 * bara rör tester ger samma fingeravtryck.
 */
export type EdielBuildIdentity = { migrationHead: string; bundleHash: string }

// Ediel-koden: motor, inkommande post och alla Ediel-routes (API och cron).
const EDIEL_SOURCE_ROOTS = [['lib', 'ediel'], ['lib', 'inbound-mail'], ['app', 'api', 'ediel'], ['app', 'api', 'admin', 'ediel'], ['app', 'api', 'cron', 'ediel'], ['app', 'api', 'internal', 'ediel']]

const MIGRATION_FILE = /^(\d{14})_[A-Za-z0-9_]+\.sql$/
const SOURCE_FILE = /\.(ts|tsx|cjs|mjs|js|json)$/
const TEST_FILE = /\.(test|spec)\.[a-z]+$/

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      out.push(...sourceFiles(path))
    } else if (entry.isFile() && SOURCE_FILE.test(entry.name) && !TEST_FILE.test(entry.name)) {
      out.push(path)
    }
  }
  return out
}

export function computeEdielBuildIdentity(rootDir: string): EdielBuildIdentity {
  const heads = readdirSync(join(rootDir, 'supabase', 'migrations'))
    .map((name) => MIGRATION_FILE.exec(name)?.[1])
    .filter((value): value is string => Boolean(value))
    .sort()
  const migrationHead = heads.at(-1)
  if (!migrationHead) throw new Error('ediel_capability_migration_head_missing')
  const hash = createHash('sha256')
  const files = EDIEL_SOURCE_ROOTS.flatMap((parts) => {
    const dir = join(rootDir, ...parts)
    return existsSync(dir) ? sourceFiles(dir) : []
  })
    .map((path) => ({ path, name: relative(rootDir, path).split(sep).join('/') }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const file of files) {
    hash.update(file.name, 'utf8')
    hash.update('\0')
    hash.update(createHash('sha256').update(readFileSync(file.path)).digest('hex'), 'utf8')
    hash.update('\n')
  }
  return { migrationHead, bundleHash: hash.digest('hex') }
}
