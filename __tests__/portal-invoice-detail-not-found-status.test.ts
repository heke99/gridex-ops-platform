// Port of #1247 and its case-detail variant: every portal page that can call
// notFound() resolves its customer-scoped record before any loading boundary
// streams, so notFound() keeps HTTP 404
// (node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/loading.md "Status codes").
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

type Page = { dir: string; url: string }

/** Every app/ page directory with its URL (route groups are transparent). */
function pages(dir = 'app', url: string[] = []): Page[] {
  const found: Page[] = []
  if (existsSync(join(dir, 'page.tsx'))) found.push({ dir, url: url.join('/') })
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('_') || entry.name.startsWith('@')) continue
    const segment = /^\(.+\)$/.test(entry.name) ? [] : [entry.name]
    found.push(...pages(join(dir, entry.name), [...url, ...segment]))
  }
  return found
}

const portalNotFoundPages = pages()
  .filter(page => page.url.startsWith('portal/'))
  .filter(page => /\bnotFound\(\)/.test(readFileSync(join(page.dir, 'page.tsx'), 'utf8')))

/** The app/<group>/portal directory that owns the page. */
const portalRoot = (dir: string) => dir.split(sep).slice(0, dir.split(sep).indexOf('portal') + 1).join(sep)

it('covers the known portal detail pages that can answer 404', () => {
  expect(portalNotFoundPages.map(page => page.url).sort()).toEqual(expect.arrayContaining(['portal/arenden/[caseId]', 'portal/fakturor/[id]']))
})

it.each(portalNotFoundPages.map(page => [page.url, page] as const))('%s has no loading boundary above it', (_url, page) => {
  const parts = page.dir.split(sep)
  const ancestors = parts.map((_, i) => parts.slice(0, i + 1).join(sep))
  expect(ancestors.filter(dir => existsSync(join(dir, 'loading.tsx')))).toEqual([])
  expect(pages().filter(other => other.url === page.url)).toHaveLength(1)
})

it.each(portalNotFoundPages.map(page => [page.url, page] as const))('%s keeps the portal layout, error and not-found pages', async (_url, page) => {
  const group = portalRoot(page.dir)
  const layout = await import(`@/${group}/layout`)
  expect(layout.default).toBe((await import('@/app/portal/layout')).default)
  expect(layout.dynamic).toBe('force-dynamic')
  expect((await import(`@/${group}/not-found`)).default).toBe((await import('@/app/portal/not-found')).default)
  expect(existsSync(join(group, 'error.tsx'))).toBe(true)
})
