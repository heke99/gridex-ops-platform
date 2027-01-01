import { expect, it, vi } from 'vitest'
import { singleSwitchToShow } from '@/app/admin/operations/tasks/AnswerForm'

vi.mock('@/app/admin/operations/tasks/answerActions', () => ({}))

it('offers one own switch for one line only on a complete search, without choosing an answer', () => {
  const option = { id: 'm', label: 'Byte', same: [], differs: ['Datum'] }
  const hit = { key: 'point', label: 'Punkt', company: null, switches: [option] }
  const result = { hits: [hit], more: false }
  expect(singleSwitchToShow(result, 1)).toEqual(option)
  expect(singleSwitchToShow(result, 2)).toBeNull()
  expect(singleSwitchToShow({ ...result, more: true }, 1)).toBeNull()
  expect(singleSwitchToShow({ hits: [hit] }, 1)).toBeNull()
  expect(singleSwitchToShow({ hits: [], more: false }, 1)).toBeNull()
  expect(singleSwitchToShow({ hits: [hit, hit], more: false }, 1)).toBeNull()
  expect(singleSwitchToShow({ hits: [{ ...hit, company: 'Annat bolag' }], more: false }, 1)).toBeNull()
  expect(singleSwitchToShow({ hits: [{ ...hit, switches: [] }], more: false }, 1)).toBeNull()
  expect(singleSwitchToShow({ hits: [{ ...hit, switches: [option, option] }], more: false }, 1)).toBeNull()
})
