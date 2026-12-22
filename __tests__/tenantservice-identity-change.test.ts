import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * F12: personal / organization number changes. In-memory tables; the decision RPC is modelled on
 * gridex_decide_customer_identity_change_v1 (state checks + customer update + events).
 */

type Row = Record<string, unknown>
const db: Record<string, Row[]> = {}
const sent: Array<Record<string, unknown>> = []
const rpcCalls: Array<Record<string, unknown>> = []
let emailFails = false
let n = 0

function query(table: string) {
  const filters: Array<(row: Row) => boolean> = []
  let pending: Row[] | null = null
  let head = false
  let columns: string[] | null = null
  const api: Record<string, unknown> = {
    select: (selected?: string, options?: { head?: boolean }) => {
      if (options?.head) head = true
      // Contracts answer with the selected columns only, as the database does.
      if (table === 'customer_contracts' && selected && selected !== '*') columns = selected.split(',').map((column) => column.trim())
      return api
    },
    eq: (f: string, v: unknown) => { filters.push((r) => r[f] === v); return api },
    in: (f: string, v: unknown[]) => { filters.push((r) => v.includes(r[f])); return api },
    order: () => api,
    limit: () => api,
    insert: (value: Row) => {
      const row: Row = { id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, created_at: new Date().toISOString(), ...value }
      if (table === 'customer_identity_change_requests' && (db[table] ?? []).some((r) => r.status === 'pending_customer_approval' && r.customer_id === row.customer_id && r.field === row.field)) {
        pending = []
        ;(api as { conflict?: boolean }).conflict = true
        return api
      }
      db[table] = [...(db[table] ?? []), row]
      pending = [row]
      return api
    },
    rows: () => pending ?? (db[table] ?? []).filter((r) => filters.every((f) => f(r)))
      .map((r) => columns ? Object.fromEntries(columns.filter((column) => column in r).map((column) => [column, r[column]])) : r),
    single: async () => ((api as { conflict?: boolean }).conflict ? { data: null, error: { code: '23505' } } : { data: (api.rows as () => Row[])()[0] ?? null, error: null }),
    maybeSingle: async () => ({ data: (api.rows as () => Row[])()[0] ?? null, error: null }),
    then: (resolve: (v: unknown) => unknown) => {
      const rows = (api.rows as () => Row[])()
      return resolve({ data: head ? null : rows, count: rows.length, error: null })
    },
  }
  return api
}

function decideRpc(params: Row) {
  rpcCalls.push(params)
  const request = (db.customer_identity_change_requests ?? []).find((r) => r.id === params.p_request_id && r.company_id === params.p_company_id)
  if (!request) return { data: null, error: { message: 'identity_change_not_found' } }
  if (request.status !== 'pending_customer_approval') return { data: null, error: { message: 'identity_change_not_pending' } }
  if (params.p_outcome === 'applied' && request.approval_required && params.p_decided_by !== 'customer') return { data: null, error: { message: 'identity_change_requires_customer_approval' } }
  if (params.p_outcome === 'applied' && request.takeover_required) return { data: null, error: { message: 'identity_change_takeover_not_allowed' } }
  if (params.p_outcome === 'applied' && params.p_decided_by === 'customer') {
    const acceptance = params.p_acceptance as { confirmations?: Record<string, boolean> } | null
    if (acceptance?.confirmations?.same_party !== true) return { data: null, error: { message: 'identity_change_same_party_confirmation_required' } }
    request.acceptance_evidence = acceptance
  }
  if (params.p_outcome === 'applied') {
    const customer = db.customers.find((c) => c.id === request.customer_id && c.company_id === request.company_id) as Row
    if ((customer[request.field as string] ?? null) !== request.previous_value) return { data: null, error: { message: 'identity_change_stale' } }
    customer[request.field as string] = request.new_value
  }
  request.status = params.p_outcome
  db.customer_identity_change_events.push({ id: `e${++n}`, request_id: request.id, event_type: params.p_outcome, actor_kind: params.p_decided_by, customer_id: request.customer_id, company_id: request.company_id })
  return { data: { status: params.p_outcome, request_id: request.id }, error: null }
}

vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (companyId: string, table: string, columns: string, options?: { head?: boolean }) =>
    ((query(table).select as (c: string, o?: unknown) => unknown)(columns, options) as { eq: (f: string, v: unknown) => unknown }).eq('company_id', companyId),
  tenantInsert: (companyId: string, table: string, values: Row) => (query(table).insert as (v: Row) => unknown)({ company_id: companyId, ...values }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => query(table),
    rpc: async (name: string, params: Row) => name === 'gridex_find_customer_identity_change_by_token_v1'
      ? { data: (db.customer_identity_change_requests ?? []).filter((r) => r.token_hash === params.p_token_hash), error: null }
      : decideRpc(params),
  },
}))
vi.mock('@/lib/tenant/emailBranding', () => ({
  queueAndTrySendTenantEmail: async (input: Record<string, unknown>) => {
    if (emailFails) throw new Error('sender not ready')
    sent.push(input)
    return { outboxId: 'o1', ok: true }
  },
}))
vi.mock('@/lib/auth/urls', () => ({ getBaseAppUrl: () => 'https://app.example.test' }))

const A = '0000000a-0000-4000-8000-000000000000'
const B = '0000000b-0000-4000-8000-000000000000'
const CUSTOMER = '000000c1-0000-4000-8000-000000000000'
const STAFF = '000000f1-0000-4000-8000-000000000000'

beforeEach(() => {
  for (const key of Object.keys(db)) delete db[key]
  db.customers = [{ id: CUSTOMER, company_id: A, customer_type: 'private', customer_number: 'K-1001', personal_number: '19121212-1212', org_number: null, email: 'Kund@Example.test', full_name: 'Test Kund', status: 'active' }]
  db.legal_bundle_versions = [{ id: 'lb1', company_id: A }, { id: 'lbX', company_id: B }]
  db.legal_bundle_version_documents = [
    { legal_bundle_version_id: 'lb1', title: 'Allmänna avtalsvillkor', content_sha256: 'a'.repeat(64), sort_order: 1, rendered_body: 'Villkorstext A' },
    { legal_bundle_version_id: 'lbX', title: 'Annan tenants villkor', content_sha256: 'b'.repeat(64), sort_order: 1, rendered_body: 'Får inte visas' },
  ]
  db.companies = [{ id: A, name: 'Elbolaget' }]
  db.customer_contracts = []
  db.customer_identity_change_requests = []
  db.customer_identity_change_events = []
  sent.length = 0
  rpcCalls.length = 0
  emailFails = false
})

const base = { companyId: A, customerId: CUSTOMER, field: 'personal_number' as const, reason: 'Felregistrerat vid avtal', actorUserId: STAFF, samePartyConfirmed: true }
const confirmed = { samePartyConfirmed: true }

describe('F12 identity change', () => {
  it('validates the number, the reason and that it actually changes', async () => {
    const { requestCustomerIdentityChange } = await import('@/lib/customer-service/identityChange')
    await expect(requestCustomerIdentityChange({ ...base, newValue: '19900101-1234' })).rejects.toMatchObject({ code: 'personal_number_invalid' })
    await expect(requestCustomerIdentityChange({ ...base, newValue: '811218-9876', reason: 'x' })).rejects.toMatchObject({ code: 'identity_change_reason_required' })
    await expect(requestCustomerIdentityChange({ ...base, newValue: '121212-1212' })).rejects.toMatchObject({ code: 'identity_change_unchanged' })
    await expect(requestCustomerIdentityChange({ ...base, field: 'org_number', newValue: '556016-0680' })).rejects.toMatchObject({ code: 'identity_field_mismatch' })
    expect(db.customer_identity_change_requests).toHaveLength(0)
  })

  it('without contracts: applied at once by staff, with history and no e-mail', async () => {
    const { requestCustomerIdentityChange } = await import('@/lib/customer-service/identityChange')
    const result = await requestCustomerIdentityChange({ ...base, newValue: '811218-9876' })
    expect(result.status).toBe('applied')
    expect(db.customers[0].personal_number).toBe('19811218-9876')
    expect(sent).toHaveLength(0)
    expect(db.customer_identity_change_events.map((e) => e.event_type)).toEqual(['requested', 'applied'])
    const requested = db.customer_identity_change_events[0]
    expect(requested).toMatchObject({ actor_kind: 'staff', actor_user_id: STAFF, previous_value_masked: '••••1212', new_value_masked: '••••9876' })
    expect(JSON.stringify(db.customer_identity_change_events)).not.toContain('19811218')
  })

  it('retains durable staff API origin and client attribution without exposing identity values in events', async () => {
    const { requestCustomerIdentityChange } = await import('@/lib/customer-service/identityChange')
    await requestCustomerIdentityChange({ ...base, newValue: '811218-9876', channel: 'staff_api', apiClientId: 'client-1' })
    expect(db.customer_identity_change_requests[0]).toMatchObject({ source_channel: 'staff_api', api_client_id: 'client-1', requested_by: STAFF })
    expect(db.customer_identity_change_events[0]).toMatchObject({ actor_user_id: STAFF, detail: expect.objectContaining({ channel: 'staff_api', api_client_id: 'client-1' }) })
    expect(JSON.stringify(db.customer_identity_change_events)).not.toContain('19811218')
  })

  it('with contracts: nothing changes until the customer approves via the e-mailed single-use link', async () => {
    db.customer_contracts = [{ id: 'k1', company_id: A, customer_id: CUSTOMER, status: 'active' }]
    const mod = await import('@/lib/customer-service/identityChange')
    const result = await mod.requestCustomerIdentityChange({ ...base, newValue: '811218-9876' })
    expect(result).toMatchObject({ status: 'pending_customer_approval', contractCount: 1, recipientMasked: 'k•••@example.test' })
    expect(db.customers[0].personal_number).toBe('19121212-1212')

    // E-mail goes to the customer's own address and carries the token; only its hash is stored.
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ companyId: A, customerId: CUSTOMER, toEmail: 'kund@example.test', emailType: 'customer_identity_change_approval' })
    const token = /\/confirm\/identity\/([0-9a-f]{64})/.exec(String(sent[0].htmlBody))?.[1] as string
    expect(token).toBeTruthy()
    const request = db.customer_identity_change_requests[0]
    expect(request.token_hash).toBe(createHash('sha256').update(token).digest('hex'))
    expect(JSON.stringify(request)).not.toContain(token)
    expect(String(sent[0].htmlBody)).not.toContain('19811218')
    expect(String(sent[0].htmlBody)).toContain('bifogad PDF')

    // Staff cannot apply it on the customer's behalf.
    await expect(mod.cancelCustomerIdentityChange).toBeDefined()
    expect(decideRpc({ p_company_id: A, p_request_id: request.id, p_outcome: 'applied', p_decided_by: 'staff' }).error).toBeTruthy()

    const view = await mod.loadIdentityChangeForApproval(token)
    expect(view).toMatchObject({ status: 'pending', previousMasked: '••••1212', newValue: '19811218-9876', contractCount: 1, companyName: 'Elbolaget' })

    expect(await mod.decideIdentityChangeByToken(token, 'approve', confirmed)).toBe('applied')
    expect(db.customers[0].personal_number).toBe('19811218-9876')
    await expect(mod.decideIdentityChangeByToken(token, 'approve', confirmed)).rejects.toMatchObject({ code: 'identity_change_not_pending' })
  })

  it('the customer can decline; the number stays unchanged', async () => {
    db.customer_contracts = [{ id: 'k1', company_id: A, customer_id: CUSTOMER, status: 'signed' }]
    const mod = await import('@/lib/customer-service/identityChange')
    await mod.requestCustomerIdentityChange({ ...base, newValue: '811218-9876' })
    const token = /\/confirm\/identity\/([0-9a-f]{64})/.exec(String(sent[0].htmlBody))?.[1] as string
    expect(await mod.decideIdentityChangeByToken(token, 'reject')).toBe('rejected')
    expect(db.customers[0].personal_number).toBe('19121212-1212')
  })

  it('refuses without a customer e-mail, a second open request, and cancels when the e-mail cannot be sent', async () => {
    db.customer_contracts = [{ id: 'k1', company_id: A, customer_id: CUSTOMER, status: 'active' }]
    const mod = await import('@/lib/customer-service/identityChange')
    db.customers[0].email = null
    await expect(mod.requestCustomerIdentityChange({ ...base, newValue: '811218-9876' })).rejects.toMatchObject({ code: 'identity_change_email_missing' })
    db.customers[0].email = 'kund@example.test'

    emailFails = true
    await expect(mod.requestCustomerIdentityChange({ ...base, newValue: '811218-9876' })).rejects.toMatchObject({ code: 'identity_change_email_failed' })
    expect(db.customer_identity_change_requests[0].status).toBe('cancelled')
    emailFails = false

    await mod.requestCustomerIdentityChange({ ...base, newValue: '811218-9876' })
    await expect(mod.requestCustomerIdentityChange({ ...base, newValue: '811218-9876' })).rejects.toMatchObject({ code: 'identity_change_already_pending' })
  })

  it('a draft or cancelled contract does not require approval; another tenant sees nothing', async () => {
    db.customer_contracts = [{ id: 'k1', company_id: A, customer_id: CUSTOMER, status: 'draft' }, { id: 'k2', company_id: A, customer_id: CUSTOMER, status: 'cancelled' }]
    const mod = await import('@/lib/customer-service/identityChange')
    expect((await mod.requestCustomerIdentityChange({ ...base, newValue: '811218-9876' })).status).toBe('applied')
    await expect(mod.requestCustomerIdentityChange({ ...base, companyId: B, newValue: '121212-1212' })).rejects.toMatchObject({ code: 'customer_not_found' })
  })

  it('rejects malformed approval tokens', async () => {
    const mod = await import('@/lib/customer-service/identityChange')
    await expect(mod.loadIdentityChangeForApproval('../../etc')).rejects.toMatchObject({ code: 'identity_change_link_invalid' })
    await expect(mod.decideIdentityChangeByToken('a'.repeat(64), 'approve')).rejects.toMatchObject({ code: 'identity_change_link_invalid' })
  })
})

describe('N17: only a correction for the same party, never a takeover', () => {
  const binding = { id: 'k1', company_id: A, customer_id: CUSTOMER, status: 'active', contract_type: 'fixed', contract_number: 'AV-1', binding_months: 24, notice_months: 1, actual_start_at: '2026-09-01', legal_bundle_version_id: 'lb1' }
  const approve = async (newValue = '811218-9876', reason = base.reason) => {
    const mod = await import('@/lib/customer-service/identityChange')
    const result = await mod.requestCustomerIdentityChange({ ...base, newValue, reason })
    const token = /\/confirm\/identity\/([0-9a-f]{64})/.exec(String(sent[0].htmlBody))?.[1] as string
    const pdf = Buffer.from((sent[0].attachments as Array<{ content: string }>)[0].content, 'base64')
    return { mod, result, token, pdf, text: pdf.toString('latin1') }
  }
  const renderPage = async (token: string) => {
    const { default: Page } = await import('@/app/confirm/identity/[token]/page')
    const { renderToStaticMarkup } = await import('react-dom/server')
    return renderToStaticMarkup(await Page({ params: Promise.resolve({ token }), searchParams: Promise.resolve({}) }))
  }

  it('refuses when staff do not confirm that it is the same party, and points to a new customer and contract', async () => {
    const mod = await import('@/lib/customer-service/identityChange')
    const refused = mod.requestCustomerIdentityChange({ ...base, samePartyConfirmed: undefined, newValue: '811218-9876' })
    await expect(refused).rejects.toMatchObject({ code: 'identity_change_same_party_required' })
    await expect(refused).rejects.toThrow(/registrera en ny kund och teckna ett nytt avtal/)
    expect(db.customer_identity_change_requests).toHaveLength(0)
    expect(db.customers[0].personal_number).toBe('19121212-1212')
  })

  it('masks both personal numbers in the PDF and the e-mail, also when the reason repeats them', async () => {
    db.customer_contracts = [binding]
    const { pdf, text, result } = await approve('811218-9876', 'Skrev 19121212-1212, ska vara 811218 9876')
    expect(result).toMatchObject({ status: 'pending_customer_approval', takeoverRequired: false })
    expect(sent[0].toEmail).toBe('kund@example.test')
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    for (const mail of [text, String(sent[0].htmlBody), String(sent[0].textBody), String(sent[0].subject)]) {
      expect(mail).not.toMatch(/121212[- ]?1212|811218[- ]?9876/)
    }
    expect(text).toContain('9876')
    expect(text).toContain('K-1001')
    expect(text).toContain('Test Kund')
    expect(db.customer_identity_change_requests[0].document_sha256).toBe(createHash('sha256').update(pdf).digest('hex'))
  })

  it('a binding contract stays with the same customer: no takeover is recorded, offered or described', async () => {
    db.customer_contracts = [binding]
    const { mod, token, text } = await approve()
    expect(db.customer_identity_change_requests[0]).toMatchObject({ takeover_required: false, affected_contract_count: 1 })
    expect(db.customer_identity_change_requests[0].takeover_snapshot ?? null).toBeNull()
    expect(text).not.toMatch(/vertagande/)
    expect(String(sent[0].htmlBody)).not.toMatch(/nya avtalsparten/)
    const html = await renderPage(token)
    expect(html).toContain('Jag är samma person som tecknade avtalen')
    expect(html).toContain('ett nytt avtal')
    expect(html).not.toMatch(/ta över avtalen|nya avtalsparten|Övertagande/)

    await expect(mod.decideIdentityChangeByToken(token, 'approve')).rejects.toMatchObject({ code: 'identity_change_same_party_confirmation_required' })
    expect(db.customers[0].personal_number).toBe('19121212-1212')
    expect(await mod.decideIdentityChangeByToken(token, 'approve', { ...confirmed, ipHash: 'h', userAgent: 'UA' })).toBe('applied')
    expect(db.customers[0].personal_number).toBe('19811218-9876')
    expect(db.customer_identity_change_requests[0].acceptance_evidence).toEqual({ confirmations: { same_party: true }, ip_hash: 'h', user_agent: 'UA' })
  })

  it('an older open takeover request can no longer be approved, only declined', async () => {
    db.customer_contracts = [binding]
    const { mod, token } = await approve()
    Object.assign(db.customer_identity_change_requests[0], { takeover_required: true, takeover_snapshot: { contracts: [], terms: [] }, takeover_snapshot_sha256: 'b'.repeat(64) })
    expect((await mod.loadIdentityChangeForApproval(token)).status).toBe('new_party')
    expect(await renderPage(token)).toContain('En ny avtalspart behöver ett eget avtal')
    await expect(mod.decideIdentityChangeByToken(token, 'approve', confirmed)).rejects.toMatchObject({ code: 'identity_change_takeover_not_allowed' })
    expect(db.customers[0].personal_number).toBe('19121212-1212')
    expect(await mod.decideIdentityChangeByToken(token, 'reject')).toBe('rejected')
  })

  it('staff API without the attestation: never applied at once, the customer approves also without contracts', async () => {
    const mod = await import('@/lib/customer-service/identityChange')
    const input = { ...base, samePartyConfirmed: undefined, channel: 'staff_api' as const, apiClientId: 'client-1', newValue: '811218-9876' }
    db.customers[0].email = null
    await expect(mod.requestCustomerIdentityChange(input)).rejects.toThrow(/intyga att numret tillhör samma person/)
    db.customers[0].email = 'kund@example.test'
    expect(await mod.requestCustomerIdentityChange(input)).toMatchObject({ status: 'pending_customer_approval', contractCount: 0 })
    expect(db.customers[0].personal_number).toBe('19121212-1212')
    expect(db.customer_identity_change_requests[0]).toMatchObject({ approval_required: true, affected_contract_count: 0 })
    expect(String(sent[0].htmlBody) + String(sent[0].textBody)).not.toContain('dina avtal')
    const token = /\/confirm\/identity\/([0-9a-f]{64})/.exec(String(sent[0].htmlBody))?.[1] as string
    expect(await renderPage(token)).toContain('samma person som kundkontot gäller')
    expect(await mod.decideIdentityChangeByToken(token, 'approve', confirmed)).toBe('applied')
    expect(db.customers[0].personal_number).toBe('19811218-9876')
  })

  it('staff API with the attestation: applied at once without contracts; an explicit no is refused', async () => {
    const mod = await import('@/lib/customer-service/identityChange')
    const input = { ...base, channel: 'staff_api' as const, apiClientId: 'client-1', newValue: '811218-9876' }
    await expect(mod.requestCustomerIdentityChange({ ...input, samePartyConfirmed: false })).rejects.toMatchObject({ code: 'identity_change_same_party_required' })
    expect(db.customer_identity_change_requests).toHaveLength(0)
    expect((await mod.requestCustomerIdentityChange(input)).status).toBe('applied')
    expect(db.customer_identity_change_events[0]).toMatchObject({ detail: expect.objectContaining({ same_party_confirmed: true }) })
  })

  it('staff API: with contracts the customer must confirm the same party', async () => {
    db.customer_contracts = [binding]
    const mod = await import('@/lib/customer-service/identityChange')
    const result = await mod.requestCustomerIdentityChange({ ...base, samePartyConfirmed: undefined, channel: 'staff_api', apiClientId: 'client-1', newValue: '811218-9876' })
    expect(result.status).toBe('pending_customer_approval')
    const token = /\/confirm\/identity\/([0-9a-f]{64})/.exec(String(sent[0].htmlBody))?.[1] as string
    await expect(mod.decideIdentityChangeByToken(token, 'approve')).rejects.toMatchObject({ code: 'identity_change_same_party_confirmation_required' })
  })
})

describe('F12 wiring', () => {
  it('the ordinary OPS profile save can no longer change personal or organization numbers', () => {
    const source = readFileSync('app/admin/customers/[id]/profile-actions.part-1.ts', 'utf8')
    expect(source).toContain('identity_change_requires_flow')
    expect(source).toContain('personal_number: (stored.personal_number as string | null) ?? null')
    expect(source).toContain('org_number: (stored.org_number as string | null) ?? null')
  })

  it('migration: service-role only, append-only history, atomic decision with audit_logs', () => {
    const sql = readFileSync('supabase/migrations/20261002120000_customer_identity_change_requests.sql', 'utf8')
    expect(sql).toContain('REVOKE ALL ON TABLE public.customer_identity_change_events FROM PUBLIC, anon, authenticated')
    expect(sql).toContain('BEFORE UPDATE OR DELETE ON public.customer_identity_change_events')
    expect(sql).toContain("identity_change_requires_customer_approval")
    expect(sql).toContain('FOR UPDATE')
    expect(sql).toContain('INSERT INTO public.audit_logs')
    expect(sql).not.toMatch(/\bDROP\b/)
  })

  it('the approval page never decides on GET', () => {
    const page = readFileSync('app/confirm/identity/[token]/page.tsx', 'utf8')
    expect(page).not.toContain('decideIdentityChangeByToken')
    expect(page).toContain('decideIdentityChangeAction')
  })
})
