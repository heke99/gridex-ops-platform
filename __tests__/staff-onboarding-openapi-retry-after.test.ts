import { describe, expect, it } from 'vitest'
import onboarding from '@/docs/openapi/staff-onboarding-v1.json'

// API-30: the runtime forwards Retry-After on 429 (see staff-onboarding-rate-limit.test.ts);
// the published onboarding contract must declare the same header for both operations.
type Operation = { responses: Record<string, { headers?: Record<string, { schema?: { type?: string } }> }> }
const paths = onboarding.paths as unknown as Record<string, { post: Operation }>

describe('Staff onboarding OpenAPI rate-limit headers', () => {
  it.each(['/api/v1/staff-onboarding/identity/resolve', '/api/v1/staff-onboarding/invitations/accept'])(
    'declares an integer Retry-After header on 429 for %s', (path) => {
      const header = paths[path].post.responses['429'].headers?.['Retry-After']
      expect(header?.schema?.type).toBe('integer')
    })
})
