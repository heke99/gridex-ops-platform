// AUD-API-2026-12-02 O4: transient 503 refusals told the client to try again ("Försök igen",
// "temporarily unavailable") but carried retryable=false, and registry codes documented as
// retryable (public-api-error-registry.json) were answered retryable=false by routes that did not
// pass the flag. The envelope now follows the registry and the transient read/availability codes;
// an attachment upload is retryable only when the key was released (nothing stored).
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const m = vi.hoisted(() => ({ row: null as Row | null, failure: 'aborted' as 'aborted' | 'unconfirmed' }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', () => ({
  logIntegrationApiRequest: vi.fn(async () => undefined),
  requireIntegrationApiAccess: vi.fn(),
  currentIntegrationApiResponseContext: vi.fn(() => null),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  if (table !== 'customer_portal_write_idempotency') throw Error(`unexpected table ${table}`)
  let action = 'read'
  let payload: Row = {}
  const terminal = async () => {
    if (action === 'insert') { m.row = { ...payload, id: 'ledger_synthetic' }; return { data: m.row, error: null } }
    if (action === 'update') { Object.assign(m.row!, payload); return { data: { id: 'ledger_synthetic' }, error: null } }
    if (action === 'delete') { m.row = null; return { data: null, error: null } }
    return { data: m.row, error: null }
  }
  const builder = {
    insert(value: Row) { action = 'insert'; payload = value; return builder },
    update(value: Row) { action = 'update'; payload = value; return builder },
    delete() { action = 'delete'; return builder },
    select() { return builder },
    eq() { return builder },
    is() { return builder },
    maybeSingle: terminal,
    then(resolve: (value: unknown) => unknown) { return terminal().then(resolve) },
  }
  return builder
} } }))
vi.mock('@/lib/customer-portal/externalApi', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  requireCustomerPortalApiContext: async () => ({
    ok: true, startedAt: Date.now(),
    client: { id: 'client_synthetic', company_id: 'company_synthetic' },
    identity: { id: 'identity_synthetic', customer_id: 'customer_synthetic' },
  }),
}))
vi.mock('@/lib/customer-service/supportConversation', async (original) => ({
  ...await original<typeof import('@/lib/customer-service/supportConversation')>(),
  findCustomerSupportCase: async () => ({ id: 'case_synthetic', status: 'open' }),
}))
vi.mock('@/lib/customer-service/supportAttachments', async (original) => {
  const actual = await original<typeof import('@/lib/customer-service/supportAttachments')>()
  return {
    ...actual,
    addSupportAttachment: async () => {
      if (m.failure === 'aborted') throw new actual.SupportAttachmentUploadAbortedError({ message: 'storage down' })
      // The cleanup could not be confirmed: the key is marked failed, a same-key retry is a 409.
      throw new actual.SupportAttachmentError('attachment_unavailable', 'Filen kunde inte sparas just nu.', 503)
    },
  }
})

import { ApiInputError } from '@/lib/api/strictRequest'
import { handleCustomerPortalRouteError } from '@/lib/customer-portal/externalApi'
import { postSupportAttachment } from '@/lib/customer-service/supportApiHandlers'
import { withApiContractRepresentation } from '@/lib/integrations/apiResponseProfile'
import { staffApiError } from '@/lib/staff-api/http'

function upload() {
  return postSupportAttachment(new NextRequest('https://portal.example.invalid/api/v1/customer/support/cases/x/attachments', {
    method: 'POST', headers: { 'idempotency-key': 'synthetic_upload_key_0001', 'content-type': 'application/pdf' }, body: new Uint8Array([37, 80, 68, 70]),
  }), { params: Promise.resolve({ reference: 'support_case_synthetic' }) })
}
const portal = (code: string, status = 503) => handleCustomerPortalRouteError({
  request: new NextRequest('https://portal.example.invalid/api/v1/customer/invoices/x'), client: null, startedAt: Date.now(),
  error: new ApiInputError('Synthetic.', code, status),
}).json()
const boundary = async (code: string, status = 503) => (await withApiContractRepresentation('website', async () => { throw new ApiInputError('Synthetic.', code, status) })(
  new NextRequest('https://api.example.invalid/api/v1/website/quote', { method: 'POST' }))).json()

beforeEach(() => { m.row = null; m.failure = 'aborted'; vi.spyOn(console, 'error').mockImplementation(() => undefined) })

describe('transient 503 retryable flag', () => {
  it('an aborted customer upload (key released) is retryable', async () => {
    const response = await upload()
    expect(response.status).toBe(503)
    expect((await response.json()).error).toMatchObject({ code: 'attachment_unavailable', retryable: true })
    expect(m.row).toBeNull()
  })

  it('an upload whose cleanup is unconfirmed (key failed) stays retryable=false', async () => {
    m.failure = 'unconfirmed'
    const response = await upload()
    expect(response.status).toBe(503)
    expect((await response.json()).error).toMatchObject({ code: 'attachment_unavailable', retryable: false })
    expect(m.row).toMatchObject({ status: 'failed' })
  })

  it.each(['invoice_read_incomplete', 'invoice_read_model_unavailable', 'site_metering_points_read_incomplete', 'consumption_unavailable', 'contact_change_unavailable'])(
    'customer portal %s is retryable', async (code) => {
      expect((await portal(code)).error).toMatchObject({ code, retryable: true })
    })

  it('Staff staff_tenant_auth_unavailable is retryable', async () => {
    expect((await staffApiError(new ApiInputError('Synthetic.', 'staff_tenant_auth_unavailable', 503)).json()).error).toMatchObject({ retryable: true })
  })

  it.each([['api_auth_unavailable', 503], ['api_rate_limiter_unavailable', 503], ['platform_schema_not_ready', 503], ['rate_limited', 429]])(
    'registry code %s follows its registry retryable=true', async (code, status) => {
      expect((await boundary(code, status)).error).toMatchObject({ code, retryable: true })
    })

  it.each([['api_contract_profile_unavailable', 503], ['offer_reference_mismatch', 409], ['invalid_request', 422]])(
    '%s stays retryable=false', async (code, status) => {
      expect((await boundary(code, status)).error).toMatchObject({ code, retryable: false })
    })
})
