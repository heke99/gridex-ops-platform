import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { COMPANY_NAVIGATION, PLATFORM_NAVIGATION } from '@/lib/admin/navigation'

/**
 * Leverantörens personal ska aldrig se koder eller tekniska ord (SIM-74).
 * Provet läser texten i alla vyer i leverantörens meny och i kundkortet. Koder i kommentarer,
 * jämförelser och värden berörs inte, bara text som visas.
 */
const TECHNICAL = /(?<![\p{L}\p{N}_])(Z\d{2}[A-Z]{0,2}|PRODAT|UTILTS|APERAK|CONTRL|E(?:66|73|90|97)|EDIFACT|tenants?|readiness|payload|routes?|canonical|fallback|runtime|outbounds?|switch\p{L}*|queued|drafts?|scopes?|backend|SMTP|JSON|hash|snapshots?)(?![\p{L}\p{N}_])/iu

/** Vyer som bara plattformens superadmin når. */
const PLATFORM_ONLY = [
  'app/admin/customers/tenant-test',
  'components/admin/customers/InfoRequestProcessDetails.tsx',
  'components/admin/go-live/EdielGateAdminForms.tsx',
]

/**
 * Filer som ett annat spår äger. Färdiga rättningar är lämnade till ägaren. Talet är antalet texter
 * som återstår och får bara minska. Ta bort raden när filen är klar.
 */
const REMAINING: Record<string, { owner: string; count: number }> = {
  'app/admin/billing/page.tsx': { owner: 'A', count: 1 },
  'app/admin/contracts/actions.ts': { owner: 'A', count: 1 },
  'app/admin/customers/[id]/actions.part-2.ts': { owner: 'T', count: 1 },
  'app/admin/customers/[id]/switch-actions.ts': { owner: 'A', count: 5 },
  'app/admin/operations/grid-owner-requests/[id]/page.tsx': { owner: 'A', count: 7 },
  'app/admin/operations/page.tsx': { owner: 'F', count: 3 },
  'app/admin/operations/switches/[id]/page.tsx': { owner: 'A', count: 18 },
  'app/admin/operations/switches/prepare-outbound-action.ts': { owner: 'A', count: 1 },
  'components/admin/contracts/ContractOfferAdminForm.tsx': { owner: 'A', count: 2 },
  'components/admin/customers/CustomerEdielOperationsCard.tsx': { owner: 'samordnaren', count: 61 },
  'components/admin/customers/document-card/DocumentHistoryList.tsx': { owner: 'S', count: 3 },
}

/** Namnet på det som texten hamnar i, även genom villkor som `klar ? 'Klar' : 'Väntar'`. */
function destination(node: ts.Node, file: ts.SourceFile): string | null {
  const parent = node.parent
  if (ts.isParenthesizedExpression(parent) || (ts.isConditionalExpression(parent) && parent.condition !== node)) return destination(parent, file)
  if (ts.isBinaryExpression(parent) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(parent.operatorToken.kind)) return destination(parent, file)
  if (ts.isJsxExpression(parent)) return ts.isJsxAttribute(parent.parent) ? parent.parent.name.getText(file) : 'text'
  if (ts.isJsxAttribute(parent)) return parent.name.getText(file)
  if ((ts.isPropertyAssignment(parent) || ts.isVariableDeclaration(parent)) && parent.initializer === node) return parent.name.getText(file)
  return null
}

function messages(path: string, source: string): string[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const found: string[] = []
  const add = (node: ts.Node, text: string) => {
    const shown = text.replace(/\s+/g, ' ').trim()
    if (TECHNICAL.test(shown)) found.push(`${path}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${shown.slice(0, 140)}`)
  }
  const visit = (node: ts.Node) => {
    // Loggrader läses av driften, inte av personalen.
    if (ts.isCallExpression(node) && node.expression.getText(file).startsWith('console.')) return
    if (ts.isImportDeclaration(node)) return
    // Det som en text jämförs med visas inte, och inte heller filtyper i svarets huvud.
    if (ts.isStringLiteralLike(node) && ts.isCallExpression(node.parent) && /\.(startsWith|endsWith|includes|indexOf)$/.test(node.parent.expression.getText(file))) return
    if ((ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) && /^['"`](application\/|attachment;)/.test(node.getText(file))) return
    if (ts.isJsxText(node)) add(node, node.text)
    else if (ts.isStringLiteralLike(node)) {
      const target = destination(node, file) ?? ''
      const sentence = / /.test(node.text.trim()) && !/^\w+(;\w+)+/.test(node.text) && /[a-zåäö]{3}/i.test(node.text) && !/^(className|data-.*)$/.test(target)
      const label = /^(text|label|title|heading|placeholder|aria-label|description|subtitle|eyebrow|message|hint)$|(Label|Title|Text|Heading)$/.test(target)
      if (sentence || label) add(node, node.text)
    } else if (ts.isTemplateExpression(node)) {
      const text = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join('…')
      if (/\s/.test(text.trim())) add(node, text)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

function files(directory: string): string[] {
  if (!existsSync(directory)) return []
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? files(path) : /\.tsx?$/.test(entry.name) ? [path] : []
  })
}

const pages = (sections: typeof COMPANY_NAVIGATION) => sections.flatMap((section) => section.items)
const platformPages = pages(PLATFORM_NAVIGATION).filter((item) => item.platformOnly).map((item) => 'app' + item.href)
const supplierRoots = [...pages(COMPANY_NAVIGATION).map((item) => 'app' + item.href), 'app/admin/operations']
const depth = (path: string, roots: string[]) => Math.max(0, ...roots.filter((root) => path === root || path.startsWith(root + '/')).map((root) => root.length))
/** Den djupaste ingången bestämmer. En leverantörssida under en plattformssida räknas alltså med. */
const platformFile = (path: string) => depth(path, [...PLATFORM_ONLY, ...platformPages]) > depth(path, supplierRoots)
const supplierFiles = [...new Set([
  ...supplierRoots.filter((root) => root !== 'app/admin'),
  ...['customers', 'operations', 'billing', 'contracts', 'masterdata', 'production', 'go-live'].map((name) => `components/admin/${name}`),
].flatMap(files).concat('app/admin/page.tsx', readdirSync('components/admin').filter((name) => /\.tsx?$/.test(name)).map((name) => `components/admin/${name}`)))]
  .filter((path) => !platformFile(path))
  .sort()

describe('texter för leverantörens personal', () => {
  it('hittar koder i text men inte i kommentarer, värden och jämförelser', () => {
    expect(messages('x.tsx', '<button>Skapa Z03</button>')).toHaveLength(1)
    expect(messages('x.tsx', '<A label="PRODAT" />')).toHaveLength(1)
    expect(messages('x.ts', "const a = { error: 'Ingen route hittades' }")).toHaveLength(1)
    expect(messages('x.ts', 'const a = `Negativ APERAK för ${id}`')).toHaveLength(1)
    expect(messages('x.tsx', "<b>{begin ? 'Z03' : 'Z04'}</b>")).toHaveLength(2)
    expect(messages('x.tsx', "<A title={name ?? 'UTILTS'} />")).toHaveLength(1)
    expect(messages('x.ts', "const statusLabel = sent ? 'SMTP' : 'Klar'; const code = begin ? 'Z03' : 'Z04'")).toHaveLength(1)
    expect(messages('x.tsx', "<b>{code === 'Z03' ? 'Start' : 'Slut'}</b>")).toHaveLength(0)
    expect(messages('x.tsx', '<option value="Z03L">Anmälan</option>')).toHaveLength(0)
    expect(messages('x.ts', "// Skapa Z03\nif (code === 'Z03') send('PRODAT')")).toHaveLength(0)
  })

  it('omfattar kundkortet, byten, mätvärden och fakturering', () => {
    expect(supplierFiles.length).toBeGreaterThan(200)
    expect(supplierFiles).toContain('app/admin/page.tsx')
    expect(supplierFiles.some((path) => /^components\/admin\/[^/]+\.tsx$/.test(path))).toBe(true)
    for (const part of ['app/admin/customers/', 'app/admin/operations/switches/', 'app/admin/metering/', 'app/admin/billing/', 'components/admin/customers/']) {
      expect(supplierFiles.some((path) => path.startsWith(part)), part).toBe(true)
    }
  })

  it('visar inga tekniska ord utöver den krympande listan', () => {
    const tooMany: string[] = []
    for (const path of supplierFiles) {
      const found = messages(path, readFileSync(path, 'utf8'))
      const allowed = REMAINING[path]?.count ?? 0
      if (found.length > allowed) tooMany.push(...found)
    }
    expect(tooMany, 'Skriv vad det betyder för handläggaren i stället för koden').toEqual([])
  })

  it('menyn för bolagets personal är fri från tekniska ord', () => {
    const texts = COMPANY_NAVIGATION.flatMap((section) => [section.title, section.description, ...section.items.flatMap((item) => [item.label, item.description])])
    expect(texts.filter((text) => text && (TECHNICAL.test(text) || /CRL|go-live/i.test(text)))).toEqual([])
  })
})
