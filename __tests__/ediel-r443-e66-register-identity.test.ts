import { it, expect } from 'vitest'
import { observationHandoffMessage } from './helpers/utiltsObservationHandoff'
import { parseE66Observations } from '@/lib/ediel/utilts/e66'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'

const raw = observationHandoffMessage('2026-10-21').raw_payload!
it('accepts a qualified register and its following observation', () => {
  expect(parseE66Observations(raw)).toHaveLength(1)
})
it.each([
  ["SEQ++2'\nRFF+AES:101'", "SEQ++2'\nRFF+AES:102'"],
  ["RFF+MG:M-GRIDEX-2607-01'", ''],
  ["RFF+AES:101'", ''],
  ["SEQ++2'\nRFF+AES:101'", "SEQ++2'RFF+AES:101'RFF+MG:REPEATED'"],
  ['RFF+MG:M-GRIDEX-2607-01', 'RFF+SE:7300011000018'],
])('rejects unresolved E66 register for %s', (before, after) => {
  expect(raw).toContain(before)
  const wire = recountEdifactUnt(raw.replace(before, after))
  expect(() => parseE66Observations(wire)).toThrow('utilts_reading_meter_unresolved')
})

it('accepts a valid SE check digit and the first meter of a second register', () => {
  const wire = raw.replace('RFF+MG:M-GRIDEX-2607-01', 'RFF+SE:7300011000017')
    .replace("SEQ++2'\nRFF+AES:101'", "SEQ++2'RFF+AES:102'RFF+MG:OTHER'")
  expect(parseE66Observations(recountEdifactUnt(wire))).toHaveLength(1)
})
