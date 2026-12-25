import { expect, it, vi } from 'vitest'
import { mailChecksSummary } from '@/lib/ediel/utilts/mailChecks'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))

it('visar okänd vid saknat besked och blandar inte ihop signatur och mejlserver', async () => {
  rpc.mockResolvedValueOnce({ data: {} })
  expect(await mailChecksSummary('company', 'message')).toBe('SPF okänd · DKIM okänd · DMARC okänd · S/MIME okänd')
  expect(rpc).toHaveBeenCalledWith('gridex_read_utilts_issuer_identity_authority_v1', {
    p_company_id: 'company', p_message_id: 'message',
  })
  rpc.mockResolvedValueOnce({ data: { mailChecks: { spf: 'pass', dkim: 'unknown', dmarc: 'fail', smime: 'verified' } } })
  expect(await mailChecksSummary('company', 'message')).toBe('SPF godkänd · DKIM okänd · DMARC underkänd · S/MIME verifierad')
  rpc.mockRejectedValueOnce(Error('read'))
  expect(await mailChecksSummary('company', 'message')).toBe('Mejlkontrollerna kunde inte läsas.')
})
