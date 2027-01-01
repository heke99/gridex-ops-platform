import { expect, it, vi } from 'vitest'
import { withGridexRequiredDnsRecords } from '@/lib/email/domainVerification'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/email/providers', () => ({ getEmailProvider: vi.fn() }))

it.each([
  ['bolag.se.', '"v=spf1 INCLUDE:amazonses.com -all"', 'verified', 'verified'],
  ['bolag.se', 'v=spf1 include:amazonses.com.annan.se ~all', 'verified', 'pending'],
  ['send.bolag.se', 'v=spf1 include:amazonses.com ~all', 'verified', 'pending'],
  ['bolag.se', 'v=spf1 include:amazonses.com -all', 'pending', 'pending'],
  ['bolag.se', 'v=spf1 include:amazonses.com -all', 'failed', 'pending'],
] as const)('kräver en bekräftad SPF-post för rätt domän och hela termen (%s, %s, %s)', (name, value, status, expected) => {
  const records = withGridexRequiredDnsRecords('bolag.se', [{ type: 'TXT', name, value, status }])
  expect(records.find(row => row.purpose === 'root_spf_sending_policy')?.status).toBe(expected)
})
