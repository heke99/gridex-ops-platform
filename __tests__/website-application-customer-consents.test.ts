// H50: personal kan inte lämna eller ta tillbaka kundens godkännanden i webbansökan.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ payload: {} as Record<string, unknown>, assessed: [] as Record<string, unknown>[] }))
class Stop extends Error {}
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', async (original) => ({
  ...(await original<object>()),
  requireAdminAccess: async () => ({ userId: 'u', companyId: 'bolag-a', roles: [], permissions: ['customers.write'], isPlatformAdmin: false }),
  requireAdminActionAccess: async () => ({ userId: 'u', companyId: 'bolag-a', roles: [], permissions: ['customers.write'], isPlatformAdmin: false }),
  requireCompanyOperationalActionAccess: async () => ({ userId: 'u', companyId: 'bolag-a', roles: [], permissions: ['customers.write'], isPlatformAdmin: false }),
}))
vi.mock('@/lib/tenant/governance', async (original) => ({ ...(await original<object>()), requireCompanyOperationalForWrites: async () => ({}) }))
vi.mock('@/lib/website/applicationReview', async (original) => ({
  ...(await original<object>()),
  assessWebsiteApplicationReadiness: (payload: Record<string, unknown>) => { io.assessed.push(payload); throw new Stop('stop') },
}))
vi.mock('@/lib/supabase/service', () => {
  const query: Record<string, unknown> = {}
  for (const key of ['select', 'eq', 'neq', 'in', 'or', 'limit', 'order']) query[key] = () => query
  const row = async () => ({ data: { id: 'app-1', company_id: 'bolag-a', status: 'needs_information', payload: io.payload, timeline: [], audit_log: [] }, error: null })
  query.single = row
  query.maybeSingle = async () => ({ data: null, error: null })
  query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve)
  return { supabaseService: { from: () => query, rpc: async () => ({ data: null, error: null }) } }
})

import { updateWebsiteApplicationReviewAction } from '@/app/admin/website-applications/actions'
import { WebsiteApplicationConsents } from '@/components/admin/website-applications/WebsiteApplicationConsents'

const seen: unknown[] = []
async function save(consents: Record<string, unknown>, fields: Record<string, string>) {
  io.payload = { consents }
  const form = new FormData()
  form.set('application_id', 'app-1')
  for (const [key, value] of Object.entries(fields)) form.set(key, value)
  await updateWebsiteApplicationReviewAction(form).catch((error) => { if (!(error instanceof Stop)) seen.push(error) })
  expect(seen).toEqual([])
  expect(io.assessed).toHaveLength(1)
  return io.assessed[0].consents
}

beforeEach(() => { io.assessed.length = 0; vi.stubGlobal('React', React) })

describe('spara granskningen', () => {
  it('skriver inga godkännanden från personalens formulär', async () => {
    expect(await save({}, { power_of_attorney_accepted: 'on', terms_accepted: 'on' })).toEqual({})
  })
  it('behåller kundens egna godkännanden', async () => {
    expect(await save({ power_of_attorney: true, terms: true }, { power_of_attorney_accepted: 'false', terms_accepted: 'false' }))
      .toEqual({ power_of_attorney: true, terms: true })
  })
})

it('visar kundens godkännanden utan kryssrutor', () => {
  const missing = renderToStaticMarkup(React.createElement(WebsiteApplicationConsents, { payload: {} }))
  expect(missing).not.toContain('<input')
  expect(missing).toContain('Kunden har inte lämnat fullmakt')
  expect(missing).toContain('Kunden har inte godkänt villkoren')
  const given = renderToStaticMarkup(React.createElement(WebsiteApplicationConsents, { payload: { consents: { power_of_attorney: true, terms: true } } }))
  expect(given).toContain('Kunden har lämnat fullmakt')
  expect(given).toContain('Kunden har godkänt villkoren')
})
