// ediel-defect: G2-D-TENANT-ACK-OMBUD (S1-G)
// The admin action applies one reviewed batch through the signed-in user's
// client. A non-platform admin is refused before any RPC call.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ guard: vi.fn(), rpc: vi.fn(), redirect: vi.fn(), revalidate: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: io.guard }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: io.rpc }) }))
vi.mock('next/cache', () => ({ revalidatePath: io.revalidate }))
vi.mock('next/navigation', () => ({ redirect: io.redirect }))

import { applySmimePayloadReattributionAction } from '@/app/admin/inbound-mail/smimeReattributionActions'
import { parseSmimeReattributionDryRun } from '@/lib/inbound-mail/smimePayloadReattribution'

beforeEach(() => {
  vi.clearAllMocks()
  io.guard.mockResolvedValue({ userId: 'admin', isAdmin: true, isPlatformAdmin: true })
  io.redirect.mockImplementation((url: string) => { throw new Error(`NEXT_REDIRECT:${url}`) })
})

it('refuses a user who is not a platform admin before calling the RPC', async () => {
  io.guard.mockRejectedValue(new Error('Endast platform admin kan utföra den här åtgärden.'))
  await expect(applySmimePayloadReattributionAction()).rejects.toThrow('Endast platform admin')
  expect(io.rpc).not.toHaveBeenCalled()
  expect(io.redirect).not.toHaveBeenCalled()
})

it('applies one batch of at most 500 rows and reports changed and remaining rows', async () => {
  io.rpc.mockResolvedValue({ data: { mode: 'apply', changed: 2, remaining: 7 }, error: null })
  await expect(applySmimePayloadReattributionAction()).rejects.toThrow(
    'NEXT_REDIRECT:/admin/inbound-mail?smime_reattribution=review&smime_changed=2&smime_remaining=7#smime-reattribution')
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_ediel_smime_payload_reattribution_v1', { p_apply: true, p_limit: 500 })
  expect(io.revalidate).toHaveBeenCalledWith('/admin/inbound-mail')
})

it('surfaces the database refusal and an unexpected result instead of reporting success', async () => {
  io.rpc.mockResolvedValue({ data: null, error: { message: 'smime_payload_reattribution_platform_admin_required' } })
  await expect(applySmimePayloadReattributionAction()).rejects.toThrow('smime_payload_reattribution_platform_admin_required')
  io.rpc.mockResolvedValue({ data: { mode: 'dry_run' }, error: null })
  await expect(applySmimePayloadReattributionAction()).rejects.toThrow('smime_payload_reattribution_result_invalid')
  expect(io.redirect).not.toHaveBeenCalled()
})

it('reads a dry run strictly', () => {
  const dryRun = { mode: 'dry_run', totals: { candidates: 1, toChange: 1, toVerifiedCompany: 0, toNull: 1, alreadyCorrect: 0 },
    rows: [{ payloadId: 'p', inboundEmailMessageId: 'm', currentCompanyId: 'c', targetCompanyId: null, reason: 'no_verified_link', change: true }],
    related: { aiBiPayloads: [], dsnObservations: [], aiBiDecisions: [] } }
  expect(parseSmimeReattributionDryRun(dryRun).rows[0]).toMatchObject({ targetCompanyId: null, reason: 'no_verified_link' })
  expect(() => parseSmimeReattributionDryRun({ ...dryRun, rows: [{ ...dryRun.rows[0], reason: 'guess' }] }))
    .toThrow('smime_payload_reattribution_result_invalid')
})

it('renders the reviewed dry run with totals, rows and the batch button', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { default: Section } = await import('@/app/admin/inbound-mail/SmimePayloadReattributionSection')
  const dryRun = parseSmimeReattributionDryRun({ mode: 'dry_run',
    totals: { candidates: 2, toChange: 1, toVerifiedCompany: 1, toNull: 0, alreadyCorrect: 1 },
    rows: [{ payloadId: 'payload-1', inboundEmailMessageId: 'mail-1', currentCompanyId: 'company-c', targetCompanyId: 'company-a', reason: 'verified_link', change: true }],
    related: { aiBiPayloads: [], dsnObservations: [{ observationId: 'dsn-1', inboundEmailMessageId: 'mail-2', companyId: 'company-c' }], aiBiDecisions: [] } })
  const html = renderToStaticMarkup(Section({ outcome: { dryRun }, applied: { changed: 3, remaining: 1 } }))
  expect(html).toContain('Rätta S/MIME-råmeddelanden med fel bolag')
  expect(html).toContain('payload-1')
  expect(html).toContain('company-a')
  expect(html).toContain('DSN-observationer under certifikatets bolag:')
  expect(html).toContain('3 rader ändrades. 1 rader återstår.')
  expect(html).toMatch(/<button type="submit"[^>]*>Verkställ nästa omgång/)
  const done = renderToStaticMarkup(Section({ outcome: { dryRun: { ...dryRun, totals: { ...dryRun.totals, toChange: 0 }, rows: [] } }, applied: null }))
  expect(done).toMatch(/<button type="submit" disabled=""/)
  expect(renderToStaticMarkup(Section({ outcome: null, applied: null }))).toContain('Visa torrkörning')
})
