// Port of #1247: the portal invoice detail resolves its customer-scoped invoice
// before any loading boundary streams, so notFound() keeps HTTP 404
// (node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/loading.md "Status codes").
import { existsSync, readdirSync } from 'node:fs'
import { join, sep } from 'node:path'
import { expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

/** All app/ directories that serve /portal/fakturor/[id] as a page (route groups are transparent). */
function invoiceDetailPageDirs(dir = 'app', url: string[] = []): string[] {
  const found: string[] = []
  if (url.join('/') === 'portal/fakturor/[id]' && ['page.tsx', 'page.ts'].some(f => existsSync(join(dir, f)))) found.push(dir)
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('_') || entry.name.startsWith('@')) continue
    const segment = /^\(.+\)$/.test(entry.name) ? [] : [entry.name]
    found.push(...invoiceDetailPageDirs(join(dir, entry.name), [...url, ...segment]))
  }
  return found
}

it('serves exactly one invoice detail page with no loading boundary above it', () => {
  const dirs = invoiceDetailPageDirs()
  expect(dirs).toHaveLength(1)
  const parts = dirs[0].split(sep)
  const ancestorsWithLoading = parts.map((_, i) => parts.slice(0, i + 1).join(sep)).filter(d => existsSync(join(d, 'loading.tsx')))
  expect(ancestorsWithLoading).toEqual([])
})

it('keeps the portal layout, error and not-found pages for the invoice detail', async () => {
  const [dir] = invoiceDetailPageDirs()
  const group = dir.split(sep).slice(0, dir.split(sep).indexOf('portal') + 1).join(sep)
  const layout = await import(`@/${group}/layout`)
  const portalLayout = await import('@/app/portal/layout')
  expect(layout.default).toBe(portalLayout.default)
  expect(layout.dynamic).toBe('force-dynamic')
  expect((await import(`@/${group}/not-found`)).default).toBe((await import('@/app/portal/not-found')).default)
  expect(existsSync(join(group, 'error.tsx'))).toBe(true)
})
