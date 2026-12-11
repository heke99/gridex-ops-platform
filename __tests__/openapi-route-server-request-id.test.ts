import { NextRequest } from 'next/server'
import { describe, expect, it } from 'vitest'
import { GET as staffRelease } from '@/app/api/v1/openapi/2026-10-12.1/staff-v1.json/route'
import { GET as portalCurrent } from '@/app/api/v1/openapi/customer-portal-v1.json/route'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const CLIENT_ID = 'client-chosen-request-id-123'

describe('OpenAPI document routes issue their own request id', () => {
  it.each([
    ['immutable staff release', staffRelease, '/api/v1/openapi/2026-10-12.1/staff-v1.json'],
    ['current customer-portal alias', portalCurrent, '/api/v1/openapi/customer-portal-v1.json'],
  ] as const)('%s ignores the client x-request-id', async (_name, handler, path) => {
    const response = await handler(new NextRequest(`https://gridex.test${path}`, { headers: { 'x-request-id': CLIENT_ID } }))
    expect(response.status).toBe(200)
    const id = response.headers.get('x-request-id')
    expect(id).toMatch(UUID)
    expect(id).not.toBe(CLIENT_ID)
  })
})
