import { expect, it } from 'vitest'
import { parseE66Observations } from '@/lib/ediel/utilts/e66'
import { preflightEdielMessageRow } from '@/lib/ediel/core/messageBuilder/payloadPreflight'
import { extractUtiltsMeteringSeries, totalQuantityFromMeteringSeries } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import { energyHandoffMessage, observationHandoffMessage } from './helpers/utiltsObservationHandoff'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'

const monthly = observationHandoffMessage('2026-10-21').raw_payload!
const quarter = energyHandoffMessage('2026-10-21').raw_payload!
const precision = 'utilts_quantity_precision_invalid'
it.each([
  [quarter, '136:500', '136:500.0000', precision],
  [monthly, '136:500', '136:500.0', precision],
  [monthly, '220:10000', '220:10000.0', precision],
  [monthly.replace('1:802', '1:801'), '220:10000', '220:10000.0', 'utilts_reading_precision_review'],
])('F516–517 inspect literal scale case %#', (raw, before, after, reason) => {
  expect(parseE66Observations(raw)).toHaveLength(1)
  const bad = raw.replace(before, after)
  expect(() => parseE66Observations(bad)).toThrow(reason)
  expect(() => parseE66Observations(bad.replace('UNA:+.', 'UNA:+,').replace(after, after.replace('.', ',')))).toThrow(reason)
})
it('keeps three decimals and does not apply the quarter rule to individual hours', () => {
  expect(parseE66Observations(quarter.replace('136:500', '136:500.123'))[0].quantity).toBe(500.123)
  const hour = quarter.replace('15:806','60:806').replace('202607010015:719','202607010100:719')
  expect(parseE66Observations(hour.replace('136:500', '136:500.0000'))[0].quantity).toBe(500)
})
it('holds F516 on send without introducing a parse acknowledgement', () => {
  const msg = energyHandoffMessage('2026-10-21','tenant-a','production','outbound')
  msg.raw_payload = msg.raw_payload!.replace('136:500', '136:500.0000')
  const code = 'UTILTS_QUANTITY_PRECISION_INVALID'
  expect(preflightEdielMessageRow(msg,'send').issues.some(i => i.code === code)).toBe(true)
  expect(preflightEdielMessageRow(msg,'parse').issues.some(i => i.code === code)).toBe(false)
})
it('never revives a held IDE via scalar totals and preserves a valid sibling', () => {
  const msg = energyHandoffMessage('2026-10-21')
  const invalid = quarter.replace('136:500', '136:500.0000')
  msg.raw_payload = invalid
  const payload = { quantity: 500, readAt: '2026-07-01T00:15:00Z' }
  expect(totalQuantityFromMeteringSeries(payload, msg)).toBeNull()
  expect(extractUtiltsMeteringSeries(payload, msg)).toEqual([])
  const second = quarter.slice(quarter.indexOf('IDE+24'), quarter.indexOf('UNT+')).replace('E66001','E66002')
  msg.raw_payload = recountEdifactUnt(invalid.replace('UNT+', second + 'UNT+'))
  const transactions = ['001', '002'].map(id => ({ transactionId: 'GRIDEX2607E66' + id, quantities: [{ quantity: 500 }] }))
  const conflicting = { ...transactions[0], transactionReference: transactions[1].transactionId }
  expect(extractUtiltsMeteringSeries({ ...payload, transactions: [conflicting] }, msg)).toEqual([])
  expect(extractUtiltsMeteringSeries({ ...payload, transactions }, msg).map(x => x.transactionReference)).toEqual(['GRIDEX2607E66002'])
})
it('preserves the existing 1:805 precision decision and handles decimal comma at the limit', () => {
  const hour = quarter.replace('15:806','1:805').replace('202607010015:719','202607010100:719')
  expect(() => parseE66Observations(hour.replace('136:500','136:500.0000'))).toThrow(precision)
  const comma = quarter.replace('UNA:+.', 'UNA:+,').replace('136:500','136:500,123')
  expect(parseE66Observations(comma)[0].quantity).toBe(500.123)
})
it('a second MEA after SEQ cannot erase the precision of the SG5 unit', () => {
  const msg = energyHandoffMessage('2026-10-21')
  msg.raw_payload = recountEdifactUnt(quarter.replace('QTY+136:500', "MEA+AAZ++KWH'QTY+136:500.0000"))
  expect(totalQuantityFromMeteringSeries({ quantity: 500 }, msg)).toBeNull()
})
