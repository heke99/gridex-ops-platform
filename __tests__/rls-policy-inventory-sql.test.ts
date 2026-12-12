import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const sql = fs.readFileSync(
  path.join(process.cwd(), 'scripts/sql/rls-policy-inventory.sql'),
  'utf8',
)

// Remove comments and string literals so keywords inside them do not count.
const code = sql
  .replace(/--[^\n]*/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/'(?:[^']|'')*'/g, "''")

describe('rls-policy-inventory.sql is read-only', () => {
  it('has no DML or DDL statements', () => {
    const forbidden =
      /\b(insert\s+into|update\s+[\w."]+\s+set|delete\s+from|alter\s+\w+|create\s+\w+|drop\s+\w+|grant\s+\w+|revoke\s+\w+|truncate\b)/i
    expect(code).not.toMatch(forbidden)
  })

  it('is a single statement starting with a CTE or SELECT', () => {
    const trimmed = code.trim()
    expect(trimmed).toMatch(/^(with|select)\b/i)
    const semicolons = trimmed.match(/;/g) ?? []
    expect(semicolons).toHaveLength(1)
    expect(trimmed.endsWith(';')).toBe(true)
  })

  it('reads only catalog relations', () => {
    const rels = [...code.matchAll(/\b(?:from|join)\s+([a-z_]+\.[a-z_]+)/gi)].map((m) =>
      m[1].toLowerCase(),
    )
    for (const r of rels) expect(r).toMatch(/^pg_catalog\./)
  })
})
