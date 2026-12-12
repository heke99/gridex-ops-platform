import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearCapwayTokenCache, getCapwayAccessToken } from '@/lib/integrations/billing/capway/auth'
import { CapwayApticClient } from '@/lib/integrations/billing/capway/client'
import type { CapwayConnectionConfig } from '@/lib/integrations/billing/capway/types'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

const original: CapwayConnectionConfig = {
  companyId: 'synthetic-company',
  environment: 'test',
  provider: 'capway_aptic',
  baseUrl: 'https://synthetic-resources.invalid',
  authMode: 'oauth2',
  tokenUrl: 'https://synthetic-issuer.invalid/token',
  clientId: 'synthetic-client',
  clientSecret: 'synthetic-secret',
  defaultService: 'Invoicing',
  defaultFinancingMode: 'invoice_service',
}

function token(accessToken: string) {
  return Response.json({ access_token: accessToken, expires_in: 3600 })
}

beforeEach(() => clearCapwayTokenCache())
afterEach(() => {
  clearCapwayTokenCache()
  vi.unstubAllGlobals()
})

const changes = [
  ['client ID', { clientId: 'rotated-client' }],
  ['client secret', { clientSecret: 'rotated-secret' }],
  ['token endpoint', { tokenUrl: 'https://synthetic-new-issuer.invalid/token' }],
  ['API endpoint', { baseUrl: 'https://synthetic-new-resources.invalid' }],
  ['scope', { rawSettings: { scope: 'alternate-scope' } }],
  ['audience', { rawSettings: { audience: 'alternate-audience' } }],
  ['grant type', { rawSettings: { grant_type: 'alternate-grant' } }],
] satisfies Array<[string, Partial<CapwayConnectionConfig>]>

it.each(changes)('requests another token when the %s changes in the same company and environment', async (_label, change) => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(token('original-synthetic-token'))
    .mockResolvedValueOnce(token('rotated-synthetic-token'))
  vi.stubGlobal('fetch', fetcher)

  await expect(getCapwayAccessToken(original)).resolves.toBe('original-synthetic-token')
  const rotated = { ...original, ...change }
  await expect(getCapwayAccessToken(rotated)).resolves.toBe('rotated-synthetic-token')
  await expect(getCapwayAccessToken(rotated)).resolves.toBe('rotated-synthetic-token')
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('uses the newly authenticated identity for normal Capway client traffic', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(token('original-synthetic-token'))
    .mockResolvedValueOnce(token('rotated-synthetic-token'))
    .mockResolvedValueOnce(Response.json({ ok: true }))
  vi.stubGlobal('fetch', fetcher)

  await getCapwayAccessToken(original)
  const client = new CapwayApticClient({ ...original, clientId: 'rotated-client' })
  await expect(client.ping()).resolves.toEqual({ ok: true })
  expect(new Headers(fetcher.mock.calls[2]?.[1]?.headers).get('Authorization'))
    .toBe('Bearer rotated-synthetic-token')
})

it('does not fall back to a previously cached token when rotated credentials are refused', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(token('original-synthetic-token'))
    .mockResolvedValueOnce(Response.json({ error: 'invalid_client' }, { status: 401 }))
  vi.stubGlobal('fetch', fetcher)
  await getCapwayAccessToken(original)
  await expect(getCapwayAccessToken({ ...original, clientSecret: 'rotated-secret' })).rejects.toThrow('invalid_client')
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('keeps unchanged authentication warm without sharing a token with another company or environment', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(token('original-synthetic-token'))
    .mockResolvedValueOnce(token('other-company-token'))
    .mockResolvedValueOnce(token('other-environment-token'))
  vi.stubGlobal('fetch', fetcher)

  await expect(getCapwayAccessToken(original)).resolves.toBe('original-synthetic-token')
  await expect(getCapwayAccessToken({ ...original, rawSettings: { scope: '', label: 'changed' } }))
    .resolves.toBe('original-synthetic-token')
  await expect(getCapwayAccessToken({ ...original, companyId: 'other-company' })).resolves.toBe('other-company-token')
  await expect(getCapwayAccessToken({ ...original, environment: 'production' })).resolves.toBe('other-environment-token')
  expect(fetcher).toHaveBeenCalledTimes(3)
})

it('keeps the new cached identity when an old request finishes later', async () => {
  let finishOld!: (response: Response) => void
  const delayed = new Promise<Response>(resolve => { finishOld = resolve })
  const fetcher = vi.fn<typeof fetch>()
    .mockReturnValueOnce(delayed)
    .mockResolvedValueOnce(token('rotated-synthetic-token'))
  vi.stubGlobal('fetch', fetcher)
  const oldCall = getCapwayAccessToken(original)
  const rotated = { ...original, clientId: 'rotated-client' }
  const newToken = await getCapwayAccessToken(rotated)
  finishOld(token('original-synthetic-token'))

  await expect(oldCall).resolves.toBe('original-synthetic-token')
  expect(newToken).toBe('rotated-synthetic-token')
  await expect(getCapwayAccessToken(rotated)).resolves.toBe('rotated-synthetic-token')
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('does not refill an explicitly cleared company cache with a late response', async () => {
  let finishOld!: (response: Response) => void
  const delayed = new Promise<Response>(resolve => { finishOld = resolve })
  const fetcher = vi.fn<typeof fetch>()
    .mockReturnValueOnce(delayed)
    .mockResolvedValueOnce(token('fresh-synthetic-token'))
  vi.stubGlobal('fetch', fetcher)
  const pending = getCapwayAccessToken(original)
  clearCapwayTokenCache(original.companyId)
  finishOld(token('late-synthetic-token'))
  await expect(pending).resolves.toBe('late-synthetic-token')
  await expect(getCapwayAccessToken(original)).resolves.toBe('fresh-synthetic-token')
  expect(fetcher).toHaveBeenCalledTimes(2)
})
