// r4456: 20.6
import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToReadableStream } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

vi.mock('@/app/admin/customers/[id]/document-actions', () => ({
  uploadCustomerAuthorizationDocumentAction: vi.fn(),
  archiveCustomerAuthorizationDocumentAction: vi.fn(),
  setCustomerAuthorizationDocumentActiveAction: vi.fn(),
  verifyCustomerAuthorizationDocumentAndRequestDataAction: vi.fn(),
}))
vi.mock('@/app/admin/customers/[id]/switch-create-actions', () => ({ createDynamicSupplierSwitchRequestAction: vi.fn() }))
vi.mock('@/app/admin/ediel/routes/actions', () => ({
  quickFixEdielProfileBasicsAction: vi.fn(), quickFixEdielRouteActivationAction: vi.fn(),
  quickFixEdielTargetEmailAction: vi.fn(), quickFixGridOwnerEdielIdAction: vi.fn(),
}))

async function html(element: ReactElement) {
  const stream = await renderToReadableStream(element)
  await stream.allReady
  return new Response(stream).text()
}

it('kundkortet väljer fortfarande flik och kontrollerar rollen innan innehållet visas', () => {
  const page = readFileSync('app/admin/customers/[id]/page.part-4.tsx', 'utf8')
  for (const [tab, name] of [['switch-operations', 'CustomerSwitchOperationsCard'], ['authorization-documents', 'CustomerAuthorizationDocumentsCard']]) {
    const section = page.split('isPlatformAdmin && activeTab === "' + tab + '" ? (')[1]?.split('</SectionAnchor>')[0]
    expect(section).toContain('<' + name)
    expect(section).toContain('customerId={id}')
    expect(page).not.toContain('from "@/components/admin/customers/' + name + '"')
  }
  expect(page).toContain('from "./lazyCustomerForms"')
})

it.each(['switch', 'documents'])('läser bara vald modul vid första visningen av %s och renderar den på servern', async first => {
  vi.resetModules()
  const loaded: string[] = []
  vi.doMock('@/components/admin/customers/CustomerSwitchOperationsCard', async original => {
    loaded.push('switch')
    return original()
  })
  vi.doMock('@/components/admin/customers/CustomerAuthorizationDocumentsCard', async original => {
    loaded.push('documents')
    return original()
  })
  const { CustomerAuthorizationDocumentsCard, CustomerSwitchOperationsCard } = await import('@/app/admin/customers/[id]/lazyCustomerForms')
  expect(loaded).toEqual([])
  // Nexts klientreferens måste kunna läsas som en komponent, inte ytterligare en lazy-referens.
  expect(typeof CustomerAuthorizationDocumentsCard).toBe('function')
  expect(typeof CustomerSwitchOperationsCard).toBe('function')
  const customerId = 'syntetisk-kund'
  const common = { customerId, sites: [], meteringPoints: [] }
  const documents = createElement(CustomerAuthorizationDocumentsCard, { ...common, documents: [], powersOfAttorney: [] })
  const switches = createElement(CustomerSwitchOperationsCard, {
    ...common, isPlatformAdmin: true, switchRequests: [], switchEvents: [], outboundRequests: [],
    edielMessages: [], edielRecommendationRoutes: [],
  })
  const order = first === 'switch' ? [switches, documents] : [documents, switches]
  const firstView = await html(order[0])
  expect(loaded).toEqual([first])
  const secondView = await html(order[1])
  expect(loaded).toEqual([first, first === 'switch' ? 'documents' : 'switch'])
  const [switchView, documentView] = first === 'switch' ? [firstView, secondView] : [secondView, firstView]
  expect(switchView).toContain('Aktiva leverantörsbyten')
  expect(switchView).not.toContain('document_file')
  expect(documentView).toContain('name="customer_id" value="syntetisk-kund"')
  expect(documentView).toContain('name="document_file"')
  expect(documentView).not.toContain('Aktiva leverantörsbyten')
  expect(await html(order[0])).toContain(first === 'switch' ? 'Aktiva leverantörsbyten' : 'name="document_file"')
  expect(loaded).toHaveLength(2)
})
