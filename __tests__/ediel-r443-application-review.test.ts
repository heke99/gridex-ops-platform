import { expect, it } from 'vitest'
import { reviewApplication, type ApplicationCase } from '@/lib/ediel/rulebook/applicationReview'

const scope = { tenant: 'A', principal: 'DGI', counterpart: 'DSO', point: 'P', reference: 'R', environment: 'test' as const }
const k02 = '2027-04-04T10:00:00+02:00'
const start = '202704010000'
const later = '202704050000'
const tooEarly = '202612310000'
const proof = { scope, source: 'original', basis: 'producer_mandate', verified: true }
const sharing = { kind: 'Z13S', k02, day: '2027-04-04', f302: start, subtype: 'S19', edition: 'P27',
  role: 'DGI', quarter: true, purpose: 'energy_sharing', verification: 'case-1' } as const
const reply = { kind: 'Z14V', k02, f302: later, requested: { ...proof, basis: 'Z13V', value: start }, networkStart: { ...proof, basis: 'network_contract', source: 'contract', value: later } } as const
const producer = { kind: 'producer', operation: 'start', mandate: proof } as const
const dates = { kind: 'switch', k02, dates: [start, later], guidePassed: true } as const
const check = (c: ApplicationCase) => reviewApplication(scope, c)

it('R03 Sak.S07 preserves the earlier F302, subtype, verification and original KQ7', () => {
  expect(check({ ...sharing, f302: tooEarly })).toMatchObject({ status: 'investigate', rule: 'Sak.S07', question: 'earlier_start',
    f302: tooEarly, subtype: 'S19', verification: 'case-1', deadline: { rule: 'KQ7', due: '2027-04-04T08:30:00.000Z' }, externalCode: null })
  expect(check({ ...sharing, f302: later }).status).toBe('continue_checks')
  // SV.10: en start före i dag räcker inte. Nätavtalets start flyttar gränsen.
  expect(check(sharing).status).toBe('continue_checks')
  expect(check({ ...sharing, networkStart: '2027-04-01' }).status).toBe('continue_checks')
  expect(check({ ...sharing, networkStart: '2027-04-02' })).toMatchObject({ status: 'investigate', question: 'earlier_start' })
})
// R14, SV.10: energy sharing never starts before 1 January 2027, on either side of the
// three-year VH boundary. From that day the start can proceed to further checks.
it.each([
  ['202404032345', 'investigate'],
  ['202404040000', 'investigate'],
  ['202612312345', 'investigate'],
  ['202701010000', 'continue_checks'],
  ['202704032345', 'continue_checks'],
  ['202704040000', 'continue_checks'],
] as const)('nya_prov R14 Sak.S07 reviews Z13S F302 %s without importing the VH limit', (f302, status) => {
  const request = Object.freeze({ ...sharing, f302 })
  expect(check(request)).toMatchObject({
    rule: 'Sak.S07', question: 'earlier_start', status, f302, subtype: 'S19', verification: 'case-1',
    deadline: { rule: 'KQ7', due: '2027-04-04T08:30:00.000Z' }, route: null, externalCode: null,
  })
})
it.each([{ day: '2027-03-31' }, { role: 'DDQ' }, { subtype: 'S17' }, { quarter: false },
  { purpose: 'other' }, { edition: 'P26' }, { verification: '' }, { f302: '202704310000' }])('S19 does not borrow conditions %j', patch => {
  expect(check({ ...sharing, f302: later, ...patch }).status).toBe('investigate')
})
it('D26 before April the sharing request is S17 in P26, and only then', () => {
  const s17 = { ...sharing, day: '2027-03-31', subtype: 'S17', edition: 'P26', f302: '202702010000' }
  expect(check(s17)).toMatchObject({ status: 'continue_checks', question: 'earlier_start', subtype: 'S17' })
  expect(check({ ...s17, f302: tooEarly })).toMatchObject({ status: 'investigate', question: 'earlier_start' })
  for (const patch of [{ day: '2027-04-01' }, { edition: 'P27' }, { subtype: 'S18' }, { subtype: 'S19' }]) {
    expect(check({ ...s17, ...patch })).toMatchObject({ status: 'investigate', question: 'sharing_basis' })
  }
})
it('SV.10 the three-year limit applies once it passes 1 January 2027', () => {
  const later = { ...sharing, day: '2030-06-01' }
  expect(check({ ...later, f302: '202706010000' }).status).toBe('continue_checks')
  expect(check({ ...later, f302: '202705310000' })).toMatchObject({ status: 'investigate', question: 'earlier_start' })
})
it('R15 T.05 accepts explained deviation only for F302 and leaves F321 for separate checks', () => {
  expect(check(reply)).toMatchObject({ status: 'continue_checks', question: 'network_start', separate: 'F321', externalCode: null })
  expect(check({ ...reply, networkStart: null }).status).toBe('investigate')
  expect(check({ ...reply, f302: start, networkStart: null }).status).toBe('continue_checks')
  expect(check({ ...reply, f302: '202703310000', networkStart: { ...proof, basis: 'network_contract', source: 'contract', value: '202703310000' } }).status).toBe('investigate')
})
it.each(Object.keys(scope))('T.05 rejects evidence from another %s', key => {
  const other = { ...scope, [key]: 'other' }
  for (const name of ['requested', 'networkStart'] as const) {
    expect(check({ ...reply, [name]: { ...reply[name], scope: other } })).toMatchObject({ status: 'investigate', externalCode: null })
  }
})
it.each(['start', 'end'] as const)('R09 B.Q20 power of attorney alone grants no DGI process on %s', operation => {
  expect(check({ ...producer, operation })).toMatchObject({ status: 'investigate', watch: operation, rule: 'B.Q20',
    question: 'producer_process', externalCode: null, route: null })
  expect(check({ ...producer, operation, dgi: proof }).status).toBe('investigate')
  expect(check({ ...producer, operation, dgi: { ...proof, basis: 'dgi_registration', source: 'registration' } }).status).toBe('continue_checks')
  expect(check({ ...producer, operation, dgi: { ...proof, basis: 'dgi_registration', source: 'registration', scope: { ...scope, point: 'wrong' } } }).status).toBe('investigate')
})
it('R18 T.08 multiple dates always hold only the date question under the original KQ9', () => {
  for (const order of [dates.dates, [...dates.dates].reverse()]) {
    expect(check({ ...dates, dates: order })).toMatchObject({ status: 'investigate', question: 'switch_date',
      dates: order, owner: 'metering', deadline: { rule: 'KQ9', due: '2027-04-04T08:30:00.000Z' }, externalCode: null })
  }
  expect(check({ ...dates, dates: [start] }).status).toBe('continue_checks')
  expect(check({ ...dates, dates: [], guidePassed: false })).toMatchObject({ status: 'investigate', deadline: null })
})
it('cannot infer an anchor or let an invalid date resolve the ambiguity', () => {
  expect(check({ ...dates, dates: ['202702300000'] }).status).toBe('investigate')
  expect(check({ ...dates, dates: [start], k02: '2027-04-04T10:00:00' })).toMatchObject({ status: 'investigate', deadline: null })
})
it('a second copy or unverified registration is insufficient', () => {
  for (const patch of [{ source: ' original ' }, { verified: false }, { basis: 'producer_mandate' }]) {
    const dgi = { ...proof, basis: 'dgi_registration', source: 'registration', ...patch }
    expect(check({ ...producer, dgi }).status).toBe('investigate')
  }
})
it('the later F302 needs network contract evidence, not the echoed request', () => {
  const networkStart = { ...reply.requested, value: later }
  expect(check({ ...reply, networkStart }).status).toBe('investigate')
})

it.each([
  ['2027-04-04T08:00:00.123456Z', '2027-04-04T08:30:00.123456Z'],
  ['2027-04-04T01:45:59.9999+02:00', '2027-04-04T00:15:59.9999Z'],
  ['2027-04-04T07:45:00.00001-01:00', '2027-04-04T09:15:00.00001Z'],
  ['2027-04-04T10:00:00.100+02:00', '2027-04-04T08:30:00.100Z'],
])('R03/R14/R15/R18 retain K02 precision for KQ7 and KQ9 at %s', (anchor, due) => {
  for (const original of [sharing, reply]) {
    expect(check({ ...original, k02: anchor }).deadline).toEqual({ rule: 'KQ7', due })
  }
  expect(check({ ...dates, k02: anchor })).toMatchObject({
    status: 'investigate', question: 'switch_date', deadline: { rule: 'KQ9', due }, externalCode: null,
  })
})

it.each(['2027-04-04T08:00:00.1234567Z', '2027-04-04T08:00:00.123456'])(
  'rejects invalid K02 precision or missing zone at %s', anchor => {
    for (const original of [sharing, reply, dates]) {
      expect(check({ ...original, k02: anchor })).toMatchObject({ status: 'investigate', deadline: null })
    }
  },
)
