import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import Page from '@/app/admin/ediel/test-center/metering-to-invoice/page'

const actor = vi.hoisted(() => ({ isPlatformAdmin: true, roles: ['platform_admin'] }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: async () => actor }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/ediel/testing/testCenterRuntimeReadModel', () => ({ loadTestCenterRuntimeOptions: async () => ({
  companies: [{ id: 'hidden-company', name: 'Provbolag' }],
  customers: [{ id: 'hidden-customer', company_id: 'hidden-company', customer_number: 'K17' }],
  messages: [{ id: 'hidden-message', company_id: 'hidden-company', customer_id: 'hidden-customer',
    message_code: 'internal_code', status: 'internal_status', created_at: '2027-01-01T10:00:00Z' }],
  error: null,
}) }))
vi.mock('@/app/admin/ediel/test-center/actions', () => ({
  importRawEdifactAndRunTestCenterAction: vi.fn(), runTestCenterMeteringToInvoiceAction: vi.fn(),
}))

// Läser sidans text del för del. Text i stängda detaljrutor räknas inte som synlig.
function textOutsideDetails(html: string) {
  let hidden = 0
  const text: string[] = []
  for (const part of html.split('<')) {
    const end = part.indexOf('>')
    const tag = part.slice(0, end)
    if (tag === 'details' || tag.startsWith('details ')) hidden += 1
    if (hidden === 0) text.push(part.slice(end + 1))
    if (tag === '/details') hidden -= 1
  }
  return text.join('')
}

it.each([[true, 'platform_admin', false], [false, 'super_admin', false], [true, 'super_admin', true]] as const)(
  'visar provuppgifter för plattform %s och roll %s', async (platform, role, allowed) => {
    actor.isPlatformAdmin = platform
    actor.roles = [role]
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ runStatus: 'error', runMessage: 'error_code' }) }))
    expect(html).toContain('value="hidden-message"')
    expect(html).toContain('Provbolag · Kund K17')
    expect(html.includes('internal_code')).toBe(allowed)
    expect(html.includes('error_code')).toBe(allowed)
    const visible = textOutsideDetails(html)
    expect(visible).toContain('Provbolag · Kund K17')
    expect(visible).not.toMatch(/hidden-|internal_code|internal_status|error_code|trace|EDIFACT|UTILTS/)
    expect(html).not.toMatch(/<details[^>]*\bopen\b/)
  },
)
