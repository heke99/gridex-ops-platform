// Plan §11 owner decisions 3 and 4 (2026-12-20), the customer card side on the branch: the
// Dokument tab is shown to company staff who may upload (masterdata.write), never to staff
// without it; the tenant workspace group lists it; the Avtal & fullmakt card offers the
// upload to whoever may upload; the upload form for company staff is fullmakt-only, without
// the platform automation switches, and offers the contracts of the chosen facility; ended
// contracts are not offered. Rendered with react-dom/server; synthetic data only.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { CustomerOpsReadiness } from '@/lib/opsMaster/readiness'
import type { CustomerSiteRow } from '@/lib/masterdata/types'

vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
vi.mock('@/app/admin/customers/[id]/document-actions', () => ({ uploadCustomerAuthorizationDocumentAction: async () => ({ status: 'idle' }) }))

import { canShowCustomerWorkspaceTab } from '@/app/admin/customers/[id]/page.part-1'
import { TENANT_WORKSPACE_GROUPS, tenantWorkspaceGroups } from '@/app/admin/customers/[id]/workspaceGroups'
import LegalCard from '@/components/admin/customers/CustomerLegalReadinessCard'
import UploadForm from '@/components/admin/customers/document-card/UploadForm'
import { uploadContractOptions } from '@/components/admin/customers/document-card/uploadContractOptions'

const readiness = { canStartSupplierSwitch: false, canRequestFacilityData: false, canSendMail: true, hasTerms: true, hasPrivacy: true, hasWithdrawal: true, hasPriceSnapshot: true, hasPowerOfAttorneyAcceptance: false, hasActivePowerOfAttorney: false, hasContractSnapshot: true, hasFacility: true, hasMeteringPoint: true, hasGridOwner: true, hasGridArea: true, hasEdielRoute: true, hasCommunicationLogs: false, blockers: [], siteReadiness: [], nextAction: { label: 'x', hrefTab: 'overview', description: '' } } as unknown as CustomerOpsReadiness
const sites = [
  { id: 'site-a', site_name: 'Anläggning A' },
  { id: 'site-b', site_name: 'Anläggning B' },
] as unknown as CustomerSiteRow[]

describe('Dokument tab on the customer card', () => {
  it('company staff see it only with the upload permission; platform admins always', () => {
    expect(canShowCustomerWorkspaceTab('authorization-documents', false, true)).toBe(false)
    expect(canShowCustomerWorkspaceTab('authorization-documents', false, true, false)).toBe(false)
    expect(canShowCustomerWorkspaceTab('authorization-documents', false, false, true)).toBe(true)
    expect(canShowCustomerWorkspaceTab('authorization-documents', true, false)).toBe(true)
    // Other platform-only tabs stay closed for company staff with the upload permission.
    expect(canShowCustomerWorkspaceTab('data-requests', false, true, true)).toBe(false)
    expect(canShowCustomerWorkspaceTab('switch-operations', false, true, true)).toBe(false)
  })

  it('the tenant workspace lists it under Avtal & anläggningar when visible', () => {
    const visible = (canUpload: boolean) => tenantWorkspaceGroups((tab) => canShowCustomerWorkspaceTab(tab, false, true, canUpload))
    expect(visible(true).find((group) => group.id === 'agreements')?.tabs).toContain('authorization-documents')
    expect(visible(false).find((group) => group.id === 'agreements')?.tabs).not.toContain('authorization-documents')
    expect(TENANT_WORKSPACE_GROUPS.flatMap((group) => group.tabs).filter((tab) => tab === 'authorization-documents')).toHaveLength(1)
  })
})

describe('Avtal & fullmakt card', () => {
  const render = (props: Record<string, unknown>) => renderToStaticMarkup(React.createElement(LegalCard, {
    customerId: 'customer-a', readiness, acceptances: [], documents: [], timeline: [], powersOfAttorney: [], ...props,
  }))

  it('offers the upload to company staff who may upload', () => {
    const html = render({ isPlatformAdmin: false, canUploadPowerOfAttorney: true })
    expect(html).toContain('href="/admin/customers/customer-a?tab=authorization-documents"')
    expect(html).toContain('Ladda upp kundens signerade fullmakt eller skicka en fullmaktslänk')
    expect(html).not.toContain('Be en behörig handläggare')
  })

  it('staff who may not upload are told to ask an authorised handler', () => {
    const html = render({ isPlatformAdmin: false, canUploadPowerOfAttorney: false })
    expect(html).not.toContain('tab=authorization-documents')
    expect(html).toContain('Be en behörig handläggare registrera kundens fullmakt')
  })

  it('without the new prop the platform admin keeps the link (unchanged default)', () => {
    expect(render({ isPlatformAdmin: true })).toContain('tab=authorization-documents')
    expect(render({ isPlatformAdmin: false })).not.toContain('tab=authorization-documents')
  })
})

describe('upload form', () => {
  const contracts = uploadContractOptions([
    { id: 'contract-a', status: 'signed', customer_site_id: 'site-a', contract_name: 'Fastpris 12 mån' },
    { id: 'contract-a-ended', status: 'terminated', customer_site_id: 'site-a', contract_name: 'Gammalt avtal' },
    { id: 'contract-b', status: 'pending_signature', site_id: 'site-b', contract_name: 'Rörligt' },
  ])

  it('ended contracts are not offered; the facility comes from customer_site_id or site_id', () => {
    expect(contracts).toEqual([
      { id: 'contract-a', siteId: 'site-a', label: 'Fastpris 12 mån (signed)' },
      { id: 'contract-b', siteId: 'site-b', label: 'Rörligt (pending_signature)' },
    ])
  })

  it('company staff get a fullmakt-only form without automation switches, with the facility’s contract chosen', () => {
    const html = renderToStaticMarkup(React.createElement(UploadForm, { customerId: 'customer-a', sites, documents: [], companyStaff: true, contracts }))
    expect(html).toContain('<input type="hidden" name="document_type" value="power_of_attorney"/>')
    expect(html).not.toContain('Avtalsdokument')
    for (const name of ['auto_create_grid_owner_requests', 'auto_create_switch_request', 'auto_queue_switch_outbound', 'request_type', 'requested_start_date']) {
      expect(html).not.toContain(`name="${name}"`)
    }
    expect(html).toContain('name="contract_id"')
    expect(html).toMatch(/<option value="contract-a" selected="">Fastpris 12 mån \(signed\)<\/option>/)
    expect(html).not.toContain('contract-b')
    expect(html).not.toContain('contract-a-ended')
  })

  it('platform admins keep the full form', () => {
    const html = renderToStaticMarkup(React.createElement(UploadForm, { customerId: 'customer-a', sites, documents: [], contracts }))
    expect(html).toContain('name="document_type"')
    expect(html).toContain('Avtalsdokument')
    expect(html).toContain('name="auto_create_switch_request"')
    expect(html).toContain('name="contract_id"')
  })
})
