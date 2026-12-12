import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Two-tenant isolation matrix (GRIDEX-OPS-ASSURANCE-001, step 1).
 * Validates quality/assurance/two-tenant-fixtures.json: shape, that every row
 * is grounded in an existing route/code line and an existing table in
 * supabase/schema.sql, and that coverage claims name real test files.
 * Needs no live database.
 */

const root = path.resolve(__dirname, '..')
const manifestPath = path.join(root, 'quality/assurance/two-tenant-fixtures.json')

type Row = {
  id: string
  domain: string
  actor: string
  operation: string
  surface: string
  path: string | null
  table: string
  expected: string
  evidence: string[]
  coverage: 'COVERED' | 'PARTIAL' | 'GAP'
  tests: string[]
  risk: 'critical' | 'high' | 'medium' | 'low'
  note?: string
}

type Manifest = {
  schema_version: number
  fixtures: {
    tenants: { key: string; company_id: string }[]
    actors: { key: string; tenant: string | null }[]
    records_owned_by_tenant_a: string[]
  }
  domains: string[]
  operations: string[]
  surfaces: string[]
  expected_outcomes: string[]
  rows: Row[]
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest
const fileLines = new Map<string, string[]>()
function linesOf(rel: string): string[] {
  let lines = fileLines.get(rel)
  if (!lines) {
    lines = readFileSync(path.join(root, rel), 'utf8').split('\n').map(line => line.trim().replace(/\s+/g, ' '))
    fileLines.set(rel, lines)
  }
  return lines
}
const SNIPPET_WINDOW = 3

/** Parses `path:line#snippet`; returns an error string, or null when the snippet is found within +/-3 lines. */
function evidenceProblem(ref: string): string | null {
  const match = /^([^#]+?):(\d+)#(.{6,})$/.exec(ref)
  if (!match) return `malformed evidence ${ref}`
  const [, file, lineText, snippet] = match
  if (!existsSync(path.join(root, file))) return `missing file ${file}`
  const lines = linesOf(file)
  const line = Number(lineText)
  if (line < 1 || line > lines.length) return `line out of range ${ref}`
  for (let i = Math.max(0, line - 1 - SNIPPET_WINDOW); i <= Math.min(lines.length - 1, line - 1 + SNIPPET_WINDOW); i++) {
    if (lines[i].includes(snippet)) return null
  }
  return `snippet not found near ${ref}`
}

let schemaTables: Set<string> | null = null
function tablesInSchema(): Set<string> {
  if (!schemaTables) {
    const schema = readFileSync(path.join(root, 'supabase/schema.sql'), 'utf8')
    schemaTables = new Set([...schema.matchAll(/^CREATE (?:TABLE|VIEW|MATERIALIZED VIEW) ([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/gm)]
      .map(m => (m[1] === 'public' ? m[2] : `${m[1]}.${m[2]}`)))
  }
  return schemaTables
}

const REQUIRED_DOMAINS = [
  'customers', 'contracts', 'invoices', 'customer_cases', 'documents',
  'communications', 'audit_events', 'ediel_messages', 'partner_api', 'admin_pages',
]

describe('two-tenant isolation matrix manifest', () => {
  it('declares exactly two synthetic tenants with distinct company ids', () => {
    expect(manifest.schema_version).toBe(1)
    const tenants = manifest.fixtures.tenants
    expect(tenants.map(t => t.key).sort()).toEqual(['tenant_a', 'tenant_b'])
    expect(new Set(tenants.map(t => t.company_id)).size).toBe(2)
    for (const tenant of tenants) expect(tenant.company_id).toMatch(/^00000000-0000-4000-8000-0000000000[0-9a-f]{2}$/)
  })

  it('covers every required domain, and each domain has a non-allow row', () => {
    expect([...manifest.domains].sort()).toEqual([...REQUIRED_DOMAINS].sort())
    for (const domain of REQUIRED_DOMAINS) {
      const rows = manifest.rows.filter(r => r.domain === domain)
      expect(rows.length, domain).toBeGreaterThan(0)
      expect(rows.some(r => r.expected !== 'allow'), domain).toBe(true)
    }
  })

  it('uses only declared actors, operations, surfaces and outcomes, with unique ids', () => {
    const actors = new Set(manifest.fixtures.actors.map(a => a.key))
    expect(new Set(manifest.rows.map(r => r.id)).size).toBe(manifest.rows.length)
    for (const row of manifest.rows) {
      expect(row.id, row.id).toMatch(/^[A-Z]{3}-\d{2}$/)
      expect(actors.has(row.actor), `${row.id} actor`).toBe(true)
      expect(manifest.operations, `${row.id} operation`).toContain(row.operation)
      expect(manifest.surfaces, `${row.id} surface`).toContain(row.surface)
      expect(manifest.expected_outcomes, `${row.id} expected`).toContain(row.expected)
      expect(['critical', 'high', 'medium', 'low'], `${row.id} risk`).toContain(row.risk)
    }
  })

  it('maps every route-backed row to an existing file under app/', () => {
    for (const row of manifest.rows) {
      if (row.surface === 'rls') continue
      expect(row.path, `${row.id} path`).toMatch(/^app\//)
      expect(existsSync(path.join(root, row.path as string)), `${row.id} ${row.path}`).toBe(true)
    }
  })

  it('maps every row to a table that exists in supabase/schema.sql', () => {
    const tables = tablesInSchema()
    for (const row of manifest.rows) expect(tables.has(row.table), `${row.id} ${row.table}`).toBe(true)
    for (const table of manifest.fixtures.records_owned_by_tenant_a) expect(tables.has(table), table).toBe(true)
  })

  it('grounds every row in file:line#snippet evidence that still matches the code', () => {
    const problems: string[] = []
    for (const row of manifest.rows) {
      if (row.evidence.length === 0) problems.push(`${row.id}: no evidence`)
      for (const ref of row.evidence) {
        const problem = evidenceProblem(ref)
        if (problem) problems.push(`${row.id}: ${problem}`)
      }
    }
    expect(problems).toEqual([])
  })

  it('rejects a snippet that is absent or outside the +/-3 line window', () => {
    const ref = manifest.rows[0].evidence[0]
    const [location] = ref.split('#')
    expect(evidenceProblem(`${location}#this snippet does not exist anywhere`)).toMatch(/snippet not found/)
    expect(evidenceProblem(location)).toMatch(/malformed/)
  })

  it('keeps coverage claims honest: COVERED/PARTIAL name existing tests, GAP names none', () => {
    for (const row of manifest.rows) {
      if (row.coverage === 'GAP') {
        expect(row.tests, row.id).toEqual([])
        continue
      }
      expect(['COVERED', 'PARTIAL'], row.id).toContain(row.coverage)
      expect(row.tests.length, row.id).toBeGreaterThan(0)
      for (const test of row.tests) {
        expect(test, `${row.id} ${test}`).toMatch(/^(__tests__|e2e)\//)
        expect(existsSync(path.join(root, test)), `${row.id} ${test}`).toBe(true)
      }
    }
  })

  it('stays consistent with the markdown matrix row ids', () => {
    const markdown = readFileSync(path.join(root, 'quality/assurance/two-tenant-matrix.md'), 'utf8')
    for (const row of manifest.rows) {
      const line = markdown.split('\n').find(l => l.startsWith(`| ${row.id} |`))
      expect(line, row.id).toBeDefined()
      expect(line, row.id).toContain(`| ${row.coverage} |`)
    }
  })
})
