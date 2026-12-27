// r4456: J10, V03 (25.21 G4)
// Nya rutter, provfiler och sidans förval följer den PRODAT-utgåva som gäller i dag, svensk tid.
import { afterEach, expect, it, vi } from 'vitest'
import { prodatEditionAssociation, prodatRouteEdition } from '@/lib/ediel/rulebook/prodatRulePackEdition'
import { buildUnh } from '@/lib/ediel/testing/tgtEdifact.part-2'
import { buildInboundProdatMessageInput } from '@/lib/ediel/transport/index.part-2'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
afterEach(() => { vi.useRealTimers() })

it.each([['2027-03-31T21:59:59.999Z', '26A', 'E2SE6A'], ['2027-03-31T22:00:00Z', '27A', 'E2SE7A'], ['2027-04-01T12:00:00Z', '27A', 'E2SE7A']])('%s: %s', (now, edition, association) => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
  expect(prodatRouteEdition()).toBe(edition)
  expect(prodatEditionAssociation(edition)).toBe(association)
  const refs = { messageRef: '1' } as Parameters<typeof buildUnh>[0]
  expect(buildUnh(refs, 'PRODAT', prodatRouteEdition())).toBe(`UNH+1+PRODAT:D:97A:UN:${association}`)
  expect(buildUnh(refs, 'PRODAT', 'E2SE6A')).toBe('UNH+1+PRODAT:D:97A:UN:E2SE6A')
})

it('en mottagen fil utan utgåva får ingen gissad utgåva', () => {
  const file = (association: string) => `UNB+UNOC:3+12345:14+54321:14+270402:0900+I++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN${association}'BGM+Z04+D+9'UNT+3+1'UNZ+1+I'`
  expect(JSON.stringify(buildInboundProdatMessageInput({ rawPayload: file(':E2SE7A') }).messageVersion)).toContain('E2SE7A')
  expect(String(buildInboundProdatMessageInput({ rawPayload: file('') }).messageVersion)).not.toContain('E2SE')
})
