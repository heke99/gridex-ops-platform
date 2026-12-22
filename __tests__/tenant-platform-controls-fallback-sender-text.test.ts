// Plan 20261219 row 10v: the mail readiness issue for a missing platform fallback
// sender is spelled "Plattformens". Renders the real server component with IO mocked;
// two companies prove the readiness read is bound to the rendered company.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => React.createElement('a', null, children) }))

const io = vi.hoisted(() => ({
  readinessByCompany: {} as Record<string, Array<Record<string, unknown>>>,
  apiClients: [] as Array<Record<string, unknown>>,
  reads: [] as Array<{ table: string; companyId: unknown }>,
}))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      let companyId: unknown = null
      const q: Record<string, unknown> = {}
      Object.assign(q, {
        select: () => q,
        eq: (column: string, value: unknown) => { if (column === 'company_id') companyId = value; return q },
        neq: () => q,
        in: () => q,
        order: () => q,
        maybeSingle: async () => ({ data: null, error: null }),
        range: async () => {
          io.reads.push({ table, companyId })
          const rows = table === 'gridex_tenant_email_dispatch_readiness_v'
            ? io.readinessByCompany[String(companyId)] ?? []
            : table === 'integration_api_clients' ? io.apiClients : []
          return { data: rows, error: null, count: rows.length }
        },
      })
      return q
    },
  },
}))
vi.mock('@/lib/contracts/adminRepository', () => ({
  listTenantContractProducts: async () => ({ rows: [], page: 1, pageSize: 50, totalCount: 0, hasPrevious: false, hasNext: false }),
  previewContractDelete: async () => null,
}))
vi.mock('@/components/admin/contracts/ContractDeleteControl', () => ({ default: () => null }))
vi.mock('@/app/admin/contracts/actions', () => ({ publishContractChannelAction: vi.fn(), unpublishContractChannelAction: vi.fn() }))
vi.mock('@/app/admin/companies/[id]/email-automation-actions', () => ({ repairCompanyEmailAutomationAction: vi.fn(), toggleCompanyEmailEventRuleAction: vi.fn() }))
vi.mock('@/app/admin/platform/api-clients/actions', () => ({ updateIntegrationApiClientPermissionsAction: vi.fn(), setIntegrationApiClientStatusAction: vi.fn() }))

import TenantPlatformControls from '@/app/admin/companies/[id]/TenantPlatformControls'

const ENV_KEYS = ['RESEND_API_KEY', 'PLATFORM_FALLBACK_FROM_EMAIL', 'DEFAULT_FROM_EMAIL', 'RESEND_FROM_EMAIL'] as const
const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {}

beforeEach(() => {
  vi.stubGlobal('React', React)
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key]
  process.env.RESEND_API_KEY = 'synthetic-presence-only'
  delete process.env.PLATFORM_FALLBACK_FROM_EMAIL
  delete process.env.DEFAULT_FROM_EMAIL
  delete process.env.RESEND_FROM_EMAIL
  io.reads.length = 0
  io.apiClients = []
  io.readinessByCompany = {
    'company-A': [{ event_key: 'contract.confirmation_sent', template_key: 'contract.confirmation_sent', enabled: true, template_name: 'Avtal A', template_active: true, can_send: true, requires_platform_fallback: true, issues: [] }],
    'company-B': [{ event_key: 'contract.confirmation_sent', template_key: 'contract.confirmation_sent', enabled: true, template_name: 'Avtal B', template_active: true, can_send: true, requires_platform_fallback: false, issues: [] }],
  }
})

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[key]
  }
})

async function render(companyId: string) {
  return renderToStaticMarkup(await TenantPlatformControls({ companyId, companyName: companyId, actorUserId: 'actor' }))
}

describe('tenant platform controls: missing platform fallback sender', () => {
  it('names the platform as "Plattformens" for the company whose template needs the fallback', async () => {
    const html = await render('company-A')
    expect(html.includes('Plattformens fallback-avsändare saknas i miljövariabler')).toBe(true)
    expect(html.includes('Platformens')).toBe(false)
    expect(io.reads.filter(read => read.table === 'gridex_tenant_email_dispatch_readiness_v')).toEqual([
      { table: 'gridex_tenant_email_dispatch_readiness_v', companyId: 'company-A' },
    ])
  })

  it('does not show the issue for another company whose template does not need the fallback', async () => {
    const html = await render('company-B')
    expect(html.includes('fallback-avsändare saknas')).toBe(false)
    expect(io.reads.every(read => read.companyId === 'company-B')).toBe(true)
  })
})

it('H08: every visible form control for an API client has an accessible name', async () => {
  io.apiClients = [{ id: 'client-1', name: 'Hemsidan', status: 'active', key_prefix: 'gx', scopes: [], permission_groups: [], allowed_origins: ['https://example.test'], last_used_at: null, created_at: '2026-12-01T00:00:00Z' }]
  const html = await render('company-B')
  expect(html).toContain('<textarea aria-label="Tillåtna webbadresser (en per rad)" name="allowedOrigins"')
})
