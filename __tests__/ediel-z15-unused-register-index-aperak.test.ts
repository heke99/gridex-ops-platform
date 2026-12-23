// r4456: NY.42, NY.44, R5.15, GR.15
// PRODAT-MOTT-258-EXTRA (FK-PF-Z15V-258, FK-PF-Z15VH-258, FK-PF-Z15C-258): Z15 does not use field 258. A
// C829 on the only register of an installation is ignored on receipt, so the message must also get its APERAK.
import { describe, expect, it } from 'vitest'
import { renderAperakEdiel } from '@/lib/ediel/aperakEngine'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { prodatAckObjectScopes } from '@/lib/ediel/prodat/prodatAckMessageFunction'
import { permissionAckMessage, permissionAckObject } from './fixtures/prodat-permission-ack'
import type { Parts } from './fixtures/prodat-register'

type Reason = 'S17' | 'S18' | 'Z24'
type Answer = Parameters<typeof renderAperakEdiel>[0]
const kinds: [string, Reason][] = [['Z15V', 'S17'], ['Z15VH', 'S18'], ['Z15C', 'Z24']]
const POINTS = ['735123456789012345', '735123456789012352']

/** One Z15 with one object per entry of `c829`; null leaves the element out. */
function message(reason: Reason, c829: readonly (string[] | null)[], change: (parts: Parts[]) => Parts[] = parts => parts) {
  const cancelled = reason === 'Z24'
  return permissionAckMessage('Z15', reason, null, null, undefined, change(c829.flatMap((register, index) =>
    permissionAckObject('Z15', reason, cancelled ? 'A74' : 'A75', 'B77', String(index + 1), `OWN-${index + 1}`)
      .map(part => part[0] === 'LIN' && register ? [...part, register] as Parts : part))))
}
function answer(rawPayload: string, outcome: Answer['outcome'], applicationErrors?: Answer['applicationErrors']) {
  const sourceWire = tokenizeEdifact(rawPayload), lines = sourceWire.segments.filter(token => token.tag === 'LIN').map(token => token.index)
  const selection = outcome === 'positive' ? { prodatAcknowledgementLineIndices: lines } : {}
  return { lines,
    render: () => renderAperakEdiel({ source: { id: 'source', messageFamily: 'PRODAT', messageCode: 'Z15', rawPayload }, refs: { documentReference: 'D' },
      externalReference: 'ACK-D', transactionReference: 'ACK-T', outcome, applicationErrors, ...selection }).segments,
    scopes: () => prodatAckObjectScopes({ sourceWire, messageCode: 'Z15', outcome, applicationErrors, ...selection }) }
}

describe('APERAK for a received Z15 with an unused register index', () => {
  describe.each(kinds)('%s', (_name, reason) => {
    it.each([
      ['1:1', [['1', '1']]], ['1:2', [['1', '2']]], ['no index', [null]],
      // GR.15: a wrong 258 never rejects by itself, so a malformed index is ignored as well.
      ['a malformed index', [['1', 'BAD']]], ['another indicator', [['2', '1']]], ['index 0', [['1', '0']]],
      ['1:1 on two installations', [['1', '1'], ['1', '1']]], ['1:1 on the second installation only', [null, ['1', '1']]],
    ] as [string, (string[] | null)[]][])('is accepted and answered positively with %s', (_case, c829) => {
      const source = message(reason, c829), decision = resolveCanonicalRuntimeDecision(source)
      expect(decision.issues.filter(issue => issue.severity === 'error')).toEqual([])
      expect(decision.applicationDecision).toBe('accepted')
      const own = answer(source.raw_payload!, 'positive'), segments = own.render()
      expect(segments.find(segment => segment.startsWith('BGM'))).toMatch(/\+34(\+|$)/)
      expect(segments.filter(segment => segment.startsWith('ERC'))).toEqual(c829.map(() => 'ERC+100::260'))
      expect(segments.filter(segment => segment.startsWith('RFF+LI:'))).toEqual(c829.map((_, index) => `RFF+LI:OWN-${index + 1}`))
      expect(segments.filter(segment => segment.startsWith('RFF+Z07:'))).toEqual(c829.map((_, index) => `RFF+Z07:${POINTS[index]}`))
      expect(own.scopes()).toEqual(c829.map((_, index) => ({ objectId: POINTS[index], identityAgency: '9',
        firstLineIndex: own.lines[index], lineItemReference: `OWN-${index + 1}` })))
    })
    it('is not answered positively when one installation has two registers', () => {
      const source = message(reason, [['1', '1'], ['1', '2']], parts => parts.map(part =>
        part[0] === 'LIN' ? [part[0], part[1], part[2], [POINTS[0], '', '', '9'], part[4]] as Parts : part))
      expect(resolveCanonicalRuntimeDecision(source).applicationDecision).not.toBe('accepted')
      const own = answer(source.raw_payload!, 'positive')
      expect(own.render).toThrow('aperak_prodat_selected_scope_invalid')
      expect(own.scopes).toThrow('aperak_prodat_selected_scope_invalid')
    })
    it('is answered object by object (BGM 34) when another field is wrong', () => {
      // The grid area (RFF+Z05) is left out.
      const source = message(reason, [['1', '1']], parts => parts.filter(part => !(part[0] === 'RFF' && part[1][0] === 'Z05')))
      const plan = resolveCanonicalRuntimeDecision(source).responsePlan.find(row => row.family === 'APERAK')
      expect(plan?.outcome).toBe('negative')
      expect(plan!.applicationErrors!.map(error => error.fieldCode)).not.toContain('258')
      const own = answer(source.raw_payload!, 'negative', plan!.applicationErrors), segments = own.render()
      expect(segments.find(segment => segment.startsWith('BGM'))).toMatch(/\+34(\+|$)/)
      expect(segments).toContain('RFF+LI:OWN-1')
      expect(own.scopes()).toEqual([{ objectId: POINTS[0], identityAgency: '9', firstLineIndex: own.lines[0], lineItemReference: 'OWN-1' }])
    })
  })
})
