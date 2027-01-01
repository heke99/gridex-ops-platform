// #1655 del 21. Prova vad ägaren ser och lämnar i varje formulär. Inget skickas.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { FirstZ03Consent } from '@/components/admin/go-live/FirstZ03Consent'
import { FirstMailConsent } from '@/components/admin/go-live/FirstMailConsent'
import { FIRST_MAIL_HOLD } from '@/lib/email/firstMailApproval'
import SignaturePage from '@/app/admin/customers/[id]/contracts/[contractId]/signature/page'
import { localChromium, offlineAdmin, origin } from './helpers/adminWorkflowBrowser'
import { ownerScreenshots } from './helpers/ownerScreenshots'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageAccess: async () => ({ userId: 'agare', companyId: 'bolag', permissions: ['contracts.read', 'contracts.request_signature'] }), isPlatformAdminContext: () => false }))
vi.mock('@/lib/tenant/entityGuards', () => ({ loadCustomerTenantContext: async () => ({ companyId: 'bolag' }), assertContractTenant: vi.fn() }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentAdminAction: async () => true }))
vi.mock('@/lib/customers/protectedIdentity', () => ({ protectedCustomerAccess: async () => 'none' }))
vi.mock('@/lib/tenant/governance', () => ({ canSendSignatureForCompany: async () => true }))
vi.mock('@/lib/customer-contracts/autoSendSigningLink', () => ({ contractHasValidSigningSite: async () => true }))
vi.mock('@/lib/customer-contracts/signatureEmailReadiness', () => ({ signatureEmailBlocker: async () => null }))
const forbidden = vi.hoisted(() => vi.fn(() => { throw Error('Utskick förbjudet') }))
vi.mock('@/app/admin/customers/[id]/contracts/[contractId]/signature/actions', () => ({
  sendContractSignatureLinkAction: forbidden, registerEarlyStartAction: forbidden,
}))
vi.mock('@/app/admin/platform/go-live/first-z03-actions', () => ({ approveFirstZ03Action: forbidden, changeZ03AutomationAction: forbidden }))
vi.mock('@/app/admin/platform/go-live/first-mail-actions', () => ({ approveFirstMailAction: forbidden }))
vi.mock('@/lib/email/firstMailApproval', async load => ({
  ...await load<typeof import('@/lib/email/firstMailApproval')>(), firstMailApproverText: async () => 'Syntetisk Ägare kan godkänna.',
}))
let waiting = false
const email = '735999888000000017@example.invalid'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  const values: Record<string, unknown> = {
    company_memberships: { status: 'active', is_active: true, accepted_at: '2025-01-01T00:00:00Z', disabled_at: null, removed_at: null, suspended_at: null },
    customers: { full_name: 'Syntetisk Kund', email, customer_number: 'GRIDEX-100001' },
    customer_contracts: { contract_publication_version_id: 'p', contract_product_version_id: 'v', price_plan_version_id: 'pris', legal_bundle_version_id: 'villkor',
      contract_name: 'Kundspecifikt avtal', status: waiting ? 'pending_signature' : 'draft', signed_at: null, starts_at: '2026-11-30T00:00:00+01:00' },
    customer_contract_signature_requests: waiting ? [{ id: 'prov', recipient_email: email,
      created_at: '2026-11-01T11:00:00Z', expires_at: '2026-11-08T11:00:00Z' }] : [],
    communication_logs: [{ id: 'log', status: 'queued', signature_request_id: 'prov' }],
    tenant_email_outbox: [{ communication_log_id: 'log', status: 'blocked_tenant_state', blocked_reason: FIRST_MAIL_HOLD }],
  }
  if (!(table in values)) throw Error(table)
  const data = values[table]
  const q = { select: () => q, eq: () => q, in: () => q, is: () => q, order: () => q, limit: () => q, single: () => q, maybeSingle: () => q,
    data, count: Array.isArray(data) ? data.length : null, error: null }
  return q
} } }))

const companyId = 'bolag'
const switches = '/admin/operations/switches'
const signature = '/admin/customers/kund/contracts/avtal/signature'
const contract = { customerId: 'kund', contractId: 'avtal', customer: 'Syntetisk Kund', contract: 'Kundspecifikt avtal' }
const owner = { ownerName: 'Syntetisk Ägare', isOwner: true, decisions: [] }

it.runIf(localChromium)('ägaren väljer första bytet, kontrollerar länken och godkänner första mejlet lokalt', async () => {
  waiting = false
  let step: 'byte' | 'mejl' | 'stopp' = 'byte'
  await offlineAdmin(async ({ pathname }) => {
    if (pathname === signature) return renderToStaticMarkup(await SignaturePage({
      params: Promise.resolve({ id: contract.customerId, contractId: contract.contractId }), searchParams: Promise.resolve({}),
    }))
    if (pathname !== switches) throw Error(pathname)
    if (step === 'byte') return renderToStaticMarkup(createElement(FirstZ03Consent, {
      companyId, status: { companyId, allowed: false, pending: false, bindingId: 'prov', choice: { bindingId: 'prov', enabled: true, version: '1' } },
      contracts: { rows: [contract], more: false },
    }))
    if (step === 'stopp') return renderToStaticMarkup(createElement(FirstMailConsent, {
      companyId, view: { ...owner, globallyFrozen: true, waiting: 0, items: [] },
    }))
    return renderToStaticMarkup(createElement(FirstMailConsent, {
      companyId, view: { ...owner, globallyFrozen: false, waiting: 1, items: [{
        id: 'prov', channel: 'customer_email', kind: 'Avtal att signera', recipientName: contract.customer,
        recipientAddress: email, sender: 'avsandare@example.invalid', subject: 'Provavtal att signera',
        content: 'Hej Syntetisk Kund! Du kan nu läsa och signera provavtalet.', attachments: [], stoppedAt: null,
        approval: { binding: 'prov', basis: 'prov' }, obstacle: null,
      }] },
    }))
  }, async page => {
    const shot = await ownerScreenshots(page)
    await page.addInitScript(() => document.addEventListener('submit', event => {
      event.preventDefault()
      const fields = new FormData(event.target as HTMLFormElement)
      document.body.dataset.post = JSON.stringify(Object.fromEntries(fields))
    }, true))
    const post = () => page.evaluate(() => JSON.parse(document.body.dataset.post ?? 'null'))
    await page.goto(origin + switches + '#forsta-anmalan')
    const approve = page.getByRole('button', { name: 'Godkänn första anmälan om leverantörsbyte' })
    await approve.click()
    expect(await post()).toBeNull()
    await page.getByRole('combobox').selectOption({ label: 'Syntetisk Kund: Kundspecifikt avtal' })
    await approve.click()
    expect(await post()).toBeNull()
    await page.getByRole('checkbox').check()
    await shot('06-byte')
    await approve.click()
    expect(await post()).toEqual({ first_z03: 'approve', contract_choice: 'kund/avtal' })

    await page.goto(origin + signature)
    expect(await page.getByLabel('Mottagarens e-post').inputValue()).toBe(email)
    expect(await page.getByLabel('Mottagarens e-post').isEditable()).toBe(false)
    await shot('07-signering')
    await page.getByRole('button', { name: 'Skicka signeringslänk' }).click()
    expect(await post()).toMatchObject({ customer_id: 'kund', contract_id: 'avtal', recipient_email: email })

    step = 'mejl'
    waiting = true
    await page.reload()
    expect(await page.getByRole('status').innerText()).toContain('har inte skickats')
    await shot('07-vantar')
    await page.getByRole('link', { name: 'Visa mejlet' }).click()
    await page.waitForURL(origin + switches + '#forsta-mejlet')
    const mail = page.getByRole('button', { name: 'Godkänn första mejlet till kund' })
    await mail.click()
    expect(await post()).toBeNull()
    await page.getByRole('checkbox').check()
    await shot('08-mejl')
    await mail.click()
    expect(await post()).toEqual({ first_mail: 'approve' })

    step = 'stopp'
    await page.reload()
    expect(await page.getByRole('alert').innerText()).toContain('Utskick av mejl är stoppade')
    expect(await page.getByRole('button').count()).toBe(0)
    await shot('13-stopp')
    expect(forbidden).not.toHaveBeenCalled()
  })
}, 60000)
