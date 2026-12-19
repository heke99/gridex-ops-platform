// Splits a PostgREST `or` list the way PostgREST does: commas inside a quoted
// value are data, and a quoted value is unescaped (`\"` and `\\`).
export function postgrestOrTerms(expr: string): Array<[string, string, string]> {
  const terms: Array<[string, string, string]> = []
  let index = 0
  while (index < expr.length) {
    const opEnd = expr.indexOf('.', expr.indexOf('.', index) + 1)
    const column = expr.slice(index, expr.indexOf('.', index))
    const op = expr.slice(expr.indexOf('.', index) + 1, opEnd)
    let cursor = opEnd + 1
    let value = ''
    if (expr[cursor] === '"') {
      cursor += 1
      while (cursor < expr.length && expr[cursor] !== '"') {
        if (expr[cursor] === '\\') cursor += 1
        value += expr[cursor]
        cursor += 1
      }
      cursor += 1
    } else {
      const end = expr.indexOf(',', cursor)
      value = expr.slice(cursor, end < 0 ? expr.length : end)
      cursor = end < 0 ? expr.length : end
    }
    terms.push([column, op, value])
    index = cursor + 1
  }
  return terms
}
