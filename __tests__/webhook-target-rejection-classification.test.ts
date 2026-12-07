// Permanent public-target rejections are classified apart from DNS lookup failures.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const dns = vi.hoisted(() => ({ lookup: vi.fn() }))
vi.mock('node:dns/promises', () => ({ lookup: dns.lookup, default: { lookup: dns.lookup } }))
import {
  assertPublicWebhookTarget,
  isPermanentWebhookTargetRejection,
  PublicWebhookTargetError,
} from '@/lib/integrations/publicWebhookTransport'

async function rejection(url: string) {
  try {
    await assertPublicWebhookTarget(url)
  } catch (error) {
    return error
  }
  throw new Error('expected rejection')
}

beforeEach(() => { dns.lookup.mockReset() })

describe('public webhook target rejection classification', () => {
  it.each([
    'http://partner.example.com/hook',
    'https://localhost/hook',
    'https://svc.local/hook',
    'https://svc.internal/hook',
    'https://127.0.0.1/hook',
    'https://10.0.0.1/hook',
    'not a url',
  ])('%s is a permanent target_not_public rejection', async (url) => {
    const error = await rejection(url)
    expect(error).toBeInstanceOf(PublicWebhookTargetError)
    expect(error).toMatchObject({ code: 'target_not_public', permanent: true })
    expect(isPermanentWebhookTargetRejection(error)).toBe(true)
    expect(dns.lookup).not.toHaveBeenCalled()
  })

  it('a host name resolving to a private address is permanent', async () => {
    dns.lookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }, { address: '192.168.1.5', family: 4 }])
    const error = await rejection('https://partner.example.com/hook')
    expect(error).toMatchObject({ code: 'target_not_public', permanent: true })
  })

  it('a failed DNS lookup stays retryable', async () => {
    dns.lookup.mockImplementation(() => Promise.reject(new Error('synthetic temporary resolver failure')))
    const error = await rejection('https://partner.example.com/hook')
    expect(error).toBeInstanceOf(PublicWebhookTargetError)
    expect((error as PublicWebhookTargetError).code).toBe('target_dns_unresolved')
    expect((error as PublicWebhookTargetError).permanent).toBe(false)
    expect(isPermanentWebhookTargetRejection(error)).toBe(false)
  })

  it('an empty DNS answer stays retryable', async () => {
    dns.lookup.mockResolvedValue([])
    const error = await rejection('https://partner.example.com/hook')
    expect(error).toMatchObject({ code: 'target_dns_unresolved', permanent: false })
  })

  it('a public resolution passes the guard', async () => {
    dns.lookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }])
    await expect(assertPublicWebhookTarget('https://partner.example.com/hook')).resolves.toBeInstanceOf(URL)
  })

  it('unrelated errors are not permanent target rejections', () => {
    expect(isPermanentWebhookTargetRejection(new Error('target_not_public'))).toBe(false)
    expect(isPermanentWebhookTargetRejection('x')).toBe(false)
  })
})
