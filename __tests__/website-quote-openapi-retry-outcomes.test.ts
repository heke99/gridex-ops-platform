// AUD-API-2026-12-02 O1/O2/F4/F5: the unpublished documentation release 2026-12-01.2 describes
// the quote retry outcomes the route returns. 503 was documented only as "no new quote execution
// was started", which is false for idempotency_completion_unavailable (the quote was stored).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const file = 'docs/openapi/releases/2026-12-01.2/website-integration-v1.json'
const spec = JSON.parse(readFileSync(file, 'utf8')) as Json
const quote = spec.paths['/api/v1/website/quote'].post as Json

describe('website-integration 2026-12-01.2 quote retry outcomes', () => {
  it('is the current document, byte for byte', () => {
    expect(spec.info.version).toBe('2026-12-01.2')
    expect(readFileSync(file, 'utf8')).toBe(readFileSync('docs/openapi/website-integration-v1.json', 'utf8'))
  })
  it('separates the stored-but-unconfirmed quote from the store outage', () => {
    const description = quote.responses['503'].description as string
    expect(description).toContain('idempotency_store_unavailable')
    expect(description).toContain('idempotency_completion_unavailable')
    expect(description).toMatch(/quote was calculated and stored/)
  })
  it('documents that website_quote_failed releases the key', () => {
    expect(quote.responses['500'].description).toMatch(/website_quote_failed.*same Idempotency-Key/)
  })
})
