// The hourly fullmakt follow-up route runs three steps per company (signing links, uploaded
// fullmakter that begin to apply, grid-owner follow-ups). A failing step is reported and never
// stops the other steps or the other company. Synthetic ids.
import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ links: vi.fn(), uploads: vi.fn(), followups: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/automation/scheduledAuth', () => ({ authorizeScheduledRequest: () => true }))
vi.mock('@/lib/automation/locks', () => ({ withAutomationLock: async (input: { run: () => Promise<unknown> }) => input.run() }))
vi.mock('@/lib/gdpr/retentionCronCompanies', () => ({ listRetentionCronCompanyIds: async () => ['company-a', 'company-b'] }))
vi.mock('@/lib/customers/poaSigningLinkFollowUpCron', () => ({ POA_SIGNING_LINK_FOLLOW_UP_DEFAULT_LIMIT: 25, runPoaSigningLinkFollowUpForCompany: io.links }))
vi.mock('@/lib/customers/uploadedPoaUnblock', () => ({ runUploadedPoaStartsForCompany: io.uploads }))
vi.mock('@/lib/customer-contracts/contractFacilityReverification', () => ({ runOutstandingGridOwnerFollowupsForCompany: io.followups }))

import { GET } from '@/app/api/cron/customers/poa-signing-link-follow-up/route'

const run = () => GET(new NextRequest('https://ops.example.test/api/cron/customers/poa-signing-link-follow-up'))
beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  io.links.mockReset().mockImplementation(async ({ companyId }) => ({ companyId, ok: true, checked: 0, links: [] }))
  io.uploads.mockReset().mockImplementation(async ({ companyId }) => ({ companyId, ok: true, checked: 0, outcomes: [] }))
  io.followups.mockReset().mockResolvedValue({ ok: true, checked: 0, requestIds: [] })
})

it('runs every step for every company', async () => {
  const response = await run()
  expect(response.status).toBe(200)
  for (const step of [io.links, io.uploads, io.followups]) {
    expect(step.mock.calls.map(([input]) => input.companyId)).toEqual(['company-a', 'company-b'])
  }
})

it.each(['links', 'uploads', 'followups'] as const)('a failing step (%s) is reported and stops nothing else', async (step) => {
  io[step].mockRejectedValueOnce(new Error('synthetic'))
  const response = await run()
  expect(response.status).toBe(207)
  const body = await response.json()
  expect(body.companies.map((company: { ok: boolean }) => company.ok)).toEqual([false, true])
  for (const other of [io.links, io.uploads, io.followups]) expect(other).toHaveBeenCalledTimes(2)
})
