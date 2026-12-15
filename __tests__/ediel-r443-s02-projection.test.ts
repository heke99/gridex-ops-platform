import { expect, it } from 'vitest'
import { s02PlanningFixture, s02PlanningPair } from './helpers/utiltsS02PlanningFixture'
import {
  extractUtiltsMeteringSeries, flattenUtiltsTransactionSeries,
  itemToUtiltsSeriesItem, totalQuantityFromMeteringSeries,
} from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import { utiltsSeriesKind } from '@/lib/ediel/utilts/transactionPersistence'

// AV11 / R11. Neither settlement method converts forecast quantities into readings.
for (const ownFirst of [true, false]) {
  const pair = s02PlanningPair('clean', ownFirst)
  const source = s02PlanningFixture({ company: 'test-company', transactions: pair })
  const transactions = pair.map(({ reference, point, quantity }) => ({
    transactionId: reference, externalMeteringPointId: point,
    deliveryPeriodStart: '2026-09-30T23:00:00Z', quantities: [{ qualifier: '135', value: quantity }],
  }))
  it.each([
    ['S02', 'S02'], ['S02', 'E66'], ['E66', ' s02 '],
  ])('keeps forecasts outside reading projections for %s / %s, first ' + pair[0].reference, (stored, projected) => {
    const message = { ...source, message_code: stored, raw_payload: stored === 'S02' ? source.raw_payload : null }
    const payload = { messageCode: projected, transactions }
    const item = { quantity: 111, readAt: source.created_at }
    const fallback = { messageCode: projected, quantity: 333 }
    expect(utiltsSeriesKind('S02')).toBe('forecast')
    expect.soft(flattenUtiltsTransactionSeries(payload, message)).toEqual([])
    expect.soft(extractUtiltsMeteringSeries(payload, message)).toEqual([])
    expect.soft(itemToUtiltsSeriesItem({ item, index: 0, fallback, message })).toBeNull()
    expect.soft(extractUtiltsMeteringSeries({ ...fallback, series: [item] }, message)).toEqual([])
    expect.soft(totalQuantityFromMeteringSeries(fallback, message)).toBeNull()
  })
}

it.each(['S01', 'S03', 'S04', 'S05', 'S06', 'S08', 'E31', 'E72', 'E73', 'E74', 'ERR', 'unknown'])(
  'rejects non-reading code %s in either source before scalar fallback', code => {
    const source = s02PlanningFixture({ company: 'test-company', transactions: s02PlanningPair('clean', true) })
    const message = { ...source, message_code: code, raw_payload: null }
    expect.soft(totalQuantityFromMeteringSeries({ quantity: 333 }, message)).toBeNull()
    expect.soft(totalQuantityFromMeteringSeries({ messageCode: code, quantity: 333 }, { ...message, message_code: 'E30' })).toBeNull()
  },
)

it.each(['E30', 'E66'])('retains the scalar projection for readings %s', code => {
  const source = s02PlanningFixture({ company: 'test-company', transactions: s02PlanningPair('clean', true) })
  expect(totalQuantityFromMeteringSeries({ quantity: 333 }, { ...source, message_code: code, raw_payload: null })).toBe(333)
})

it.each(['E30', 'E66'])('refuses %s metadata contradicting original S02 bytes', code => {
  const source = s02PlanningFixture({ company: 'test-company', transactions: s02PlanningPair('clean', true) })
  const message = { ...source, message_code: code }
  expect.soft(totalQuantityFromMeteringSeries({ quantity: 333 }, message)).toBeNull()
  expect.soft(extractUtiltsMeteringSeries({ messageCode: code, quantity: 333 }, message)).toEqual([])
})
