// API-193: the published guide offers a runnable, write-free first call for Website and
// Customer Portal, and a first linked-customer read with its scope and assertion note.
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import CustomerPortalApiDocumentationPage from '@/app/developers/customer-portal-api/page'
import { PUBLIC_API_ROUTES } from '@/lib/api/publicRouteRegistry'

const codeBlocks = vi.hoisted(() => new Map<string, string>())
vi.mock('@/components/developers/CopyCodeBlock', () => ({
  CopyCodeBlock: ({ label, code }: { label: string; code: string }) => {
    codeBlocks.set(label, code)
    return null
  },
}))

function render() {
  codeBlocks.clear()
  return renderToStaticMarkup(CustomerPortalApiDocumentationPage())
}

function scopesFor(path: string) {
  return PUBLIC_API_ROUTES.find(route => route.method === 'GET' && route.path === path)?.scopes
}

describe('Customer Portal guide first calls', () => {
  it('shows a runnable read-only integration context call with its real scope', () => {
    const html = render()
    const first = codeBlocks.get('First call: integration context')
    expect(first).toBeDefined()
    expect(first).toMatch(/curl[^\n]*-X GET|curl -sS/)
    expect(first).toContain('/api/v1/integration/context')
    expect(first).toContain('Authorization: Bearer $GRIDEX_API_KEY')
    expect(first).toContain('$GRIDEX_API_BASE_URL')
    expect(first).not.toMatch(/-X (POST|PUT|PATCH|DELETE)|--data|-d /)
    expect(scopesFor('/api/v1/integration/context')).toEqual(['integration_context.read'])
    expect(html).toContain('integration_context.read')
    expect(codeBlocks.has('Authentication example')).toBe(false)
  })

  it('shows a first linked-customer read with scope and customer assertion guidance', () => {
    const html = render()
    const read = codeBlocks.get('First linked customer read')
    expect(read).toBeDefined()
    expect(read).toContain('/api/v1/customer/contracts')
    expect(read).toContain('x-gridex-customer-portal-user-id')
    expect(read).toContain('x-gridex-customer-assertion')
    expect(scopesFor('/api/v1/customer/contracts')).toEqual(['customer_contracts.read'])
    expect(html).toContain('customer_contracts.read')
  })
})
