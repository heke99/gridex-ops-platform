export type DelimitedRecord = { line: number; cells: string[] }
export type DelimitedTable = { records: DelimitedRecord[]; unclosedQuoteLine: number | null }

/**
 * Gemensam läsning av CSV och inklistrade tabeller. En radbrytning eller
 * avgränsare inom citattecken hör till fältet. `line` är radens nummer i filen.
 */
export function readDelimitedTable(input: string, delimiter: string): DelimitedTable {
  const text = input.replace(/^\uFEFF/, '')
  const records: DelimitedRecord[] = []
  let cells: string[] = []
  let current = ''
  let quoted = false
  let line = 1
  let startLine = 1
  let quoteLine = 1

  const endRecord = () => {
    cells.push(current.trim())
    if (cells.length > 1 || cells[0]) records.push({ line: startLine, cells })
    cells = []
    current = ''
  }

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (char === '\r' && text[index + 1] === '\n') continue
    if (char === '\n') line += 1
    if (quoted) {
      if (char !== '"') current += char
      else if (text[index + 1] === '"') { current += '"'; index += 1 }
      else quoted = false
    } else if (char === '"' && !current.trim()) {
      quoted = true
      quoteLine = line
      current = ''
    } else if (char === delimiter) {
      cells.push(current.trim())
      current = ''
    } else if (char === '\n') {
      endRecord()
      startLine = line
    } else current += char
  }
  if (quoted) return { records: [], unclosedQuoteLine: quoteLine }
  endRecord()
  return { records, unclosedQuoteLine: null }
}

export function firstTextLine(input: string): string {
  return input.replace(/^\uFEFF/, '').split(/\r?\n/).find((line) => line.trim()) ?? ''
}
