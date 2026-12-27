import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const answer = vi.hoisted(() => ({ records: [] as unknown[] }))
vi.mock('resend', () => ({
  Resend: class {
    domains = {
      get: async () => ({ data: { id: 'd1', name: 'bolag.se', status: 'pending', records: answer.records }, error: null }),
      verify: async () => ({ data: { id: 'd1' }, error: null }),
    }
  },
}))
import { ResendEmailProvider } from '@/lib/email/providers/resendProvider'

beforeEach(() => vi.stubEnv('RESEND_API_KEY', 'test'))
afterEach(() => vi.unstubAllEnvs())

const read = async (record: Record<string, unknown>) => {
  answer.records = [{ name: 'send', status: 'verified', ...record }]
  const result = await new ResendEmailProvider().verifyDomain('d1')
  return [result.dkimStatus, result.spfStatus, result.mxStatus]
}

describe('mejldomänens poster hos Resend', () => {
  it('känner igen de riktiga posterna, även med citattecken, prioritet och sista punkt', async () => {
    expect(await read({ type: 'CNAME', value: 'abc.dkim.amazonses.com.' })).toEqual(['verified', null, null])
    expect(await read({ type: 'TXT', value: '"v=spf1 include:amazonses.com ~all"' })).toEqual([null, 'verified', null])
    expect(await read({ type: 'MX', value: '10 feedback-smtp.eu-west-1.amazonses.com.' })).toEqual([null, null, 'verified'])
  })
  it('godtar inte en annan domän som bara innehåller samma text', async () => {
    expect(await read({ type: 'CNAME', value: 'x.dkim.amazonses.com.annan.se' })).toEqual([null, null, null])
    expect(await read({ type: 'TXT', value: 'v=spf1 include:amazonses.com.annan.se ~all' })).toEqual([null, null, null])
    expect(await read({ type: 'MX', value: 'falskamazonses.com' })).toEqual([null, null, null])
  })
})
