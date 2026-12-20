// Owner decision 2026-12-20 ("Alla kundmejl"): staff see that customer mail goes only from the
// company's verified domain, how many mails wait, which are past the release cut-off and where
// to verify the domain. The server component reads only the given company.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { VerifiedSenderHoldSummary } from '@/lib/email/verifiedSenderHold'

const io = vi.hoisted(() => ({ summaries: {} as Record<string, VerifiedSenderHoldSummary | Error>, reads: [] as string[] }))

vi.mock('@/lib/email/verifiedSenderHold', () => ({
  HELD_CUSTOMER_EMAIL_RELEASE_MAX_AGE_DAYS: 14,
  VERIFIED_SENDER_SETTINGS_PATH: '/admin/company-settings/avsandare-och-f-skatt',
  readVerifiedSenderHoldSummary: async (companyId: string) => {
    io.reads.push(companyId)
    const summary = io.summaries[companyId]
    if (summary instanceof Error) throw summary
    return summary
  },
}))

import VerifiedSenderRequiredBanner from '@/components/admin/email/VerifiedSenderRequiredBanner'

const A = 'company-gridex-el-ab'
const B = 'company-gridex-el-2'

async function render(companyId: string, verificationHref?: string) {
  const node = await VerifiedSenderRequiredBanner({ companyId, verificationHref })
  return node ? renderToStaticMarkup(node) : ''
}

beforeEach(() => {
  io.reads = []
  io.summaries = {
    [A]: { verified: true, waiting: 0, notAutoSent: [], notAutoSentCount: 0 },
    [B]: { verified: false, waiting: 3, notAutoSentCount: 1,
      notAutoSent: [{ id: 'held-1', emailType: 'contract.confirmation_sent', recipient: 'k•••@example.test', customerId: 'customer-b', createdAt: '2026-11-20T10:00:00.000Z', communicationLogId: 'log-1' }] },
  }
})

describe('bannern för verifierad avsändare', () => {
  it('visar regeln, antalet väntande mejl och länken till domänverifieringen för ett overifierat bolag', async () => {
    const html = await render(B)
    expect(html).toContain('Kundmejl skickas bara från er verifierade domän. 3 mejl väntar.')
    expect(html).toContain('href="/admin/company-settings/avsandare-och-f-skatt"')
    expect(html).toContain('Verifiera avsändardomänen')
    expect(html).toContain('role="alert"')
    expect(html).toContain('1 mejl är äldre än 14 dagar och skickas inte automatiskt')
    expect(html).toContain('contract.confirmation_sent till k•••@example.test, väntar sedan 2026-11-20')
    expect(io.reads).toEqual([B])
  })

  it('använder den angivna länken till domänverifieringen', async () => {
    expect(await render(B, '#email-domänverifiering')).toContain('href="#email-domänverifiering"')
  })

  it('visar ingenting för ett verifierat bolag utan väntande mejl', async () => {
    expect(await render(A)).toBe('')
    expect(io.reads).toEqual([A])
  })

  it('ett verifierat bolag med mejl kvar ser att de skickas nu, utan uppmaning att verifiera', async () => {
    io.summaries[A] = { verified: true, waiting: 2, notAutoSent: [], notAutoSentCount: 0 }
    const html = await render(A)
    expect(html).toContain('2 mejl väntar.')
    expect(html).toContain('Väntande mejl skickas automatiskt')
    expect(html).not.toContain('Verifiera avsändardomänen')
  })

  it('bryter aldrig sidan när sammanställningen inte kan läsas', async () => {
    io.summaries[B] = new Error('db down')
    expect(await render(B)).toBe('')
  })
})
