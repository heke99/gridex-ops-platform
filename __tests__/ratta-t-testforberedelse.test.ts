// PROD-35: snabbinställningen får bara markera den meddelandetyp som faktiskt förbereds. Alla värden är påhittade.
import { beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ ready: [] as string[], redirect: '' }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  unstable_rethrow: () => undefined,
  redirect: (url: string) => { h.redirect = url; throw new Error('REDIRECT') },
}))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'u' }) }))
vi.mock('@/lib/ediel/security/outboundRecipientCertificate', () => ({ resolveOutboundRecipientCertificate: vi.fn() }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({ fetchReceiverCertificatesFromExpisoft: vi.fn() }))
vi.mock('@/lib/ediel/systemTestSettings', () => ({ saveEdielSystemTestSettings: vi.fn() }))
vi.mock('@/lib/supabase/service', () => {
  const row = { id: 'rad', name: 'Testbolag', profile_id: 'profil' }
  const from = (table: string) => {
    const query: unknown = new Proxy({}, {
      get(_target, key) {
        if (key === 'then') return (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [row], error: null }).then(resolve)
        if (key === 'single' || key === 'maybeSingle') return async () => ({ data: row, error: null })
        return (value: { message_family?: string }) => {
          if (table === 'ediel_agt_readiness' && key === 'upsert') h.ready.push(String(value.message_family))
          return query
        }
      },
    })
    return query
  }
  return { supabaseService: { from, rpc: async () => ({ data: row, error: null }) } }
})

import { saveSimpleSystemTestCompanySetupAction } from '@/app/admin/ediel/system-tests/actions.part-1'

async function prepare(fields: Record<string, string>) {
  const form = new FormData()
  for (const [key, value] of Object.entries({ companyId: 'bolag', edielId: '99999', encryptionMode: 'none', ...fields })) form.set(key, value)
  await expect(saveSimpleSystemTestCompanySetupAction(form)).rejects.toThrow('REDIRECT')
  expect(decodeURIComponent(h.redirect)).toContain('setupStatus=success')
  return h.ready
}

beforeEach(() => { h.ready = []; h.redirect = '' })

it('markerar bara den valda typen', async () => {
  expect(await prepare({ setupPackage: 'tgt_dgi_utilts_u3' })).toEqual(['UTILTS'])
})

it('markerar båda när båda vägarna skapas', async () => {
  expect(await prepare({ setupPackage: 'tgt_ddq_prodat_utilts', createBothRoutes: 'true' })).toEqual(['PRODAT', 'UTILTS'])
})

it('markerar inte en väg som inte skapas', async () => {
  expect(await prepare({ setupPackage: 'tgt_dgi_utilts_u3', createBothRoutes: 'true' })).toEqual(['UTILTS'])
})
