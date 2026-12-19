import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTenantContext } from '@/lib/tenant/context'

const state = vi.hoisted(() => ({
  data: null as unknown,
  error: null as { code?: string; message?: string } | null,
  calls: [] as Array<{ name: string; args: Record<string, unknown> }>,
}))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (name: string, args: Record<string, unknown>) => {
      state.calls.push({ name, args })
      return { data: state.data, error: state.error }
    },
  },
}))

import {
  CanonicalOnboardingError,
  canonicalIdempotencyKey,
  onboardCustomerGraph,
} from '@/lib/customers/canonicalOnboarding'
import * as canonicalOnboarding from '@/lib/customers/canonicalOnboarding'

const success = {
  ok: true as const,
  code: 'customer_onboarding_committed' as const,
  operation_id: 'operation-1',
  correlation_id: '11111111-1111-4111-8111-111111111111',
  customer_id: 'customer-1',
  customer_number: 'DX-100001',
  created_new_customer: true,
  contact_id: null,
  address_id: null,
  site_id: null,
  metering_point_id: null,
  contract_id: null,
  contract_number: null,
  price_snapshot_id: null,
  power_of_attorney_id: null,
  authorization_document_id: null,
  authorization_scope_id: null,
  legal_snapshot_id: null,
  application_id: 'application-1',
  task_id: null,
  info_request_id: null,
  outbox_event_id: 'event-1',
}


function tenantContext(companyId = 'company-1') {
  return createTenantContext({
    companyId,
    actorType: 'system',
    actorId: 'canonical-onboarding-test',
    correlationId: success.correlation_id,
    sourceChannel: 'system',
  })
}

beforeEach(() => {
  state.data = success
  state.error = null
  state.calls = []
})

describe('canonical customer onboarding client', () => {
  it('calls the single transactional RPC and accepts a verified permanent number', async () => {
    const result = await onboardCustomerGraph({
      company_id: 'company-1',
      channel: 'website',
      idempotency_key: 'website:application-1',
      correlation_id: success.correlation_id,
      customer: { full_name: 'Anna Andersson' },
    }, tenantContext())
    expect(result).toEqual(success)
    expect(state.calls).toHaveLength(1)
    expect(state.calls[0]).toMatchObject({
      name: 'canonical_onboard_customer_graph',
      args: { p_command: expect.objectContaining({ matching_policy: 'link_unique' }) },
    })
  })

  it('returns ambiguity as a blocking domain result, never as a selected customer', async () => {
    state.data = {
      ok: false,
      code: 'ambiguous_customer_match',
      operation_id: 'operation-2',
      correlation_id: success.correlation_id,
      candidate_customer_ids: ['customer-1', 'customer-2'],
    }
    const result = await onboardCustomerGraph({
      company_id: 'company-1',
      channel: 'external_contract',
      idempotency_key: 'external:1',
      customer: { org_number: '5560000000' },
    }, tenantContext())
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.candidate_customer_ids).toHaveLength(2)
  })

  it('fails closed when the RPC response lacks a persisted customer number', async () => {
    state.data = { ...success, customer_number: '' }
    await expect(onboardCustomerGraph({
      company_id: 'company-1',
      channel: 'admin',
      idempotency_key: 'admin:1',
      customer: { full_name: 'Test' },
    }, tenantContext())).rejects.toMatchObject({ code: 'canonical_onboarding_incomplete_response' })
  })

  it('maps a missing migration to a structured correlated error', async () => {
    state.error = { code: 'PGRST202', message: 'Could not find the function' }
    await expect(onboardCustomerGraph({
      company_id: 'company-1',
      channel: 'api',
      idempotency_key: 'api:1',
      correlation_id: success.correlation_id,
      customer: { full_name: 'Test' },
    }, tenantContext())).rejects.toEqual(expect.objectContaining<Partial<CanonicalOnboardingError>>({
      code: 'canonical_onboarding_rpc_missing',
      correlationId: success.correlation_id,
    }))
  })

  // masterplan: samlad-atgardsplan-20261219 4.2 (begripligt besked vid unikhetskrock)
  it.each([
    'duplicate key value violates unique constraint "customers_company_legal_identity_uidx"',
    'duplicate key value violates unique constraint "ux_customers_company_personal_number"',
    'duplicate key value violates unique constraint "ux_customers_company_org_number"',
    'customer_legal_identity_already_registered',
  ])('turns a legal identity collision into a clear correlated message (%s)', async (message) => {
    state.error = { code: '23505', message }
    const failure = await onboardCustomerGraph({
      company_id: 'company-1',
      channel: 'admin',
      idempotency_key: 'admin:collision',
      correlation_id: success.correlation_id,
      customer: { full_name: 'Test' },
    }, tenantContext()).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(CanonicalOnboardingError)
    expect(failure).toMatchObject({ code: 'customer_legal_identity_already_registered', correlationId: success.correlation_id })
    expect((failure as Error).message).toBe(
      `Det finns redan en kund med samma personnummer eller organisationsnummer i bolaget. Sök fram kunden och koppla ärendet till den. Referens: ${success.correlation_id}.`,
    )
    expect((failure as Error).message).not.toMatch(/duplicate key|uidx|constraint/)
  })

  it('does not mislabel a missing dependency inside an existing RPC', async () => {
    state.error = {
      code: '42883',
      message: 'function digest(bytea, unknown) does not exist',
    }
    await expect(onboardCustomerGraph({
      company_id: 'company-1',
      channel: 'api',
      idempotency_key: 'api:dependency-error',
      correlation_id: success.correlation_id,
      customer: { full_name: 'Test' },
    }, tenantContext())).rejects.toEqual(expect.objectContaining<Partial<CanonicalOnboardingError>>({
      code: 'canonical_onboarding_dependency_missing',
      correlationId: success.correlation_id,
    }))
  })


  it('rejects a command that tries to cross the authenticated tenant boundary', async () => {
    await expect(onboardCustomerGraph({
      company_id: 'company-2',
      channel: 'api',
      idempotency_key: 'api:cross-tenant',
      customer: { full_name: 'Test' },
    }, tenantContext('company-1'))).rejects.toMatchObject({ code: 'TENANT_CONTEXT_MISMATCH' })
    expect(state.calls).toHaveLength(0)
  })


  // Samlad åtgärdsplan 2026-12-19, avsnitt 13 (delspår 4): the old wrapper
  // closed a case without company scope and without re-running onboarding.
  // Decisions go through lib/customers/matchReviewCases.ts only.
  it('offers no company-less resolution that closes a match review case without a rerun', () => {
    expect(Object.keys(canonicalOnboarding)).not.toContain('resolveCustomerMatchReviewCase')
  })

  it('generates stable idempotency keys from the same identity input', () => {
    const input = {
      channel: 'website' as const,
      companyId: 'company-1',
      identityParts: ['anna@example.com', '735999000000000001'],
    }
    expect(canonicalIdempotencyKey(input)).toBe(canonicalIdempotencyKey(input))
  })
})
