// AUD-API-2026-12-02 F1: a Staff attachment upload that aborted before anything
// was stored (SupportAttachmentUploadAbortedError / quota refusal) must release
// the Idempotency-Key like the customer route (API-70/71), so the documented
// "retry" with the same key runs instead of answering 409 previous_attempt_failed.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

type Row = Record<string, unknown>
const m = vi.hoisted(() => ({ row: null as Row | null, uploads: 0, failNext: null as null | 'aborted' | 'quota' }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  if (table !== 'customer_portal_write_idempotency') throw Error(`unexpected table ${table}`)
  let action = 'read'
  let payload: Row = {}
  const filters: Row = {}
  const matches = () => Boolean(m.row) && Object.entries(filters).every(([key, value]) => m.row![key] === value)
  const terminal = async () => {
    if (action === 'insert') {
      if (m.row) return { data: null, error: { code: '23505' } }
      m.row = { ...payload, id: 'ledger_synthetic' }
      return { data: m.row, error: null }
    }
    if (action === 'update') {
      if (!matches()) return { data: null, error: null }
      Object.assign(m.row!, payload)
      return { data: { id: m.row!.id }, error: null }
    }
    if (action === 'delete') { if (matches()) m.row = null; return { data: null, error: null } }
    return { data: matches() ? m.row : null, error: null }
  }
  const builder = {
    insert(value: Row) { action = 'insert'; payload = value; return builder },
    update(value: Row) { action = 'update'; payload = value; return builder },
    delete() { action = 'delete'; return builder },
    select() { return builder },
    eq(key: string, value: unknown) { filters[key] = value; return builder },
    is(key: string, value: unknown) { filters[key] = value; return builder },
    maybeSingle: terminal,
    then(resolve: (value: unknown) => unknown) { return terminal().then(resolve) },
  }
  return builder
} } }))

const COMPANY = '0000000a-0000-4000-8000-000000000000'
const CASE_ID = '000000c1-0000-4000-8000-000000000000'
const CUSTOMER = '000000d1-0000-4000-8000-000000000000'

vi.mock('@/lib/staff-api/cases', async (original) => ({
  ...await original<typeof import('@/lib/staff-api/cases')>(),
  findStaffCase: async () => ({ id: CASE_ID, company_id: COMPANY, customer_id: CUSTOMER, source: 'tenant_support_staff_api', status: 'open' }),
}))
vi.mock('@/lib/customer-service/supportAttachments', async (original) => {
  const actual = await original<typeof import('@/lib/customer-service/supportAttachments')>()
  return {
    ...actual,
    addSupportAttachment: async () => {
      m.uploads += 1
      if (m.failNext === 'aborted') { m.failNext = null; throw new actual.SupportAttachmentUploadAbortedError({ message: 'storage down' }) }
      if (m.failNext === 'quota') { m.failNext = null; throw new actual.SupportAttachmentQuotaExceededError() }
      return {
        public_reference: 'support_attachment_synthetic', file_name: 'a.pdf', detected_mime_type: 'application/pdf', byte_size: 4,
        sha256: 'f'.repeat(64), uploaded_by_kind: 'staff', visibility: 'internal', scan_status: 'released', scan_reason: null,
        created_at: '2026-12-02T08:00:00Z',
      }
    },
  }
})
vi.mock('@/lib/staff-api/http', async (original) => {
  const actual = await original<typeof import('@/lib/staff-api/http')>()
  return {
    ...actual,
    withStaffApi: async (_request: NextRequest, _options: unknown, handler: (context: Row) => Promise<Response>) => {
      try {
        return await handler({ companyId: COMPANY, actorUserId: '0000057a-0000-4000-8000-000000000000', apiClientId: '00000ca1-0000-4000-8000-000000000000', permissions: ['cases.write'], startedAt: Date.now() })
      } catch (error) { return actual.staffApiError(error) }
    },
  }
})

import { postStaffCaseAttachment } from '@/lib/staff-api/caseHandlers'

function upload() {
  const request = new NextRequest('https://ops.example.invalid/api/v1/staff/cases/support_case_x/attachments', {
    method: 'POST',
    headers: { 'idempotency-key': 'synthetic_staff_upload_key_0001', 'content-type': 'application/pdf', 'x-file-name': 'a.pdf' },
    body: new Uint8Array([37, 80, 68, 70]),
  })
  return postStaffCaseAttachment(request, { params: Promise.resolve({ reference: `support_case_${'a'.repeat(32)}` }) })
}

beforeEach(() => { m.row = null; m.uploads = 0; m.failNext = null; vi.spyOn(console, 'error').mockImplementation(() => undefined) })

describe('Staff attachment upload releases the key when nothing was stored', () => {
  it.each(['aborted', 'quota'] as const)('a %s upload can be retried with the same Idempotency-Key', async (failure) => {
    m.failNext = failure
    const first = await upload()
    expect([503, 429]).toContain(first.status)
    expect(m.row).toBeNull()

    const retry = await upload()
    expect(retry.status).toBe(201)
    expect(retry.headers.get('Idempotency-Replayed')).toBe('false')
    expect(m.uploads).toBe(2)
    expect(m.row).toMatchObject({ status: 'completed' })
  })

  it('a completed upload still replays its stored result', async () => {
    const first = await upload()
    expect(first.status).toBe(201)
    const replay = await upload()
    expect(replay.headers.get('Idempotency-Replayed')).toBe('true')
    expect(m.uploads).toBe(1)
  })
})
