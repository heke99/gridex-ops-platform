// OPS-1811-33: a Vault read that throws must not abort the batch or leave partial state.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.fn()
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (...args: unknown[]) => rpc(...args) } }))
import { readVaultWebhookSigningSecrets } from '@/lib/integrations/webhookVaultSecrets'

describe('readVaultWebhookSigningSecrets', () => {
  beforeEach(() => { rpc.mockReset(); vi.spyOn(console, 'error').mockImplementation(() => {}) })

  it('records a thrown Vault read as null for that subscription and still reads the others', async () => {
    const envBefore = { ...process.env }
    rpc.mockImplementation(async (_name: string, args: { p_subscription_id: string }) => {
      if (args.p_subscription_id === 'sub-b') throw new TypeError('fetch failed')
      return { data: `secret-${args.p_subscription_id}`, error: null }
    })
    const secrets = await readVaultWebhookSigningSecrets([
      { id: 'sub-a', company_id: 'co-1', signing_secret_ref: 'vault-a' },
      { id: 'sub-b', company_id: 'co-1', signing_secret_ref: 'vault-b' },
      { id: 'sub-c', company_id: 'co-2', signing_secret_ref: 'vault-c' },
    ])
    expect([...secrets.entries()]).toEqual([['sub-a', 'secret-sub-a'], ['sub-b', null], ['sub-c', 'secret-sub-c']])
    expect(process.env).toEqual(envBefore)
  })
})
