// k6 exposes the absent body of a 304 Not Modified as null/undefined, not ''.
// The public-contract-cache profile must evaluate "304 response has an empty
// body" instead of throwing a TypeError (staging run 47767779069).
import { describe, expect, it } from 'vitest'
import { isEmptyResponseBody } from '../e2e/k6/response-body.js'

describe('isEmptyResponseBody', () => {
  it.each([
    ['null (k6 304 body)', null],
    ['undefined', undefined],
    ['empty string', ''],
    ['empty ArrayBuffer', new ArrayBuffer(0)],
  ])('treats %s as empty', (_label, body) => {
    expect(isEmptyResponseBody(body)).toBe(true)
  })

  it.each([
    ['a JSON body', '{"contracts":[]}'],
    ['a single space', ' '],
    ['a non-empty ArrayBuffer', new ArrayBuffer(1)],
    ['an unexpected object', { length: 0 }],
  ])('does not treat %s as empty', (_label, body) => {
    expect(isEmptyResponseBody(body)).toBe(false)
  })
})
