// Queue item from track 8 (README §13): the customer card's fullmakt documents
// card dropped manualMail and documentAuditPage from the relations response, so
// the history list made a second relations request (view=chain) on every mount.
// The card now passes the whole response through; the list fetches only older
// history pages on demand.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Run effects during the server render so a fetch on mount is observable.
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return { ...actual, default: { ...actual, useEffect: (effect: () => void) => { effect() } }, useEffect: (effect: () => void) => { effect() } }
})
vi.mock('@/app/admin/customers/[id]/document-actions', () => ({
  archiveCustomerAuthorizationDocumentAction: async () => {},
  setCustomerAuthorizationDocumentActiveAction: async () => {},
  verifyCustomerAuthorizationDocumentAndRequestDataAction: async () => {},
}))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))

import DocumentHistoryList from '@/components/admin/customers/document-card/DocumentHistoryList'
import { RELATIONS_LOAD_ERROR, relationsFromResponse } from '@/components/admin/customers/document-card/helpers'
import type { RelationsResponse } from '@/components/admin/customers/document-card/types'
import type { CustomerAuthorizationDocumentRow } from '@/lib/operations/types'

const document = { id: 'doc-1', company_id: 'company-1', customer_id: 'customer-1', site_id: null, metering_point_id: null,
  customer_contract_id: null, power_of_attorney_id: null, replaced_document_id: null, document_type: 'power_of_attorney',
  status: 'active', title: 'Fullmakt', file_name: 'fullmakt.pdf', file_path: 'x', metadata: {}, uploaded_at: '2026-12-01T10:00:00Z',
  created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z' } as unknown as CustomerAuthorizationDocumentRow
const render = (relations: RelationsResponse) => renderToStaticMarkup(React.createElement(DocumentHistoryList, {
  customerId: 'customer-1', sites: [], documentsForRender: [document], powersOfAttorney: [], relations,
}))

afterEach(() => { vi.unstubAllGlobals() })

describe('one relations request feeds the whole card', () => {
  it('keeps the manual e-mail chain and the audit paging from the response', () => {
    const manualMail = { visible: false as const, reason: 'missing_permission' as const }
    const documentAuditPage = { limit: 200, returned: 200, hasMore: true, nextCursor: '2026-12-01T00:00:00.000Z|00000000-0000-4000-8000-000000000001' }
    expect(relationsFromResponse({ documentAuditLogs: [], manualMail, documentAuditPage })).toEqual({
      gridOwnerDataRequests: [], outboundRequests: [], switchRequests: [], documentAuditLogs: [], manualMail, documentAuditPage })
  })

  it('shows a failed load as an incomplete chain with an error, not as an empty one', () => {
    const relations = relationsFromResponse(null)
    expect(relations.manualMail).toEqual({ visible: true, complete: false, attempts: [], error: RELATIONS_LOAD_ERROR })
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const html = render(relations)
    expect(html).toContain(RELATIONS_LOAD_ERROR)
    expect(html).toContain('Listan över utskick är ofullständig')
  })

  it('the history list makes no request of its own on mount, also while the card is still loading', () => {
    const fetchSpy = vi.fn(() => new Promise(() => {}))
    vi.stubGlobal('fetch', fetchSpy)
    const loading = render({ gridOwnerDataRequests: [], outboundRequests: [], switchRequests: [], documentAuditLogs: [] })
    expect(loading).toContain('Hämtar manuella utskick…')
    render(relationsFromResponse({ documentAuditLogs: [], manualMail: { visible: true, complete: true, attempts: [] },
      documentAuditPage: { limit: 200, returned: 0, hasMore: false, nextCursor: null } }))
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
