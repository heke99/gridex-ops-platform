/**
 * Line-based markup for company contract templates (not HTML).
 *
 *   # Titel            ## Avsnitt            ### Underavsnitt
 *   Stycken skiljs åt av en tom rad. Rader i samma stycke blir egna rader.
 *   - punkt
 *   || Villkor | Avtalade uppgifter ||      (valfri tabellrubrik, först i tabellen)
 *   | Fast påslag | {{pris.paslag}} öre/kWh |
 *   **fet text** och fält {{grupp.falt}}
 *   [ ] villkor.accept: Kunden bekräftar …
 *   {{#om tidsbestamt}} … {{/om}}            (egen rad, får nästlas, även mellan tabellrader)
 *   [[underskrift:kund]]  [[underskrift:bolag]]
 *   [[avsnitt:klagomal]]                      (egen rad före ett avsnitt som lagen kräver; skrivs inte ut)
 *
 * The parser checks syntax only and keeps the source line of every node.
 * Registry checks (unknown keys, required content) are in validate.ts.
 * Pure module.
 */

export type ContractTemplateIssue = {
  code: string
  /** Swedish, for the template editor. */
  message: string
  line?: number
  key?: string
}

export type TemplateInline =
  | { type: 'text'; text: string; bold: boolean }
  | { type: 'field'; key: string; bold: boolean }

export type TemplateTableRow = { type: 'row'; cells: [TemplateInline[], TemplateInline[]]; line: number }
export type TemplateTableRowConditional = {
  type: 'row_conditional'
  condition: string
  rows: TemplateTableRowItem[]
  line: number
  endLine: number
}
export type TemplateTableRowItem = TemplateTableRow | TemplateTableRowConditional

export type TemplateBlock =
  | { type: 'heading'; level: 1 | 2 | 3; content: TemplateInline[]; line: number }
  | { type: 'paragraph'; lines: TemplateInline[][]; line: number }
  | { type: 'list'; items: { content: TemplateInline[]; line: number }[]; line: number }
  | { type: 'table'; header: [TemplateInline[], TemplateInline[]] | null; rows: TemplateTableRowItem[]; line: number }
  | { type: 'checkbox'; key: string; content: TemplateInline[]; line: number }
  | { type: 'signature'; role: string; line: number }
  | { type: 'legal_section'; key: string; line: number }
  | { type: 'conditional'; condition: string; children: TemplateBlock[]; line: number; endLine: number }

export type ParsedContractTemplate = {
  blocks: TemplateBlock[]
  /** Sorted and distinct, as extractContractTemplateKeys and the database compute them. */
  fieldKeys: string[]
  checkboxKeys: string[]
  conditionKeys: string[]
  signatureRoles: string[]
}

export type ContractTemplateParseResult =
  | { ok: true; template: ParsedContractTemplate; errors: [] }
  | { ok: false; template: null; errors: ContractTemplateIssue[] }

const KEY = '[a-z]+\\.[a-z_]+'
const FIELD_TOKEN = new RegExp(`^\\{\\{(${KEY})\\}\\}$`)
const CHECKBOX_LINE = new RegExp(`^\\[ \\] (${KEY}):[ \\t]+(\\S.*)$`)
const CONDITION_OPEN = /^\{\{#om(?:[ \t]+(.*?))?\}\}$/
const CONDITION_CLOSE = '{{/om}}'
const SIGNATURE_LINE = /^\[\[underskrift:([a-z_]+)\]\]$/
const LEGAL_SECTION_LINE = /^\[\[avsnitt:([a-z_]+)\]\]$/

/** Sorted the way PostgreSQL sorts with COLLATE "C" (keys are ASCII). */
function sortedDistinct(values: Iterable<string>): string[] {
  return [...new Set(values)].sort()
}

/**
 * Field and checkbox keys found by plain pattern matching. The database
 * (gridex_contract_document_template_keys_v1) uses the same patterns, so the
 * key arrays stored with a draft can always be checked against its text.
 */
export function extractContractTemplateKeys(source: string): { fieldKeys: string[]; checkboxKeys: string[] } {
  const fieldKeys = [...source.matchAll(new RegExp(`\\{\\{(${KEY})\\}\\}`, 'g'))].map((match) => match[1])
  const checkboxKeys = [...source.matchAll(new RegExp(`(?:^|\\n)[ \\t]*\\[ \\] (${KEY}):`, 'g'))].map((match) => match[1])
  return { fieldKeys: sortedDistinct(fieldKeys), checkboxKeys: sortedDistinct(checkboxKeys) }
}

function parseInline(text: string, line: number, errors: ContractTemplateIssue[]): TemplateInline[] {
  const out: TemplateInline[] = []
  let bold = false
  const pushText = (value: string) => {
    if (!value) return
    if (value.includes('{{') || value.includes('}}')) {
      errors.push({ code: 'ogiltigt_falt', line, message: `Rad ${line}: klamrarna {{ }} bildar inget giltigt fält. Skriv fält som {{grupp.falt}}.` })
      return
    }
    if (value.includes('[[') || value.includes(']]')) {
      errors.push({ code: 'underskrift_pa_egen_rad', line, message: `Rad ${line}: ett underskriftsblock eller en avsnittsmarkering [[…]] måste stå ensamt på en egen rad.` })
      return
    }
    const last = out[out.length - 1]
    if (last && last.type === 'text' && last.bold === bold) last.text += value
    else out.push({ type: 'text', text: value, bold })
  }
  for (const part of text.split(/(\*\*|\{\{[^{}]*\}\})/)) {
    if (part === '**') {
      bold = !bold
    } else if (part.startsWith('{{') && part.endsWith('}}')) {
      const match = FIELD_TOKEN.exec(part)
      if (match) out.push({ type: 'field', key: match[1], bold })
      else if (part.startsWith('{{#') || part.startsWith('{{/')) {
        errors.push({ code: 'villkor_pa_egen_rad', line, message: `Rad ${line}: ett villkorsblock (${part}) måste stå ensamt på en egen rad.` })
      } else {
        errors.push({ code: 'ogiltigt_falt', line, message: `Rad ${line}: ${part} är inget giltigt fält. Skriv fält som {{grupp.falt}}.` })
      }
    } else {
      pushText(part)
    }
  }
  if (bold) errors.push({ code: 'fet_stil_stangs_inte', line, message: `Rad ${line}: fet stil (**) stängs inte på samma rad.` })
  return out
}

type BlockFrame = { node: Extract<TemplateBlock, { type: 'conditional' }> }
type TableState = {
  node: Extract<TemplateBlock, { type: 'table' }>
  rowStack: { rows: TemplateTableRowItem[]; conditional: TemplateTableRowConditional | null }[]
}

function splitCells(inner: string): string[] {
  return inner.split('|').map((cell) => cell.trim())
}

export function parseContractTemplate(source: string): ContractTemplateParseResult {
  const errors: ContractTemplateIssue[] = []
  const root: TemplateBlock[] = []
  const stack: BlockFrame[] = []
  let paragraph: Extract<TemplateBlock, { type: 'paragraph' }> | null = null
  let list: Extract<TemplateBlock, { type: 'list' }> | null = null
  let table: TableState | null = null

  const container = () => (stack.length ? stack[stack.length - 1].node.children : root)
  const closeTable = () => {
    if (!table) return
    for (const frame of table.rowStack.slice(1)) {
      const conditional = frame.conditional!
      errors.push({ code: 'villkor_stangs_inte', line: conditional.line,
        message: `Rad ${conditional.line}: villkorsblocket {{#om ${conditional.condition}}} stängs inte inne i tabellen.` })
    }
    table = null
  }
  const closeOpen = () => {
    paragraph = null
    list = null
    closeTable()
  }

  if (!source.trim()) {
    return { ok: false, template: null, errors: [{ code: 'tom_mall', message: 'Mallen är tom.' }] }
  }

  const lines = source.split('\n')
  lines.forEach((raw, index) => {
    const line = index + 1
    const text = raw.replace(/\r$/, '').replace(/^[ \t]+|[ \t]+$/g, '')
    if (text === '') {
      closeOpen()
      return
    }

    const open = CONDITION_OPEN.exec(text)
    if (open) {
      const condition = (open[1] ?? '').trim()
      if (!/^[a-z_]+$/.test(condition)) {
        errors.push({ code: 'ogiltigt_villkor', line, message: `Rad ${line}: villkoret i {{#om …}} ska vara ett namn som tidsbestamt eller kampanj.` })
      }
      if (table) {
        const conditional: TemplateTableRowConditional = { type: 'row_conditional', condition, rows: [], line, endLine: line }
        table.rowStack[table.rowStack.length - 1].rows.push(conditional)
        table.rowStack.push({ rows: conditional.rows, conditional })
        return
      }
      closeOpen()
      const node: Extract<TemplateBlock, { type: 'conditional' }> = { type: 'conditional', condition, children: [], line, endLine: line }
      container().push(node)
      stack.push({ node })
      return
    }

    if (text === CONDITION_CLOSE) {
      if (table && table.rowStack.length > 1) {
        table.rowStack.pop()!.conditional!.endLine = line
        return
      }
      closeOpen()
      const frame = stack.pop()
      if (!frame) errors.push({ code: 'villkor_utan_start', line, message: `Rad ${line}: {{/om}} saknar ett motsvarande {{#om …}}.` })
      else frame.node.endLine = line
      return
    }

    if (text.startsWith('||')) {
      closeOpen()
      const cells = text.endsWith('||') && text.length >= 4 ? splitCells(text.slice(2, -2)) : []
      if (cells.length !== 2) {
        errors.push({ code: 'ogiltig_tabellrad', line, message: `Rad ${line}: en tabellrubrik skrivs || Rubrik 1 | Rubrik 2 || med exakt två kolumner.` })
        return
      }
      const node: Extract<TemplateBlock, { type: 'table' }> = {
        type: 'table', header: [parseInline(cells[0], line, errors), parseInline(cells[1], line, errors)], rows: [], line,
      }
      container().push(node)
      table = { node, rowStack: [{ rows: node.rows, conditional: null }] }
      return
    }

    if (text.startsWith('|')) {
      const cells = text.endsWith('|') && text.length >= 2 ? splitCells(text.slice(1, -1)) : []
      if (cells.length !== 2) {
        errors.push({ code: 'ogiltig_tabellrad', line, message: `Rad ${line}: en tabellrad skrivs | Etikett | värde | med exakt två kolumner.` })
        return
      }
      if (!table) {
        closeOpen()
        const node: Extract<TemplateBlock, { type: 'table' }> = { type: 'table', header: null, rows: [], line }
        container().push(node)
        table = { node, rowStack: [{ rows: node.rows, conditional: null }] }
      }
      const current: TableState = table
      current.rowStack[current.rowStack.length - 1].rows.push({
        type: 'row', cells: [parseInline(cells[0], line, errors), parseInline(cells[1], line, errors)], line,
      })
      return
    }

    const heading = /^(#+)[ \t]+(.+)$/.exec(text)
    if (heading || /^#+$/.test(text)) {
      closeOpen()
      const level = heading ? heading[1].length : 0
      if (!heading || level > 3) {
        errors.push({ code: 'ogiltig_rubrik', line, message: `Rad ${line}: rubriker skrivs med #, ## eller ### följt av text.` })
        return
      }
      container().push({ type: 'heading', level: level as 1 | 2 | 3, content: parseInline(heading[2], line, errors), line })
      return
    }

    if (text.startsWith('- ')) {
      paragraph = null
      closeTable()
      if (!list) {
        list = { type: 'list', items: [], line }
        container().push(list)
      }
      list.items.push({ content: parseInline(text.slice(2).trim(), line, errors), line })
      return
    }

    if (text.startsWith('[ ]') || text.startsWith('[x]') || text.startsWith('[X]')) {
      closeOpen()
      const match = CHECKBOX_LINE.exec(text)
      if (!match) {
        errors.push({ code: 'ogiltig_kryssruta', line, message: `Rad ${line}: en kryssruta skrivs [ ] nyckel: text, till exempel [ ] villkor.accept: Kunden bekräftar …` })
        return
      }
      container().push({ type: 'checkbox', key: match[1], content: parseInline(match[2], line, errors), line })
      return
    }

    if (text.startsWith('[[')) {
      closeOpen()
      const section = LEGAL_SECTION_LINE.exec(text)
      if (section) {
        container().push({ type: 'legal_section', key: section[1], line })
        return
      }
      if (text.startsWith('[[avsnitt')) {
        errors.push({ code: 'ogiltig_avsnittsmarkering', line, message: `Rad ${line}: en avsnittsmarkering skrivs [[avsnitt:namn]], till exempel [[avsnitt:klagomal]].` })
        return
      }
      const match = SIGNATURE_LINE.exec(text)
      if (!match) {
        errors.push({ code: 'ogiltigt_underskriftsblock', line, message: `Rad ${line}: ett underskriftsblock skrivs [[underskrift:kund]] eller [[underskrift:bolag]].` })
        return
      }
      container().push({ type: 'signature', role: match[1], line })
      return
    }

    list = null
    closeTable()
    if (!paragraph) {
      paragraph = { type: 'paragraph', lines: [], line }
      container().push(paragraph)
    }
    paragraph.lines.push(parseInline(text, line, errors))
  })
  closeOpen()
  for (const frame of stack) {
    errors.push({ code: 'villkor_stangs_inte', line: frame.node.line,
      message: `Rad ${frame.node.line}: villkorsblocket {{#om ${frame.node.condition}}} stängs aldrig med {{/om}}.` })
  }
  if (errors.length) return { ok: false, template: null, errors: errors.sort((a, b) => (a.line ?? 0) - (b.line ?? 0)) }

  const fields: string[] = []
  const checkboxes: string[] = []
  const conditions: string[] = []
  const roles: string[] = []
  const inline = (content: TemplateInline[]) => {
    for (const node of content) if (node.type === 'field') fields.push(node.key)
  }
  const rows = (items: TemplateTableRowItem[]) => {
    for (const item of items) {
      if (item.type === 'row') item.cells.forEach(inline)
      else {
        conditions.push(item.condition)
        rows(item.rows)
      }
    }
  }
  const walk = (blocks: TemplateBlock[]) => {
    for (const block of blocks) {
      if (block.type === 'heading' || block.type === 'checkbox') inline(block.content)
      if (block.type === 'checkbox') checkboxes.push(block.key)
      if (block.type === 'paragraph') block.lines.forEach(inline)
      if (block.type === 'list') block.items.forEach((item) => inline(item.content))
      if (block.type === 'table') {
        block.header?.forEach(inline)
        rows(block.rows)
      }
      if (block.type === 'signature') roles.push(block.role)
      if (block.type === 'conditional') {
        conditions.push(block.condition)
        walk(block.children)
      }
    }
  }
  walk(root)
  return {
    ok: true,
    errors: [],
    template: {
      blocks: root,
      fieldKeys: sortedDistinct(fields),
      checkboxKeys: sortedDistinct(checkboxes),
      conditionKeys: sortedDistinct(conditions),
      signatureRoles: sortedDistinct(roles),
    },
  }
}
