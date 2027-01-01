import { expect, it, vi } from 'vitest'
import { summarizeCopyResults } from '@/lib/legal/platformLegalTemplates'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

it('names each missing template once in Swedish and counts available templates per company', () => {
  const result = { companyId: 'A', inserted: 0, skipped: 1, missingTemplates: ['power_of_attorney'], createdVersionIds: [] }
  expect(summarizeCopyResults([result, { ...result, companyId: 'B' }]))
    .toBe('2 bolag kontrollerade · 2 tillgängliga mallar totalt · Fullmakt saknas')
  expect(summarizeCopyResults([{ ...result, missingTemplates: [] }]))
    .toBe('1 bolag kontrollerat · 1 tillgänglig mall')
})
