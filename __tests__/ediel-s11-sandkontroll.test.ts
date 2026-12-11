// ediel-defect: G2-SANDKONTROLL
import { describe, expect, it } from 'vitest'
import { evaluateProdatFaltregler } from '@/lib/ediel/prodat/mottagning/registerregler'
import { raw, input, type Parts } from './fixtures/prodat-register'
import { head, own } from './fixtures/prodat-identity'

const at = '2026-10-02T10:00:00Z'
const objekt = (extra: Parts[] = []): Parts[] => [...own('1', '735123456789012345', 'CASE'), ...extra]
const prov = (body: Parts[]) => {
  const w = input(raw([...head(), ...body], 'Z08'), 'Z08')
  return evaluateProdatFaltregler({ code: 'Z08', subtype: 'H', rawSegments: w.rawSegments, at, riktning: 'skickar' })
}

describe('sändkontroll för egen Z08H/Z09B (G2-SANDKONTROLL, läge logg)', () => {
  it('en RFF+LI per objekt godtas', () => {
    expect(prov(objekt()).loggade.filter((u) => u.ruleId === 'PRODAT-SAND-226-ENTYDIG')).toEqual([])
  })
  it('upprepad RFF+LI mäts utan att stoppa', () => {
    const r = prov(objekt([['RFF', ['LI', 'CASE-2']]]))
    expect(r.loggade.filter((u) => u.ruleId === 'PRODAT-SAND-226-ENTYDIG')).toEqual([expect.objectContaining({ period: expect.objectContaining({ lage: 'logg' }) })])
    expect(r.issues.filter((i) => i.description?.includes('PRODAT-SAND-226-ENTYDIG'))).toEqual([])
  })
})
