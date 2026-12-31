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
const TECHNICAL = /(?<![\p{L}\p{N}_])(Z\d{2}[A-Z]{0,2}|PRODAT|UTILTS|APERAK|CONTRL|E(?:66|73|90|97)|EDIFACT|tenants?|readiness|payload|routes?|canonical|fallback|runtime)(?![\p{L}\p{N}_])/iu

/** Vyer som bara plattformens superadmin når. */
const PLATFORM_ONLY = [
  'app/admin/customers/tenant-test',
  'components/admin/customers/InfoRequestProcessDetails.tsx',
  'components/admin/go-live/EdielGateAdminForms.tsx',
]

/**
 * Filer som rättas i ett annat paket. Talet är antalet texter som återstår och får bara minska.
 * Ta bort raden när filen är klar. Den som rättar filen sänker talet i samma ändring.
 */
const REMAINING: Record<string, number> = {
  'app/admin/customers/[id]/switch-actions.ts': 3,
  'app/admin/operations/grid-owner-requests/[id]/page.tsx': 7,
  'app/admin/operations/switches/[id]/page.tsx': 17,
  'app/admin/operations/switches/prepare-outbound-action.ts': 1,
  'components/admin/contracts/ContractOfferAdminForm.tsx': 2,
  'components/admin/customers/CustomerEdielOperationsCard.tsx': 51,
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
    if (ts.isJsxText(node)) add(node, node.text)
    else if (ts.isStringLiteralLike(node)) {
      const attribute = ts.isJsxAttribute(node.parent) ? node.parent.name.getText(file) : null
      const property = ts.isPropertyAssignment(node.parent) && node.parent.initializer === node ? node.parent.name.getText(file) : null
      const sentence = /\s/.test(node.text.trim()) && /[a-zåäö]{3}/i.test(node.text) && attribute !== 'className'
      const label = /^(label|title|placeholder|aria-label|description|subtitle|eyebrow)$/.test(attribute ?? property ?? '')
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

const platformPages = PLATFORM_NAVIGATION.flatMap((section) => section.items).filter((item) => item.platformOnly).map((item) => 'app' + item.href)
const supplierRoots = [...COMPANY_NAVIGATION.flatMap((section) => section.items).map((item) => 'app' + item.href).filter((root) => root !== 'app/admin'), 'app/admin/operations']
const supplierFiles = [...new Set([
  ...supplierRoots,
  ...['customers', 'operations', 'billing', 'contracts', 'masterdata', 'production', 'go-live'].map((name) => `components/admin/${name}`),
].flatMap(files))]
  .filter((path) => ![...PLATFORM_ONLY, ...platformPages].some((root) => path === root || path.startsWith(root + '/')))
  .sort()

describe('texter för leverantörens personal', () => {
  it('hittar koder i text men inte i kommentarer, värden och jämförelser', () => {
    expect(messages('x.tsx', '<button>Skapa Z03</button>')).toHaveLength(1)
    expect(messages('x.tsx', '<A label="PRODAT" />')).toHaveLength(1)
    expect(messages('x.ts', "const a = { error: 'Ingen route hittades' }")).toHaveLength(1)
    expect(messages('x.ts', 'const a = `Negativ APERAK för ${id}`')).toHaveLength(1)
    expect(messages('x.tsx', '<option value="Z03L">Anmälan</option>')).toHaveLength(0)
    expect(messages('x.ts', "// Skapa Z03\nif (code === 'Z03') send('PRODAT')")).toHaveLength(0)
  })

  it('omfattar kundkortet, byten, mätvärden och fakturering', () => {
    expect(supplierFiles.length).toBeGreaterThan(200)
    for (const part of ['app/admin/customers/', 'app/admin/operations/switches/', 'app/admin/metering/', 'app/admin/billing/', 'components/admin/customers/']) {
      expect(supplierFiles.some((path) => path.startsWith(part)), part).toBe(true)
    }
  })

  it('visar inga tekniska ord utöver den krympande listan', () => {
    const tooMany: string[] = []
    for (const path of supplierFiles) {
      const found = messages(path, readFileSync(path, 'utf8'))
      const allowed = REMAINING[path] ?? 0
      if (found.length > allowed) tooMany.push(...found)
    }
    expect(tooMany, 'Skriv vad det betyder för handläggaren i stället för koden').toEqual([])
  })

  it('menyn för bolagets personal är fri från tekniska ord', () => {
    const texts = COMPANY_NAVIGATION.flatMap((section) => [section.title, section.description, ...section.items.flatMap((item) => [item.label, item.description])])
    expect(texts.filter((text) => text && (TECHNICAL.test(text) || /CRL|go-live/i.test(text)))).toEqual([])
  })
})
