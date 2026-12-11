// motsägelse: M-01 — ägarbeslut 2026-12-11: ta emot båda SG4-ordningarna (Z07→LI, LI→Z07), sänd Z07→LI.
import { describe, expect, it } from 'vitest'
import { validateUnsmGrammar } from '@/lib/ediel/core/unsmGrammar'
import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'
import { tokenizeEdifact, segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { planFelMottagareAperak } from '@/lib/ediel/ack/ombudFelMottagare'
import { duplicate103ErcGroups } from '@/lib/ediel/inbound/duplicateResponses'

const wire = (body: string[], profile: string) =>
  "UNB+UNOC:3+22222:ZZ+11111:ZZ+261001:1200+I++23-DDQ-PRODAT++++1'" +
  [`UNH+M+${profile}`, ...body, `UNT+${body.length + 2}+M`, 'UNZ+1+I'].join("'") + "'"
const head = ['BGM+++34', 'RFF+ACW:ORIGINAL', 'NAD+FR+22222:160:SVK', 'NAD+DO+11111:160:SVK', 'ERC+100::260', 'FTX+AAO+++OK']
const Z07 = 'RFF+Z07:735999888777777778'
const LI = 'RFF+LI:OWN-LI'
const structural = (raw: string, direction?: 'inbound' | 'outbound') =>
  validateUnsmGrammar(raw, direction ? { direction } : {}).issues.filter(i => i.code === 'UNSM_MESSAGE_STRUCTURE_INVALID')

describe.each(['E2SE6A', 'E2SE7A'])('M-01 APERAK:D:96A:UN:%s SG4-ordning', assoc => {
  const ack = (...refs: string[]) => wire([...head, ...refs], `APERAK:D:96A:UN:${assoc}`)
  it('mottaget positivt APERAK enligt anvisningens exempel (LI→Z07) godtas', () => {
    expect(structural(ack(LI, Z07), 'inbound')).toEqual([])
    expect(validateUnsmGrammar(ack(LI, Z07), { direction: 'inbound' }).syntaxOk).toBe(true)
    expect(structural(ack(Z07, LI), 'inbound')).toEqual([])
  })
  it('sändning kräver Z07→LI; utelämnad riktning är fail-closed som sändning', () => {
    expect(structural(ack(Z07, LI), 'outbound')).toEqual([])
    expect(structural(ack(LI, Z07), 'outbound')).not.toEqual([])
    expect(structural(ack(LI, Z07))).not.toEqual([])
  })
  it.each(['inbound', 'outbound'] as const)('dubbletter och tre RFF avvisas (%s)', direction => {
    expect(structural(ack(LI, 'RFF+LI:OTHER'), direction)).not.toEqual([])
    expect(structural(ack(Z07, 'RFF+Z07:735999888777777779'), direction)).not.toEqual([])
    expect(validateUnsmGrammar(ack(Z07, LI, 'RFF+LI:THIRD'), { direction }).syntaxOk).toBe(false)
  })
})

describe('M-01 riktning via syntaxvalideringen och andra associationer', () => {
  it('ediel_messages.direction styr: inbound godtar LI→Z07, outbound avvisar', () => {
    const raw = wire([...head, LI, Z07], 'APERAK:D:96A:UN:E2SE6A')
    const row = { raw_payload: raw, message_family: 'APERAK', message_code: null, status: 'received', syntax_check_status: null, validation_report: null, failure_reason: null }
    const codes = (direction: 'inbound' | 'outbound') => validateEdifactSyntax({ ...row, direction } as never).issues.map(i => i.code)
    expect(codes('inbound')).not.toContain('UNSM_MESSAGE_STRUCTURE_INVALID')
    expect(codes('outbound')).toContain('UNSM_MESSAGE_STRUCTURE_INVALID')
  })
  it('APERAK utan PRODAT-association behåller en RFF även vid mottagning', () => {
    expect(structural(wire([...head, Z07, LI], 'APERAK:D:96A:UN'), 'inbound')).not.toEqual([])
  })
})

describe('M-01 byggare: ombudets APERAK när ett objekt har fler än två referenser', () => {
  it('upprepar SG3 och sänder aldrig LI+LI eller LI före Z07', () => {
    const raw = ["UNA:+.? '", "UNB+UNOC:3+7350000000001:14+21660:ZZ:SUB1+261210:1000+ICREF1++23-DDQ-PRODAT'",
      "UNH+M1+PRODAT:D:96B:UN:E2SE6A'", "BGM+Z04+DOC1+9'", "DTM+137:202612101000:203'", "NAD+FR+7350000000001::9+++++++SE'", "NAD+DO+7300000000099::9+++++++SE'",
      "LIN+1++735999000000000001:::9'", "RFF+LI:A1'", "RFF+LI:A2'", "RFF+LI:A3'", "UNT+10+M1'", "UNZ+1+ICREF1'"].join('')
    const at = '2026-12-10T09:00:00.000Z'
    const plan = planFelMottagareAperak({ rawPayload: raw, tenantStatus: 'unassigned', legalReceiverUnknown: true, receivedAt: at, interchangeReference: 'GXREF1', createdAt: new Date(at) })
    if (plan.status !== 'planned') throw new Error(`planned: ${JSON.stringify(plan)}`)
    const parsed = tokenizeEdifact(plan.rawPayload)
    const groups: string[][] = []
    for (const s of parsed.segments) {
      if (s.tag === 'ERC') groups.push([])
      else if (s.tag === 'RFF' && groups.length) groups[groups.length - 1].push(segmentComposite(s, 1, parsed.una).join(':'))
    }
    expect(groups).toEqual([['Z07:735999000000000001', 'LI:A1'], ['LI:A2'], ['LI:A3']])
    expect(structural(plan.rawPayload, 'outbound')).toEqual([])
    expect(validateUnsmGrammar(plan.rawPayload, { direction: 'outbound' }).syntaxOk).toBe(true)
  })
})

describe('M-01 byggare: dubblettsvar 40/103 när ett objekt har fler än två referenser', () => {
  it('[Z07,LI,LI,LI] ger aldrig LI+LI i samma SG3', () => {
    const segments = duplicate103ErcGroups([['RFF+Z07:P1', 'RFF+LI:L1', 'RFF+LI:L2', 'RFF+LI:L3']])
    const groups: string[][] = []
    for (const s of segments) {
      if (s.startsWith('ERC+')) groups.push([])
      else if (s.startsWith('RFF+')) groups[groups.length - 1].push(s)
    }
    expect(groups).toEqual([['RFF+Z07:P1', 'RFF+LI:L1'], ['RFF+LI:L2'], ['RFF+LI:L3']])
  })
})
