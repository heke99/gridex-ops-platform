import { readdirSync, readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { formatSwedishTime } from '@/lib/time/swedishTime'

function withoutTimeZone(path: string, source: string): string[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const callee = node.expression.getText(file), args = (node.arguments ?? []).map((item) => item.getText(file)).join(',')
      const shows = callee === 'Intl.DateTimeFormat' || /\.toLocale(Date|Time)String$/.test(callee) || (/\.toLocaleString$/.test(callee) && /[dD]ate|At\b|_at\b|parsed|\b(?:instant|timestamp|stamp|created|updated)\b/.test(callee))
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
  it('byter klockslag vid svenska övergångar mellan sommartid och normaltid', () => {
    const short = { dateStyle: 'medium', timeStyle: 'short' } as const
    expect(formatSwedishTime('2026-03-29T00:59:00Z', short)).toMatch(/01:59$/)
    expect(formatSwedishTime('2026-03-29T01:00:00Z', short)).toMatch(/03:00$/)
    expect(formatSwedishTime('2026-10-25T00:59:00Z')).toBe('2026-10-25 02:59:00')
    expect(formatSwedishTime('2026-10-25T01:00:00Z')).toBe('2026-10-25 02:00:00')
  })
  it('visar samma svenska kalenderdag i både kort och lång visning av sommarens nattpass', () => {
    const instant = '2026-07-01T22:30:00Z'
    const short = { dateStyle: 'medium', timeStyle: 'short' } as const
    expect(formatSwedishTime(instant, short)).toMatch(/^2 juli 2026.*00:30$/)
    expect(formatSwedishTime(instant)).toBe('2026-07-02 00:30:00')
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
    expect(withoutTimeZone('x.ts', "instant.toLocaleString('sv-SE'); stamp.toLocaleString()")).toHaveLength(2)
    expect(withoutTimeZone('x.ts', "price.toLocaleString('sv-SE'); d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })")).toHaveLength(0)
  })
  it.each(['app', 'components', 'lib'])('ingen vy visar tid utan tidszon i %s', root => {
    const wrong: string[] = []
    for (const name of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(name)) continue
      const path = `${root}/${name}`
      const source = readFileSync(path, 'utf8')
      if (!/toLocale|DateTimeFormat/.test(source)) continue
      wrong.push(...withoutTimeZone(path, source))
    }
    expect(wrong, 'Använd formatSwedishTime').toEqual([])
  })
})
