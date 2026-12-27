// Läser fram varje ärendetyp som koden och databasen kan skapa i customer_operation_tasks. Ett uttryck som inte går att
// läsa till bestämda typer lämnas som `okänt`, så att provet kräver att en person placerar det.
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

export type FoundTypes = { types: Map<string, string>; unknown: Map<string, string> }
const TYPE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : files(full)
    return /\.tsx?$/.test(entry.name) && !/\.(?:test|d)\.tsx?$/.test(entry.name) ? [full] : []
  })
}

/** Egenskaperna taskType och task_type i varje objekt, och varje konstant vars namn slutar på TASK eller TASK_TYPE. */
export function taskTypesInCode(directories: string[]): FoundTypes {
  const found: FoundTypes = { types: new Map(), unknown: new Map() }
  const sources = directories.flatMap(files).map(file => ({ file, text: readFileSync(file, 'utf8') })).filter(({ text }) => /task_?type|TASK/i.test(text))
    .map(({ file, text }) => ({ file, source: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true) }))
  const constants = new Map<string, ts.Expression>()
  const visitAll = (visit: (node: ts.Node, file: string) => void) => {
    for (const { file, source } of sources) { const walk = (node: ts.Node): void => { visit(node, file); ts.forEachChild(node, walk) }; walk(source) }
  }
  visitAll((node, file) => {
    if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || !node.initializer) return
    if (!((node.parent.flags & ts.NodeFlags.Const) !== 0)) return
    constants.set(`${file}#${node.name.text}`, node.initializer)
    if (ts.isVariableStatement(node.parent.parent) && node.parent.parent.parent === node.getSourceFile() && /^[A-Z0-9_]+$/.test(node.name.text)) constants.set(node.name.text, node.initializer)
  })
  const read = (node: ts.Expression, file: string, seen = 0): void => {
    if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)) return read(node.expression, file, seen)
    if (ts.isStringLiteralLike(node)) { if (TYPE.test(node.text)) found.types.set(node.text, file); return }
    if (ts.isConditionalExpression(node)) { read(node.whenTrue, file, seen); return read(node.whenFalse, file, seen) }
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind)) { read(node.left, file, seen); return read(node.right, file, seen) }
    const constant = ts.isIdentifier(node) && seen < 5 ? constants.get(`${file}#${node.text}`) ?? constants.get(node.text) : undefined
    if (constant) return read(constant, file, seen + 1)
    if (node.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(node) && node.text === 'undefined')) return
    found.unknown.set(`${file.split(path.sep).join('/')}: ${node.getText().replace(/\s+/g, ' ')}`, file)
  }
  visitAll((node, file) => {
    if (ts.isPropertyAssignment(node) && /^(?:taskType|task_type)$/.test(node.name.getText().replace(/['"]/g, ''))) read(node.initializer, file)
    if (ts.isShorthandPropertyAssignment(node) && /^(?:taskType|task_type)$/.test(node.name.text)) read(node.name, file)
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && /_TASK(?:_TYPE)?$/.test(node.name.text) && node.initializer && ts.isStringLiteralLike(node.initializer)) read(node.initializer, file)
  })
  return found
}

/** Delar en SQL-lista på kommatecken utanför parenteser, strängar och CASE. */
function list(sql: string, from: number): { items: string[]; end: number } {
  const items: string[] = []
  let depth = 0, cases = 0, current = '', at = from
  for (; at < sql.length; at++) {
    const rest = sql.slice(at)
    const text = /^'(?:[^']|'')*'/.exec(rest)?.[0]
    if (text) { current += text; at += text.length - 1; continue }
    const comment = /^--[^\n]*/.exec(rest)?.[0]
    if (comment) { at += comment.length - 1; continue }
    const word = /^\w+/.exec(rest)?.[0]
    if (word) {
      if (depth === 0 && cases === 0 && /^(?:from|where|on|returning|union)$/i.test(word)) break
      if (/^case$/i.test(word)) cases++
      if (/^end$/i.test(word)) cases--
      current += word; at += word.length - 1; continue
    }
    const char = sql[at]
    if (char === '(') depth++
    if (char === ')' && depth-- === 0) break
    if (char === ';' && depth === 0) break
    if (char === ',' && depth === 0 && cases === 0) { items.push(current.trim()); current = ''; continue }
    current += char
  }
  items.push(current.trim())
  return { items, end: at }
}

/** Uttrycket på task_types plats i varje INSERT i customer_operation_tasks. */
export function taskTypesInDatabase(functions: { name: string; body: string }[]): FoundTypes {
  const found: FoundTypes = { types: new Map(), unknown: new Map() }
  for (const { name, body } of functions) {
    for (const insert of body.matchAll(/insert\s+into\s+(?:public\.)?customer_operation_tasks(?:\s+as\s+\w+)?\s*\(/gi)) {
      const columns = list(body, insert.index + insert[0].length)
      const place = columns.items.findIndex(column => column.replaceAll('"', '').toLowerCase() === 'task_type')
      const values = /^\)\s*(?:values\s*\(|select\s+(?:distinct\s+(?:on\s*\([^)]*\)\s*)?)?|\(\s*select\s+)/i.exec(body.slice(columns.end))
      const expression = values && place >= 0 ? list(body, columns.end + values[0].length).items[place] : undefined
      const literal = /^'([a-z0-9_]+)'(?:::text)?(?:\s+(?:as\s+)?\w+)?$/i.exec(expression ?? '')?.[1]
      if (literal) found.types.set(literal, name)
      else found.unknown.set(`${name}: ${(expression ?? 'saknas').replace(/\s+/g, ' ')}`, name)
    }
  }
  return found
}
