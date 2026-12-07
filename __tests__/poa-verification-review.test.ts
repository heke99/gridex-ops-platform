// ediel-defect: D2-FULLMAKT-WEBBPASTAENDE
// The "Verifiera" action on the customer card is the manual verification of a
// website fullmakt stored as pending_verification. It must not unlock a
// fullmakt whose signer is not shown to be the customer unless an admin records
// a reasoned decision (written to the audit log), and the card shows why the
// fullmakt is pending.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/app/admin/customers/[id]/document-actions', () => ({
  archiveCustomerAuthorizationDocumentAction: async () => {},
  setCustomerAuthorizationDocumentActiveAction: async () => {},
  verifyCustomerAuthorizationDocumentAndRequestDataAction: async () => {},
}))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))

import {
  POA_VERIFICATION_OVERRIDE_MIN_LENGTH,
  requirePoaVerificationDecision,
  reviewPoaVerification,
  verifiedPoaVerificationMetadata,
} from '@/lib/customers/poaVerificationReview'
import DocumentHistoryList from '@/components/admin/customers/document-card/DocumentHistoryList'
import type { CustomerAuthorizationDocumentRow, PowerOfAttorneyRow } from '@/lib/operations/types'

const pending = (reasons: string[]) => ({ id: 'poa-1', status: 'pending_verification',
  metadata: { source: 'website_customer_applications', poa_verification: { status: 'pending_verification', reasons } } })

describe('reviewPoaVerification and the verification decision', () => {
  it('requires a reasoned override for a signer who is not shown to be the customer', () => {
    for (const reason of ['signer_identity_mismatch', 'signer_identity_invalid']) {
      const review = reviewPoaVerification(pending(['signature_not_verified', reason]))
      expect(review).toMatchObject({ pending: true, requiresOverride: true })
      expect(() => requirePoaVerificationDecision(review, null)).toThrow(/motiverat beslut/)
      expect(() => requirePoaVerificationDecision(review, 'kort')).toThrow(/motiverat beslut/)
      expect(requirePoaVerificationDecision(review, '  Kontrollerat BankID-kvitto: undertecknaren är kundens förmyndare.  '))
        .toBe('Kontrollerat BankID-kvitto: undertecknaren är kundens förmyndare.')
    }
  })

  it('verifies a pending fullmakt whose signer is the customer without an override', () => {
    const review = reviewPoaVerification(pending(['signature_not_verified']))
    expect(review).toMatchObject({ pending: true, requiresOverride: false, labels: [expect.stringMatching(/Signaturen är inte verifierad/)] })
    expect(requirePoaVerificationDecision(review, null)).toBeNull()
  })

  it('ignores stale reasons on a fullmakt that is no longer pending', () => {
    expect(reviewPoaVerification({ ...pending(['signer_identity_mismatch']), status: 'signed' }))
      .toEqual({ pending: false, reasons: [], labels: [], requiresOverride: false })
  })

  it('records who verified it and the override in metadata', () => {
    expect(verifiedPoaVerificationMetadata(pending(['signer_identity_mismatch']), { actorUserId: 'admin-1', verifiedAt: '2026-12-07T10:00:00Z',
      overrideReason: 'Kontrollerat mot fullmaktsoriginal och firmatecknare.' })).toEqual({
      source: 'website_customer_applications',
      poa_verification: { status: 'verified', reasons: ['signer_identity_mismatch'], verified_at: '2026-12-07T10:00:00Z',
        verified_by: 'admin-1', override_reason: 'Kontrollerat mot fullmaktsoriginal och firmatecknare.' },
    })
  })
})

describe('the customer card shows why a fullmakt awaits verification', () => {
  const document = { id: 'doc-1', company_id: 'company-1', customer_id: 'customer-1', site_id: null, metering_point_id: null,
    customer_contract_id: null, power_of_attorney_id: 'poa-1', replaced_document_id: null, document_type: 'power_of_attorney',
    status: 'uploaded', title: 'Signerad fullmakt', file_name: 'fullmakt.json', file_path: 'x', metadata: {}, created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z' } as unknown as CustomerAuthorizationDocumentRow
  const render = (poa: Record<string, unknown>) => renderToStaticMarkup(React.createElement(DocumentHistoryList, {
    customerId: 'customer-1', sites: [], documentsForRender: [document], powersOfAttorney: [poa as unknown as PowerOfAttorneyRow],
    relations: { gridOwnerDataRequests: [], outboundRequests: [], switchRequests: [], documentAuditLogs: [] },
  }))

  it('lists the reasons and asks for a reasoned decision when the signer is not the customer', () => {
    const html = render(pending(['signature_not_verified', 'signer_identity_mismatch']))
    expect(html).toContain('Fullmakten väntar på verifiering')
    expect(html).toContain('Undertecknaren är inte kunden.')
    expect(html).toContain('name="verification_override_reason"')
    expect(html).toContain(`minLength="${POA_VERIFICATION_OVERRIDE_MIN_LENGTH}"`)
  })

  it('shows the reasons without an override field when the signer is the customer', () => {
    const html = render(pending(['signature_not_verified']))
    expect(html).toContain('Fullmakten väntar på verifiering')
    expect(html).not.toContain('verification_override_reason')
  })

  it('shows nothing extra for a signed fullmakt', () => {
    expect(render({ id: 'poa-1', status: 'signed', metadata: {} })).not.toContain('Fullmakten väntar på verifiering')
  })
})
