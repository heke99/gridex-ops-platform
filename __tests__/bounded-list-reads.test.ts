import { readdirSync, readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { mapWithConcurrency, mapSettledWithConcurrency, readInOrder } from '@/lib/performance/mapWithConcurrency'

// Inspect the call itself, including spreads, branches and a list assigned to a local variable.
// A fixed tuple of at most six items cannot grow with the number of customers.
function unrestrictedLists(path: string, text: string) {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  const violations: string[] = []
  function unbounded(expr: ts.Expression, depth = 0): boolean {
    if (depth > 8) return false
    const next = (value: ts.Expression) => unbounded(value, depth + 1)
    if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSpreadElement(expr)) return next(expr.expression)
    if (ts.isConditionalExpression(expr)) return next(expr.whenTrue) || next(expr.whenFalse)
    if (ts.isArrayLiteralExpression(expr)) return expr.elements.some(item => ts.isSpreadElement(item) && next(item.expression))
    if (ts.isIdentifier(expr)) {
      for (let scope: ts.Node | undefined = expr.parent; scope; scope = scope.parent) {
        if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue
        for (const statement of scope.statements) {
          if (!ts.isVariableStatement(statement)) continue
          for (const { name, initializer } of statement.declarationList.declarations) {
            if (ts.isIdentifier(name) && name.text === expr.text && initializer) return next(initializer)
          }
        }
      }
    }
    if (!ts.isCallExpression(expr) || !ts.isPropertyAccessExpression(expr.expression)) return false
    const call = expr.expression
    if (call.getText(file) === 'Array.from' && expr.arguments.length > 1) {
      // Worker pools create a bounded number of workers, independent of the list.
      const source = expr.arguments[0]
      if (!ts.isObjectLiteralExpression(source) || source.properties.length !== 1) return true
      const length = source.properties[0]
      if (!ts.isPropertyAssignment(length) || length.name.getText(file) !== 'length') return true
      // Transport workers claim one message at a time. Their fixed lane cap is independent of list size.
      if (path === 'lib/ediel/outbox/processEdielOutbox.ts' &&
          length.initializer.getText(file) === 'Math.max(1, Math.min(params.lanes ?? 1, EDIEL_OUTBOX_MAX_LANES))' &&
          expr.arguments[1].getText(file).startsWith('() => lane().catch(')) return false
      function capped(value: ts.Expression, depth = 0): boolean {
        if (depth > 6) return false
        if (ts.isNumericLiteral(value)) return Number(value.text) <= 6
        if (ts.isCallExpression(value)) {
          const fn = value.expression.getText(file)
          if (fn === 'Math.min') return value.arguments.some(arg => capped(arg, depth + 1))
          if (fn === 'Math.max') return value.arguments.every(arg => capped(arg, depth + 1))
        }
        if (ts.isIdentifier(value)) {
          for (let scope: ts.Node | undefined = value.parent; scope; scope = scope.parent) {
            if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue
            for (const statement of scope.statements) {
              if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue
              for (const { name, initializer } of statement.declarationList.declarations) {
                if (ts.isIdentifier(name) && name.text === value.text && initializer) return capped(initializer, depth + 1)
              }
            }
          }
        }
        return false
      }
      return !capped(length.initializer)
    }
    if (call.name.text === 'filter') return next(call.expression)
    if (!['map', 'flatMap'].includes(call.name.text)) return false
    if (path === 'lib/ediel/transport/index.part-1.ts' && expr.arguments[0]?.getText(file) === "(pem, index) => writeFile(certPaths[index], pem, 'utf8')") return false
    const list = call.expression
    return !ts.isArrayLiteralExpression(list) || list.elements.length > 6 || list.elements.some(ts.isSpreadElement)
  }
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'Promise' &&
        ['all', 'allSettled'].includes(node.expression.name.text) && node.arguments[0] && unbounded(node.arguments[0])) {
      violations.push(path + ':' + (file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1))
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return violations
}

describe('högst sex samtidiga läsningar per lista', () => {
  it('känner igen en förberedd lista, villkor, uppslag och spridning', () => {
    const source = `
      const requests = ids.map(id => db.rpc('read', { id }))
      await Promise.all(requests)
      await Promise.allSettled(enabled ? rows.map(read) : [])
      await Promise.all([load(), ...groups.map(read)])
      await Promise.all(Array.from(groups, read))
      await Promise.all(Array.from({ length: rows.length }, read))
      const workers = Math.max(1, Math.min(6, rows.length))
      await Promise.all(Array.from({ length: workers }, read))
      await Promise.all([read(a), read(b)])
      await Promise.all([a, b].map(read))
    `
    expect(unrestrictedLists('example.ts', source)).toEqual(['example.ts:3', 'example.ts:4', 'example.ts:5', 'example.ts:6', 'example.ts:7'])
  })

  it('kräver en samlad läsning eller begränsad samtidighet i sidor, schemakörningar och deras hjälpfiler', () => {
    const found: string[] = []
    function scan(dir: string) {
      // Certificate changes are maintained separately. The transport call only writes local PEM files.
      if (['lib/ediel/security', 'app/admin/ediel/certificate-trust'].includes(dir)) return
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = dir + '/' + entry.name
        if (entry.isDirectory()) { scan(path); continue }
        if (!/\.tsx?$/.test(path) || path === 'lib/ediel/certificates/proactiveRecipientRefresh.ts') continue
        const text = readFileSync(path, 'utf8')
        if (!/Promise\s*\.\s*all/.test(text)) continue
        found.push(...unrestrictedLists(path, text))
      }
    }
    for (const dir of ['app/admin', 'app/portal', 'app/(portal-detail)', 'app/api/cron', 'components', 'lib']) scan(dir)
    expect(found).toEqual([])
  }, 90_000)

  it('behåller ordningen på 350 resultat, även när anroparen begär fler arbetare', async () => {
    let current = 0, peak = 0
    const ids = Array.from({ length: 350 }, (_, i) => i)
    const read = async (id: number) => {
      peak = Math.max(peak, ++current)
      await Promise.resolve()
      if (id % 2) await Promise.resolve()
      current--
      return id
    }
    expect(await mapWithConcurrency(ids, 300, read)).toEqual(ids)
    expect(peak).toBe(6)
    peak = 0
    expect(await readInOrder(ids.map(id => () => read(id)))).toEqual(ids)
    expect(peak).toBe(6)
    expect(await mapWithConcurrency([], 6, read)).toEqual([])
  })

  it('bevarar partiella fel och förmedlar vanliga fel', async () => {
    const error = new Error('test')
    const work = async (id: number) => { if (id === 2) throw error; return id }
    expect(await mapSettledWithConcurrency([1, 2, 3], 1, work)).toEqual([
      { status: 'fulfilled', value: 1 }, { status: 'rejected', reason: error }, { status: 'fulfilled', value: 3 },
    ])
    await expect(mapWithConcurrency([1, 2], 1, work)).rejects.toBe(error)
  })
})
