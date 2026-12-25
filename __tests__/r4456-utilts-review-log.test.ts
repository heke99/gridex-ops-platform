// r4456: OM20, incoming UTILTS diagnostics
import { expect, it } from 'vitest'
import { utiltsReviewLog } from '@/lib/ediel/utilts/reviewLog'

function message(body: string, document = 'E66::260', receiver = '10002') {
  const segments = ['UNH+R1+UTILTS:D:02B:UN:E5SE5A', 'BGM+' + document + '+CONFIDENTIAL+9+AB',
    'NAD+MS+10001:SVK:260', 'NAD+MR+' + receiver + ':SVK:260', 'NAD+DDQ', ...body.split("'")]
  return [...segments, 'UNT+' + (segments.length + 1) + '+R1', ''].join("'")
}
function input(rawPayload: string) {
  return { referenceDate: '2026-12-10', receiverRole: 'DDQ' as const,
    rawPayload: "UNB+UNOC:3+10001+10002+261210:1010+R1'" + rawPayload + "UNZ+1+R1'" }
}
const energy = "IDE+24+PRIVATE'DTM+354:15:806'STS+7++E88::260'SEQ++1'QTY+136:123456.78"
const peak = (amount: string) => message("IDE+24+PRIVATE'STS+7++E88::260'SEQ++1'QTY+42:" + amount)

it('logs the three controls together, with positions and without source data', () => {
  const original = input(message(energy + "'IDE+24+SECOND'STS+7++E23::260'SEQ++2'QTY+42:0", 'E66::260', 'SECRET'))
  const log = utiltsReviewLog({ ...original, peakLimit: () => '10' })
  expect(log).toMatchObject({ mode: 'logg', edition: 'r4456-2.21-v1' })
  expect(log?.findings).toEqual(expect.arrayContaining([
    expect.objectContaining({ rule: 'F07', field: '208', transactionIndex: null, response: 'APERAK 42' }),
    expect.objectContaining({ rule: 'NY.05', field: '223', problem: 'mixed', transactionIndex: 0, response: 'APERAK 42' }),
    expect.objectContaining({ rule: 'NY.05', field: '223', problem: 'mixed', transactionIndex: 1, response: 'APERAK 42' }),
    expect.objectContaining({ rule: 'NY.29', field: '521', transactionIndex: 1, observationIndex: 0, response: 'UTILTS-ERR E97' }),
  ]))
  expect(JSON.stringify(log)).not.toMatch(/PRIVATE|SECOND|CONFIDENTIAL|SECRET|123456|E88|E23/)
  expect(utiltsReviewLog({ ...original, peakLimit: () => '10' })).toEqual(log)
  expect(utiltsReviewLog(original)?.findings).toContainEqual(expect.objectContaining({
    field:'521',status:'review',response:null,problem:'quantity_limit_unverified',
  }))
  expect(utiltsReviewLog({ ...original, answered: true })).toBeNull()
})

it('does not request a peak limit for energy, meter readings or absent data', () => {
  const raw = message(energy + "'SEQ++2'RFF+AES:R1'QTY+220:0")
  const log = utiltsReviewLog({ ...input(raw), peakLimit: () => { throw Error('unrelated product') } })
  expect(log?.findings).toEqual([])
  expect(utiltsReviewLog(input(message(energy + "'SEQ++2'QTY+220:0")))?.findings).toMatchObject([
    { rule: 'F05', field: '527', observationIndex: 1, response: 'APERAK 41' },
  ])
})

it('compares exact peak values only with an attested limit for that occurrence', () => {
  const original = input(peak('12345678901234567.02'))
  for (const limit of [null, '', 'not-a-limit', '-1']) {
    expect(utiltsReviewLog({ ...original, peakLimit: () => limit })?.findings)
      .toMatchObject([{ field: '521', status: 'review', response: null }])
  }
  expect(utiltsReviewLog({ ...original, peakLimit: () => '12345678901234567.02' })?.findings).toEqual([])
  expect(utiltsReviewLog({ ...original, peakLimit: pos => pos.messageIndex === 0 && pos.transactionIndex === 0 &&
    pos.observationIndex === 0 ? '12345678901234567.01' : null })?.findings)
    .toMatchObject([{ rule: 'NY.29', status: 'error', response: 'UTILTS-ERR E90' }])
  expect(utiltsReviewLog(input(peak('NULL')))?.findings).toMatchObject([{ status: 'review', response: null }])
})

it('uses the verified recipient, not a transaction party, and does not infer a bilateral exception', () => {
  const original = { ...input(message(energy)), receiverRole: 'DGI' as const }
  expect(utiltsReviewLog(original)?.findings).toMatchObject([{ problem: 'agreement', status: 'review', response: null }])
  expect(utiltsReviewLog({ ...original, agreement: () => true })?.findings).toEqual([])
  expect(utiltsReviewLog({ ...original, agreement: () => false })?.findings).toMatchObject([{ status: 'error', response: 'APERAK 42' }])
  expect(utiltsReviewLog({ ...original, receiverRole: null })?.findings).toMatchObject([{ problem: 'role', response: null }])
})

it('separates adjacent messages, reports the right transaction and respects local delimiters', () => {
  const original = input(message(energy) + message("IDE+24+T'STS+7++E88::260'SEQ++1'QTY+135:abc", 'S03:SVK:260'))
  const log = utiltsReviewLog({ ...original, rawPayload: 'UNA*;.! ~' + original.rawPayload
    .replace('UNZ+1', 'UNZ+2').replaceAll("'", '~').replaceAll(':', '*').replaceAll('+', ';') })
  expect(log?.findings).toHaveLength(2)
  expect(log?.findings).toEqual(expect.arrayContaining([
    expect.objectContaining({ messageIndex: 1, transactionIndex: 0, field: '223', rule: 'NY.05', response: 'APERAK 42' }),
    expect.objectContaining({ messageIndex: 1, transactionIndex: 0, observationIndex: 0, field: '515', rule: 'F19', response: 'APERAK 42' }),
  ]))
})

it('does not turn unresolved conditions into invented rejection codes', () => {
  const raw = message(energy.replace('15:806', '60:806') + "'QTY+999:2")
  const log = utiltsReviewLog(input(raw))
  expect(log?.findings).toHaveLength(2)
  expect(log?.findings.every(f => f.status === 'review' && f.response === null)).toBe(true)
  expect(utiltsReviewLog(input(''))).toBeNull()
  expect(utiltsReviewLog(input(message(energy).replace('UTILTS:', 'PRODAT:')))).toBeNull()
})

it('accepts reduced quality on the own E31 quantity and reports duplicate quality separately', () => {
  const valid = "IDE+24+PRIVATE'STS+7++E43::260'CCI+++E02::260'CAV+E01::260'SEQ++1'QTY+136:2'STS+8+56"
  expect(utiltsReviewLog(input(message(valid, 'E31::260')))?.findings).toEqual([])
  expect(utiltsReviewLog(input(message(valid + "'STS+8+46", 'E31::260')))?.findings)
    .toMatchObject([{ rule: 'F08', field: '520', observationIndex: 0, response: 'APERAK 42' }])
})

it('isolates observations with different product evidence and keeps invalid peak syntax in F07', () => {
  const raw = message("IDE+24+PRIVATE'STS+7++E88::260'SEQ++1'QTY+42:9'SEQ++2'QTY+42:9'SEQ++3'QTY+42:x")
  const log = utiltsReviewLog({ ...input(raw), peakLimit: pos => pos.observationIndex === 0 ? '10' : '8' })
  expect(log?.findings).toHaveLength(2)
  expect(log?.findings).toEqual(expect.arrayContaining([
    expect.objectContaining({ rule: 'NY.29', field: '521', observationIndex: 1, response: 'UTILTS-ERR E90' }),
    expect.objectContaining({ rule: 'F07', field: '521', observationIndex: 2, response: 'APERAK 42' }),
  ]))
})
