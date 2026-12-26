// r4456: V28-FRIST-06, TF-04, V21-Z08-K05, V25-Z09FG-R03, V30-TID-KÄLLA-01, V30-TID-KÄLLA-02
import { expect, it } from 'vitest'
import { ownSendDeadlinePassed } from '@/lib/ediel/outbox/ownSendDeadline'

const wire = (code: string, reason: string, ...dates: string[]) => `UNA:+.? 'UNB+UNOC:3+1:ZZ+2:ZZ+261222:0800+SEN'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+${code}+DOK+9+AB'LIN+1++735999100000000001:::9'${dates.map(date => `DTM+${date}:203'`).join('')}CCI++Z13'CAV+${reason}'UNT+7+1'UNZ+1+SEN'`
const message = (raw_payload: string, message_family = 'PRODAT') => ({ direction: 'outbound', message_family, message_code: null, raw_payload, created_at: '2026-12-10T09:00:00Z' }) as unknown as Parameters<typeof ownSendDeadlinePassed>[0]
const noon = (day: string) => new Date(`${day}T11:00:00Z`)

it.each([
  ['Z03L minst 14 dagar', 'Z03', 'Z22', '92:202612290000', '2026-12-15', '2026-12-16'],
  ['Z03LK senast inflyttsdagen', 'Z03', 'Z23', '92:202612120000', '2026-12-12', '2026-12-13'],
  ['Z08H senast sista leveransdagen', 'Z08', 'Z25', '93:202612130000', '2026-12-12', '2026-12-13'],
  ['Z09F inte bakåt', 'Z09', 'E64', '157:202612120000', '2026-12-12', '2026-12-13'],
  ['Z09G inte bakåt', 'Z09', 'E32', '157:202612120000', '2026-12-12', '2026-12-13'],
  ['Z09B en hel kalendermånad i förväg', 'Z09', 'Z27', '157:202702010000', '2026-12-31', '2027-01-01'],
  ['Z09D start senast samma dag', 'Z09', 'Z70', '92:202612120000', '2026-12-12', '2026-12-13'],
  ['Z09D slut senast sista avtalsdagen', 'Z09', 'Z70', '93:202612130000', '2026-12-12', '2026-12-13'],
  ['Z13V högst tre år', 'Z13', 'S17', '90:202312120000', '2026-12-12', '2026-12-13'],
  ['Z13VH högst tre år', 'Z13', 'S18', '90:202312120000', '2026-12-12', '2026-12-13'],
])('%s: sista dagen sänds, dagen efter stoppas', (_name, code, reason, date, last, after) => {
  expect(ownSendDeadlinePassed(message(wire(code, reason, date)), noon(last))).toBeNull()
  expect(ownSendDeadlinePassed(message(wire(code, reason, date)), noon(after))).toMatch(/^Sändfristen gick ut .* Gör ett nytt underlag\.$/)
})

it('återtagandet Z03C, svar och andra meddelanden stoppas aldrig här', () => {
  for (const raw of [wire('Z03', 'Z24', '92:202612120000'), wire('Z18', 'S17', '91:202612120000'), wire('Z04', 'Z22', '92:202612120000')]) {
    expect(ownSendDeadlinePassed(message(raw), noon('2027-01-15'))).toBeNull()
  }
  expect(ownSendDeadlinePassed(message(wire('Z09', 'E32', '157:202612120000'), 'APERAK'), noon('2027-01-15'))).toBeNull()
})

it('ett av flera datum räcker, och ett fönster som redan var stängt prövas av sina egna spärrar', () => {
  expect(ownSendDeadlinePassed(message(wire('Z09', 'E32', '157:202701200000', '157:202612120000')), noon('2026-12-14'))).not.toBeNull()
  expect(ownSendDeadlinePassed(message(wire('Z09', 'E32', '157:202612010000')), noon('2026-12-14'))).toBeNull()
})

it('Z09B för en leverans som tillkommit sent eller startar en annan dag har ingen sista dag', () => {
  // Skrivet den 10 december för den 1 januari: anmälan är redan sen och skickas snarast.
  expect(ownSendDeadlinePassed(message(wire('Z09', 'Z27', '157:202701010000')), noon('2026-12-20'))).toBeNull()
  expect(ownSendDeadlinePassed(message(wire('Z09', 'Z27', '157:202702150000')), noon('2027-02-10'))).toBeNull()
})
