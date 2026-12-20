import { expect, it } from 'vitest'
import { s02SwitchWarning } from '@/lib/ediel/operations/s02SwitchWarning'

const message = { id: 'm', company_id: 'a', direction: 'inbound', message_family: 'UTILTS', message_code: 'S02' }
const event = { ediel_message_id: 'm', company_id: 'a', event_type: 'validated', event_status: 'warning',
  payload: { s02ConflictingSupplyIndices: [3, 0, 3] } }

it('links the original S02 warning to numbered transactions even after acknowledgement', () => {
  expect(s02SwitchWarning(message, event)).toContain('1, 4')
  expect(s02SwitchWarning(message, event)).toContain('Ursprunglig tidsfrist gäller')
})
it.each([{company_id:'b'}, {company_id:null}, {ediel_message_id:'x'}, {event_type:'manual_note'},
  {event_status:'info'}, {payload:{s02ConflictingSupplyIndices:[-1]}}, {payload:{s02ConflictingSupplyIndices:['2']}},
  {payload:{s02ConflictingSupplyIndices:[]}}])('excludes unrelated events %o', override => {
  expect(s02SwitchWarning(message, {...event, ...override})).toBeNull()
})
it.each([{direction:'outbound'}, {message_family:'PRODAT'}, {message_code:'S01'}])('checks the source %o', override => {
  expect(s02SwitchWarning({...message, ...override}, event)).toBeNull()
})

it('separates unavailable evidence from confirmed date conflicts and missing agreements', () => {
  const unavailable = { s02UnavailableSupplyIndices: [0, 3] }
  const warning = s02SwitchWarning(message, { ...event, payload: unavailable })
  expect(warning).toContain('inte kontrolleras för transaktion 1, 4')
  expect(warning).not.toContain('motstridiga')
  const mixed = s02SwitchWarning(message, { ...event, payload: {
    ...unavailable, s02ConflictingSupplyIndices: [1], s02UnmatchedAgreementIndices: [2],
  } })
  expect(mixed).toContain('motstridiga bytesdatum omgående för transaktion 2.')
  expect(mixed).toContain('inte kontrolleras för transaktion 1, 4')
  expect(mixed).toContain('avtalsträff för transaktion 3')
})

it('shows an isolated missing agreement without implying a date conflict', () => {
  const warning = s02SwitchWarning(message, { ...event, payload: { s02UnmatchedAgreementIndices: [3, 0, 3] } })
  expect(warning).toContain('avtalsträff för transaktion 1, 4')
  expect(warning).not.toContain('bytesdatum')
})
it('requires nonblank identifiers on both sides of the event link', () => {
  expect(s02SwitchWarning({ ...message, id: '' }, { ...event, ediel_message_id: '' })).toBeNull()
  expect(s02SwitchWarning({ ...message, company_id: ' ' }, { ...event, company_id: ' ' })).toBeNull()
})
