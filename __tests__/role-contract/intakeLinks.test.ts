// H38 (links): every link to customer registration is gated like the page itself, by
// canOpenAdminHref or the customers.intake page key. A hand-written requirement (for example
// anyOf customers.write, masterdata.read) shows the link to roles the page redirects.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const TARGET = '/admin/customers/intake'

/** Links rendered on the registration page itself: the reader already passed its guard. */
const SAME_PAGE_FILES = new Set([
  'app/admin/customers/intake/page.tsx',
  'components/admin/customers/CustomerIntakeForm.tsx',
  'components/admin/customers/CustomerIntakeWorkspace.tsx',
])

const ALLOWED_GATE = new RegExp(
  String.raw`canOpenAdminHref\([^)]*['"\x60]\/admin\/customers\/intake|getAdminPageRequirement\(\s*['"]customers\.intake['"]\s*\)`,
)

const LINK = /href=\{?\s*['"`]\/admin\/customers\/intake(?:[?#'"`]|$)/

function sourceFiles(dir: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) found.push(...sourceFiles(path))
    else if (/\.tsx?$/.test(entry.name)) found.push(path)
  }
  return found
}

/** The gate of the link on `index`: its own line and the few lines before it. */
function gateWindow(lines: string[], index: number): string {
  return lines.slice(Math.max(0, index - 4), index + 1).join('\n')
}

/** A gate is allowed directly, or through a `const name = …` defined with an allowed gate. */
function isAllowedGate(source: string, window: string): boolean {
  if (ALLOWED_GATE.test(window)) return true
  const names = new Set(window.match(/\b[a-zA-Z_]\w*\b(?=\s*(?:\?|&&))/g) ?? [])
  for (const name of names) {
    const definition = source.match(new RegExp(String.raw`const ${name}\s*=([^\n]*(?:\n[^\n]*){0,2})`))
    if (definition && ALLOWED_GATE.test(definition[1])) return true
  }
  return false
}

function intakeLinks(): Array<{ file: string; line: number; allowed: boolean }> {
  const links: Array<{ file: string; line: number; allowed: boolean }> = []
  for (const file of [...sourceFiles('app'), ...sourceFiles('components')]) {
    const normalized = file.split(sep).join('/')
    if (SAME_PAGE_FILES.has(normalized)) continue
    const source = readFileSync(join(ROOT, file), 'utf8')
    if (!source.includes(TARGET)) continue
    const lines = source.split('\n')
    lines.forEach((text, index) => {
      if (LINK.test(text)) links.push({ file: relative('.', normalized), line: index + 1, allowed: isAllowedGate(source, gateWindow(lines, index)) })
    })
  }
  return links
}

describe('links to customer registration', () => {
  it('finds the known links (the scan works)', () => {
    const files = intakeLinks().map((link) => link.file)
    expect(files).toEqual(expect.arrayContaining([
      'app/admin/work-queue/page.tsx',
      'app/admin/customers/segments/page.tsx',
      'app/admin/customers/imports/page.tsx',
      'app/admin/operations/sync/page.tsx',
    ]))
  })

  it('gates every link with canOpenAdminHref or the customers.intake page key', () => {
    expect(intakeLinks().filter((link) => !link.allowed).map((link) => `${link.file}:${link.line}`)).toEqual([])
  })

  it('recognises an allowed gate and rejects a hand-written one', () => {
    expect(isAllowedGate('', "{canOpenAdminHref(ctx, '/admin/customers/intake') ? <Link")).toBe(true)
    expect(isAllowedGate("const canCreate = canOpen(getAdminPageRequirement('customers.intake'))", '{canCreate ? <Link')).toBe(true)
    expect(isAllowedGate('', "{isPlatformAdmin || hasPermissionRequirement(p, { anyOf: ['customers.write', 'masterdata.read'] }) ? <Link")).toBe(false)
    expect(isAllowedGate("const canCreate = canOpen({ anyOf: ['customers.write'] })", '{canCreate ? <Link')).toBe(false)
  })
})
