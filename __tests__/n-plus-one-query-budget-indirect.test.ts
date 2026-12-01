// scenario: 12
// Effektivisering 12: the N+1 budget must also see awaited helper calls that
// read the database indirectly, and must bind its receipt to a source version.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'

const script = path.resolve(__dirname, '../scripts/check-n-plus-one-query-budget.cjs')
const roots = ['app/api/v1', 'lib/customer-portal', 'lib/pricing', 'lib/website', 'lib/staff-api', 'lib/tenant', 'lib/partner-api']
let fixture: string | null = null
function makeFixture(files: Record<string, string>) {
  fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'n-plus-one-indirect-'))
  for (const root of roots) fs.mkdirSync(path.join(fixture, root), { recursive: true })
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(fixture, name)), { recursive: true })
    fs.writeFileSync(path.join(fixture, name), body)
  }
  return fixture
}
const run = (dir: string, env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [script, `--root=${dir}`], { encoding: 'utf8', env: { ...process.env, ...env } })
afterEach(() => { if (fixture) fs.rmSync(fixture, { recursive: true, force: true }); fixture = null })

const helper = "export async function readOne(db: any, id: string) { return await db.from('t').select('*').eq('id', id) }\n"

it('detects a same-file helper that selects, awaited inside a loop', () => {
  const dir = makeFixture({
    'lib/pricing/probe.ts': `${helper}export async function run(db: any){ for (const id of ['a']) { await readOne(db, id) } }\n`,
  })
  const result = run(dir)
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('lib/pricing/probe.ts:2 awaits indirect database helper readOne inside a loop')
})

it('follows a relative and an @/ alias import, transitively', () => {
  const dir = makeFixture({
    'lib/customer-portal/read.ts': helper,
    'lib/customer-portal/wrap.ts': "import { readOne } from './read'\nexport const wrapped = async (db: any, id: string) => { const r = await readOne(db, id); return r }\n",
    'app/api/v1/probe/route.ts': "import { wrapped as w } from '@/lib/customer-portal/wrap'\nexport async function GET(db: any){ const ids = ['a']\n  let i = 0\n  while (i < ids.length) { await w(db, ids[i]); i++ } }\n",
  })
  const result = run(dir)
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('app/api/v1/probe/route.ts:4 awaits indirect database helper w inside a loop')
})

it('does not flag helpers that only write, nor parallel fan-out, nor bounded markers', () => {
  const dir = makeFixture({
    'lib/tenant/probe.ts':
      "export async function write(db: any, id: string) { await db.from('t').insert({ id }) }\n" +
      "async function readOne(db: any, id: string) { return await db.from('t').select('*').eq('id', id) }\n" +
      "export async function run(db: any){\n" +
      "  for (const id of ['a']) { await write(db, id) }\n" +
      "  await Promise.all(['a'].map((id) => readOne(db, id)))\n" +
      "  // query-loop-budget: bounded-retry max=3\n" +
      "  for (const id of ['a']) { await readOne(db, id) }\n" +
      "}\n",
  })
  const result = run(dir)
  expect(result.stderr).toBe('')
  expect(result.status).toBe(0)
})

it('binds the receipt to the source version', () => {
  const dir = makeFixture({ 'lib/tenant/ok.ts': 'export const x = 1\n' })
  const result = run(dir, { GITHUB_SHA: 'abc1234def' })
  expect(result.status).toBe(0)
  expect(result.stdout).toContain('source=abc1234def')
  expect(result.stdout).toMatch(/indirect helpers analysed: \d+/)
})
