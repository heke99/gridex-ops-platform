import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { processEvent } = vi.hoisted(() => ({ processEvent: vi.fn() }))
vi.mock('@/lib/email/resendWebhookEvents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/email/resendWebhookEvents')>()
  return { ...actual, processResendWebhookEvent: processEvent }
})

import { POST } from '@/app/api/webhooks/resend/route'

// API-40: the runbook distinguishes missing signature headers (400) from a
// present-but-rejected signature (401). Both cases are asserted here.
function request(headers: Record<string, string>) {
  return new NextRequest('https://gridex.test/api/webhooks/resend', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ type: 'email.delivered', data: { email_id: 'synthetic' } }),
  })
}

beforeEach(() => {
  vi.stubEnv('RESEND_WEBHOOK_SECRET', 'whsec_c3ludGhldGljLXNpZ25pbmctc2VjcmV0LTMy')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('resend webhook header diagnostics', () => {
  it('returns 400 missing_headers when any signature header is absent', async () => {
    for (const headers of [
      {} as Record<string, string>,
      { 'webhook-id': 'msg_1', 'webhook-timestamp': '1700000000' },
      { 'svix-id': 'msg_1', 'svix-signature': 'v1,abc' },
    ]) {
      const response = await POST(request(headers))
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ ok: false, code: 'missing_headers' })
    }
    expect(processEvent).not.toHaveBeenCalled()
  })

  it('returns 401 resend_webhook_invalid_signature when all headers are present but the signature is rejected', async () => {
    const response = await POST(request({
      'webhook-id': 'msg_1',
      'webhook-timestamp': String(Math.floor(Date.now() / 1000)),
      'webhook-signature': 'v1,aW52YWxpZC1zaWduYXR1cmU=',
    }))
    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ ok: false, code: 'resend_webhook_invalid_signature' })
    expect(processEvent).not.toHaveBeenCalled()
  })
})
