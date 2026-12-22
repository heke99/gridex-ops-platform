// H45: befintlig kund väljs genom sökning i det egna bolaget, inte med ett inklistrat ID.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  company: 'bolag-a', readDenied: false,
  list: vi.fn(async (_options: unknown) => ({ rows: [] as unknown[], hasMore: false })),
}))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: vi.fn(async () => { if (io.readDenied) throw new Error('permission_denied customers.read') }) }))
vi.mock('@/lib/customers/adminIntakeScope', () => ({ requireAdminCustomerIntakeContext: vi.fn(async () => ({ companyId: io.company, actor: { userId: 'u' } })) }))
vi.mock('@/lib/customers/getCustomers', () => ({ listCustomersPageForCompany: io.list }))

import { searchExistingCustomersAction } from '@/app/admin/customers/intake/existingCustomerSearch'
import { ExistingCustomerPicker, existingCustomerLabel } from '@/components/admin/customers/ExistingCustomerPicker'
import { IntakeCompanyBinding } from '@/components/admin/customers/IntakeCompanyBinding'

beforeEach(() => { io.company = 'bolag-a'; io.readDenied = false; io.list.mockClear() })

describe('sökningen', () => {
  it('söker bara i det egna bolaget, högst tio träffar och utan totalräkning', async () => {
    io.list.mockResolvedValueOnce({ hasMore: true, rows: [
      { id: 'k1', company_name: null, full_name: 'Kund Ett', customer_number: '1001', email: 'ett@example.test', phone: null, personal_number: '19900101-0000' },
    ] })
    const result = await searchExistingCustomersAction('bolag-a', '  Kund ')
    expect(io.list).toHaveBeenCalledWith({ companyId: 'bolag-a', query: 'Kund', page: 1, pageSize: 10, summaryOnly: true, includeTotal: false })
    expect(result).toEqual({ ok: true, hasMore: true, matches: [{ id: 'k1', name: 'Kund Ett', customerNumber: '1001', contact: 'ett@example.test' }] })
    expect(JSON.stringify(result)).not.toContain('19900101')
  })
  it('söker inte om bolaget har bytts, texten är för kort eller läsrätten saknas', async () => {
    io.company = 'bolag-b'
    expect(await searchExistingCustomersAction('bolag-a', 'Kund')).toMatchObject({ ok: false, message: expect.stringContaining('bytt bolag') })
    io.company = 'bolag-a'
    expect(await searchExistingCustomersAction('bolag-a', 'K')).toMatchObject({ ok: false })
    io.readDenied = true
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const denied = await searchExistingCustomersAction('bolag-a', 'Kund')
    log.mockRestore()
    expect(denied).toEqual({ ok: false, message: 'Det gick inte att söka just nu. Försök igen.' })
    expect(io.list).not.toHaveBeenCalled()
  })
})

describe('fältet', () => {
  const html = (defaultValue: string) => renderToStaticMarkup(createElement(IntakeCompanyBinding, { companyId: 'bolag-a' } as Parameters<typeof IntakeCompanyBinding>[0], createElement(ExistingCustomerPicker, { defaultValue, inputClassName: 'x' })))
  it('har en etikett och skickar kundens ID dolt', () => {
    expect(html('')).toMatch(/<label for="([^"]+)"[^>]*>Sök befintlig kund<\/label>/)
    expect(html('k1')).toContain('<input type="hidden" name="existingCustomerId" value="k1"/>')
    expect(html('k1')).toContain('Ta bort valet')
    expect(html('')).not.toContain('kund-ID')
  })
  it('visar namn, kundnummer och kontakt i träffen', () => {
    expect(existingCustomerLabel({ id: 'k1', name: 'Kund Ett', customerNumber: '1001', contact: null })).toBe('Kund Ett · kundnummer 1001')
  })
})
