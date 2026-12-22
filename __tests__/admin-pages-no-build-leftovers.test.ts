// Huvudplan H61: staff and platform pages carry no build leftovers ("Batch 2B", "Foundation",
// "byggs senare") in the text that is shown. Reads the JSX text of every admin page and component.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'

const LEFTOVER = /\bBatch \d|\bFoundation\b|byggs senare/i

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? files(path) : path.endsWith('.tsx') ? [path] : []
  })
}

function shownTexts(path: string) {
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) found.push(node.text)
    if (ts.isJsxAttribute(node) && node.initializer && ts.isStringLiteral(node.initializer)) found.push(node.initializer.text)
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX))
  return found
}

it('H61: no admin page shows build leftovers', () => {
  const root = process.cwd()
  const offenders = [...files(join(root, 'app/admin')), ...files(join(root, 'components/admin'))]
    .flatMap((path) => {
      if (!LEFTOVER.test(readFileSync(path, 'utf8'))) return []
      return shownTexts(path).filter((text) => LEFTOVER.test(text)).map((text) => `${path.slice(root.length + 1)}: ${text.trim()}`)
    })
  expect(offenders).toEqual([])
})
