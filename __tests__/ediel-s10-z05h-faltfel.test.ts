// ediel-defect: G2-Z05H-FALTFEL
import { describe, expect, it } from 'vitest'
import { raw, input, type Parts } from './fixtures/prodat-register'
import { head, own } from './fixtures/prodat-identity'
import { z05hFaltfelMatning } from '@/lib/ediel/prodat/z05hFaltfelMatning'
import { periodAt } from '@/lib/ediel/rules/registry'

const at = '2026-10-02T10:00:00Z'
const body = (ud: Parts): Parts[] => own('1', '735123456789012345', 'CASE').map((p) => (p[0] === 'NAD' ? ud : p))
const wire = (ud: Parts) => input(raw([...head(), ...body(ud)], 'Z05'), 'Z05')

describe('Z05H med belagt fältfel (G2-Z05H-FALTFEL, läge logg)', () => {
  it('Z05H utan fältfel ger inget utfall', () => {
    const w = wire(['NAD', 'UD', ['001', '', '89'], '', 'Synthetic', 'Street', 'City', '', '12345', 'SE'])
    expect(z05hFaltfelMatning({ rawSegments: w.rawSegments, at })).toBeNull()
  })
  it('felaktigt kund-id mäts som 41/42-gren', () => {
    const w = wire(['NAD', 'UD', ['19900101', 'SE2', '260'], '', 'Synthetic', 'Street', 'City', '', '12345', 'SE'])
    expect(z05hFaltfelMatning({ rawSegments: w.rawSegments, at })).toMatchObject({ ruleId: 'PRODAT-MOTT-Z05H-FALTFEL', vidFel: 'ERC 42', regler: ['PRODAT-MOTT-227-KUNDID'] })
    expect(periodAt('PRODAT-MOTT-Z05H-FALTFEL', at).lage).toBe('logg')
  })
})
