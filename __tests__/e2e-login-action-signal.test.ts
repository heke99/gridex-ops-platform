import { describe, expect, it } from 'vitest'
import { isLoginActionRequest, isLoginActionResponse } from '../e2e/helpers/browser-failure-signals.mjs'

const origin = 'https://staging.example.test'

function response({ url = `${origin}/login`, method = 'POST', headers = { 'next-action': 'abc' } as Record<string, string> } = {}) {
  return { url: () => url, request: () => ({ url: () => url, method: () => method, headers: () => headers }) }
}

describe('isLoginActionResponse', () => {
  it('matches only the same-origin /login server-action POST', () => {
    expect(isLoginActionResponse(response(), origin)).toBe(true)
    expect(isLoginActionResponse(response({ url: `${origin}/login?x=1` }), origin)).toBe(true)
  })

  it.each([
    ['a GET', response({ method: 'GET' })],
    ['a POST without next-action', response({ headers: {} })],
    ['another origin', response({ url: 'https://evil.example.test/login' })],
    ['another path', response({ url: `${origin}/login/forgot-password` })],
    ['an unparsable url', response({ url: 'not a url' })],
  ])('rejects %s', (_label, candidate) => {
    expect(isLoginActionResponse(candidate, origin)).toBe(false)
  })
})

describe('isLoginActionRequest', () => {
  it('applies the same rule to the request itself', () => {
    const request = { url: () => `${origin}/login`, method: () => 'POST', headers: () => ({ 'next-action': 'abc' }) }
    expect(isLoginActionRequest(request, origin)).toBe(true)
    expect(isLoginActionRequest({ ...request, method: () => 'GET' }, origin)).toBe(false)
    expect(isLoginActionRequest({ ...request, url: () => 'https://evil.example.test/login' }, origin)).toBe(false)
  })
})
