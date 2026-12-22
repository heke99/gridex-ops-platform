import { describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { assessWebsiteApplicationReadiness } from '@/lib/website/applicationReview'

const acceptance = (requirement_code: string, accepted: unknown = true) => ({ requirement_code, accepted })
const missing = (body: Record<string, unknown>) => assessWebsiteApplicationReadiness(body).missingFields

describe('webbansökan enligt det publicerade API:t', () => {
  it('räknar kundens godkända juridikpaket som godkända villkor', () => {
    expect(missing({ legal_acceptances: [acceptance('agreement'), acceptance('power_of_attorney')] })).not.toContain('terms_accepted')
  })
  it('saknar villkoren när paketet är tomt eller något dokument inte är godkänt', () => {
    expect(missing({})).toContain('terms_accepted')
    expect(missing({ legal_acceptances: [] })).toContain('terms_accepted')
    expect(missing({ legal_acceptances: [acceptance('agreement'), acceptance('power_of_attorney', false)] })).toContain('terms_accepted')
  })
})
