// Finding 20261029-3f1a8ab1/claude-track5/003: the generic public payload guard accepts
// the opaque event reference only at $.data[n].event_id (event list). The webhook root
// $.event_id is validated by the Partner publisher itself (buildPublicWebhookPayload,
// partner-webhook-public-event-contract), so the generic root restriction is kept.
import { describe, expect, it } from 'vitest'
import { assertPublicResponsePayload } from '@/lib/api/publicPayloadSafety'

const REF = `event_${'0123456789abcdef'.repeat(2)}`

describe('public payload event_id exception', () => {
  it('accepts the opaque reference in the event list but not at a generic response root', () => {
    expect(() => assertPublicResponsePayload({ data: [{ event_id: REF }] })).not.toThrow()
    expect(() => assertPublicResponsePayload({ event_id: REF, event_type: 'site.created', data: {} })).toThrow(/\$\.event_id/)
  })

  it('rejects a UUID at $.event_id', () => {
    expect(() => assertPublicResponsePayload({ event_id: '6f1c2a4e-1b2c-4d3e-8f90-123456789abc' })).toThrow(/\$\.event_id/)
  })

  it('rejects a non-canonical value at $.event_id', () => {
    for (const value of [`event_${'a'.repeat(31)}`, `event_${'a'.repeat(33)}`, `EVENT_${'a'.repeat(32)}`, `event_${'A'.repeat(32)}`, `evt_${'a'.repeat(32)}`]) {
      expect(() => assertPublicResponsePayload({ event_id: value }), value).toThrow()
    }
  })

  it('rejects the opaque reference at any other or nested path', () => {
    for (const payload of [
      { resource: { event_id: REF } },
      { data: { event_id: REF } },
      { data: [{ nested: { event_id: REF } }] },
      { items: [{ event_id: REF }] },
      { delivery: { event: { event_id: REF } } },
    ]) {
      expect(() => assertPublicResponsePayload(payload), JSON.stringify(payload)).toThrow()
    }
  })
})
