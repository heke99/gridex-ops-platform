import { readdirSync, readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { formatSwedishTime } from '@/lib/time/swedishTime'

/** Filer som rättas i ett annat paket. Talet får bara minska. */
const REMAINING: Record<string, number> = {
  'app/admin/ediel/ai-list/page.tsx': 1,
  'app/admin/operations/grid-owner-requests/[id]/page.tsx': 1,
  'app/admin/operations/switches/[id]/page.tsx': 1,
  'app/admin/operations/tasks/page.tsx': 1,
  'components/admin/customers/CustomerEdielOperationsCard.tsx': 1,
}

function withoutTimeZone(path: string, source: string): string[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const callee = node.expression.getText(file), args = (node.arguments ?? []).map((item) => item.getText(file)).join(',')
      const shows = callee === 'Intl.DateTimeFormat' || /\.toLocale(Date|Time)String$/.test(callee) || (/\.toLocaleString$/.test(callee) && /[dD]ate|At\b|_at\b|parsed/.test(callee))
      if (shows && !args.includes('timeZone')) found.push(`${path}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${node.getText(file).slice(0, 100)}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

describe('SIM-60: svensk tid', () => {
  it('visar rätt dag strax efter midnatt, sommar som vinter', () => {
    expect(formatSwedishTime('2026-07-01T22:30:00Z')).toBe('2026-07-02 00:30:00')
    expect(formatSwedishTime('2026-12-31T23:30:00Z')).toBe('2027-01-01 00:30:00')
    expect(formatSwedishTime(new Date('2026-07-01T22:30:00Z'), { dateStyle: 'short' })).toBe('2026-07-02')
  })
  it('ändrar inte dagen mitt på dagen', () => {
    expect(formatSwedishTime('2026-07-01T10:00:00Z')).toBe('2026-07-01 12:00:00')
  })
  it('ett ogiltigt datum blir ett streck och fäller inte sidan', () => {
    expect([formatSwedishTime('inte ett datum'), formatSwedishTime(new Date(NaN)), formatSwedishTime('')]).toEqual(['—', '—', '—'])
    expect(formatSwedishTime(0)).toBe('1970-01-01 01:00:00')
  })
  it('spärren hittar tid utan tidszon men inte tal och tid med tidszon', () => {
    expect(withoutTimeZone('x.ts', "new Date(a).toLocaleString('sv-SE'); new Intl.DateTimeFormat('sv-SE')")).toHaveLength(2)
    expect(withoutTimeZone('x.ts', "price.toLocaleString('sv-SE'); d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })")).toHaveLength(0)
  })
  it('ingen vy visar tid utan tidszon utöver den krympande listan', () => {
    const wrong: string[] = []
    for (const path of ['app', 'components', 'lib'].flatMap((root) => readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name)).map((name) => `${root}/${name}`))) {
      const source = readFileSync(path, 'utf8')
      if (!/toLocale|DateTimeFormat/.test(source)) continue
      const found = withoutTimeZone(path, source), allowed = REMAINING[path] ?? 0
      if (found.length > allowed) wrong.push(...found)
    }
    expect(wrong, 'Använd formatSwedishTime').toEqual([])
  })
})
