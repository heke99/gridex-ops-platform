// finding: E01, K15
// Ägarbeslut: plattformens kontaktadress får aldrig bli svarsadress till kunden.
// Svarsadressen kommer bara från tenantens egna uppgifter; saknas de, sätts ingen.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  company: null as Record<string, unknown> | null,
  settings: null as Record<string, unknown> | null,
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: table === 'companies' ? io.company : io.settings, error: null }),
      }
      return query
    },
  },
}))

beforeEach(() => {
  vi.resetModules()
  vi.stubEnv('PLATFORM_FALLBACK_FROM_EMAIL', 'noreply@plattform.example')
  vi.stubEnv('PLATFORM_FALLBACK_REPLY_TO', 'kontakt@plattform.example')
  vi.stubEnv('DEFAULT_REPLY_TO', 'kontakt@plattform.example')
  io.settings = null
})
afterEach(() => { vi.unstubAllEnvs() })

async function sender(companyId = 'company-A') {
  const { getEffectiveSender } = await import('@/lib/email/companyEmailSettings')
  return getEffectiveSender(companyId)
}

it('K15: bolag utan egen kontaktadress får ingen svarsadress från plattformen', async () => {
  io.company = { id: 'company-A', name: 'Elbolaget', support_email: null, primary_contact_email: null, billing_contact_email: null }
  const result = await sender()
  expect(result.mode).toBe('fallback')
  expect(result.replyTo).toBeUndefined()
  expect(JSON.stringify(result)).not.toContain('kontakt@plattform.example')
})

it('E01: svarsadressen är tenantens egen även när plattformsavsändaren används', async () => {
  io.company = { id: 'company-A', name: 'Elbolaget', support_email: 'kund@elbolaget.se', primary_contact_email: null, billing_contact_email: null }
  const result = await sender()
  expect(result.replyTo).toBe('kund@elbolaget.se')
  io.settings = { is_active: true, sender_mode: 'fallback_platform_sender', fallback_allowed: true, support_email: 'svar@elbolaget.se' }
  expect((await sender()).replyTo).toBe('svar@elbolaget.se')
})
