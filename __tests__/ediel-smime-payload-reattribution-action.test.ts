// ediel-defect: G2-D-TENANT-ACK-OMBUD (S1-G)
// The admin action applies one reviewed batch through the signed-in user's
// client and returns the result to the form. A non-platform admin is refused
// before any RPC call.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ guard: vi.fn(), rpc: vi.fn(), revalidate: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: io.guard }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: io.rpc }) }))
vi.mock('next/cache', () => ({ revalidatePath: io.revalidate }))

import { renderToStaticMarkup } from 'react-dom/server'
import { applySmimePayloadReattributionAction } from '@/app/admin/inbound-mail/smimeReattributionActions'
import Section from '@/app/admin/inbound-mail/SmimePayloadReattributionSection'
import { parseSmimeReattributionDryRun, smimeRowCount } from '@/lib/inbound-mail/smimePayloadReattribution'

const apply = () => applySmimePayloadReattributionAction()

beforeEach(() => {
  vi.clearAllMocks()
  io.guard.mockResolvedValue({ userId: 'admin', isAdmin: true, isPlatformAdmin: true })
})

it('refuses a user who is not a platform admin before calling the RPC', async () => {
  io.guard.mockRejectedValue(new Error('Endast platform admin kan utföra den här åtgärden.'))
  await expect(apply()).rejects.toThrow('Endast platform admin')
  expect(io.rpc).not.toHaveBeenCalled()
})

it('applies one batch of at most 500 rows and returns changed and remaining rows to the form', async () => {
  io.rpc.mockResolvedValue({ data: { mode: 'apply', changed: 2, remaining: 7 }, error: null })
  expect(await apply()).toEqual({ status: 'applied', changed: 2, remaining: 7 })
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_ediel_smime_payload_reattribution_v1', { p_apply: true, p_limit: 500 })
  expect(io.revalidate).toHaveBeenCalledWith('/admin/inbound-mail')
})

it('turns a database refusal and an unexpected result into Swedish text instead of success', async () => {
  io.rpc.mockResolvedValue({ data: null, error: { message: 'smime_payload_reattribution_platform_admin_required' } })
  expect(await apply()).toEqual({ status: 'error', message: 'Endast plattformsadmin får rätta S/MIME-råmeddelanden.' })
  io.rpc.mockResolvedValue({ data: { mode: 'dry_run' }, error: null })
  expect(await apply()).toEqual({ status: 'error', message: expect.stringContaining('oväntat resultat') })
  io.rpc.mockResolvedValue({ data: null, error: { message: 'connection reset' } })
  expect(await apply()).toEqual({ status: 'error', message: 'Åtgärden misslyckades (connection reset).' })
  expect(io.revalidate).not.toHaveBeenCalled()
})

const dryRunData = {
  mode: 'dry_run',
  totals: { candidates: 3, toChange: 2, toVerifiedCompany: 1, toNull: 1, alreadyCorrect: 1, inboundSmimeWithCompany: 5, notCandidates: 2 },
  rows: [
    { payloadId: 'payload-1', inboundEmailMessageId: 'mail-1', currentCompanyId: 'company-c', targetCompanyId: 'company-a', reason: 'verified_link', change: true },
    { payloadId: 'payload-2', inboundEmailMessageId: 'mail-2', currentCompanyId: 'company-c', targetCompanyId: null, reason: 'ack_unb_attributed', change: true },
  ],
  related: {
    aiBiPayloadsTotal: 1, aiBiPayloads: [{ payloadId: 'payload-ai', inboundEmailMessageId: 'mail-3', companyId: 'company-c' }],
    dsnObservationsTotal: 3, dsnObservations: [{ observationId: 'dsn-1', inboundEmailMessageId: 'mail-2', companyId: 'company-c' }],
    aiBiDecisionsTotal: 0, aiBiDecisions: [],
  },
}

it('reads a dry run strictly', () => {
  expect(parseSmimeReattributionDryRun(dryRunData).rows[1]).toMatchObject({ targetCompanyId: null, reason: 'ack_unb_attributed' })
  expect(() => parseSmimeReattributionDryRun({ ...dryRunData, rows: [{ ...dryRunData.rows[0], reason: 'guess' }] }))
    .toThrow('smime_payload_reattribution_result_invalid')
  expect(() => parseSmimeReattributionDryRun({ ...dryRunData, totals: { ...dryRunData.totals, notCandidates: undefined } }))
    .toThrow('smime_payload_reattribution_result_invalid')
  expect([smimeRowCount(1), smimeRowCount(0), smimeRowCount(2)]).toEqual(['1 rad', '0 rader', '2 rader'])
})

it('renders the dry run with company names, every related list, partial counts and empty states', () => {
  const html = renderToStaticMarkup(Section({ outcome: { dryRun: parseSmimeReattributionDryRun(dryRunData) },
    companyNames: new Map([['company-a', 'Elhandlare A AB'], ['company-c', 'Certifikatbolaget AB']]) }))
  expect(html).toContain('Rätta S/MIME-råmeddelanden med fel bolag')
  expect(html).toContain('Elhandlare A AB')
  expect(html).toContain('Certifikatbolaget AB')
  expect(html).toContain('Kvittens attribuerad via UNB-mottagaren, inte bunden till originalet')
  expect(html).toContain('Inget bolag (teknisk förvaring)')
  expect(html).toContain('Visar 2 av 3.')
  expect(html).toContain('payload-ai')
  expect(html).toContain('dsn-1')
  expect(html).toContain('Visar 1 av 3.')
  expect(html).toContain('Inga AI/BI-beslut.')
  expect(html).toContain('S/MIME-råmeddelanden med bolag: 5. Inte kandidater: 2 rader')
  expect(html).toMatch(/<button type="submit"[^>]*>Verkställ nästa omgång \(högst 500 rader\)/)

  const empty = renderToStaticMarkup(Section({ outcome: { dryRun: parseSmimeReattributionDryRun({ ...dryRunData,
    totals: { ...dryRunData.totals, candidates: 0, toChange: 0 }, rows: [] }) }, companyNames: new Map() }))
  expect(empty).toContain('Inga kandidater.')
  expect(empty).toMatch(/<button type="submit" disabled=""/)
  expect(renderToStaticMarkup(Section({ outcome: { error: 'Endast plattformsadmin får rätta S/MIME-råmeddelanden.' }, companyNames: new Map() })))
    .toContain('Endast plattformsadmin')
  expect(renderToStaticMarkup(Section({ outcome: null, companyNames: new Map() }))).toContain('Visa torrkörning')
})
