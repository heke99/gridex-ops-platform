// r4456: TR.12, TR.15, NY.53
import { expect, it } from 'vitest'
import { isSmtpConnectFailure, isSmtpDeliveryUncertain, SmtpUnsentError } from '@/lib/ediel/transport/smtpOutcome'
import { smtpErrorEvidence } from '@/lib/ediel/transport/smtpEvidence'
import { isTemporaryFault } from '@/lib/ediel/transport/temporaryFault'

const coded = (code: string, extra: object = {}) => Object.assign(new Error('prov'), { code, ...extra })

it.each([
  ['databasens tidsgräns', { code: '57014', message: 'timeout' }], ['databasen startar om', { code: '57P01', message: 'x' }], ['låskrock', { code: '40P01', message: 'x' }],
  ['databasen kan inte nås', { code: 'PGRST001', message: 'x' }], ['nätet', new TypeError('fetch failed')], ['nätets orsak', new Error('x', { cause: coded('UND_ERR_SOCKET') })],
  ['arkivet svarar 502', { name: 'StorageApiError', message: 'x', status: 502 }], ['tidsgräns', new DOMException('x', 'TimeoutError')], ['för många anrop', { status: 429 }],
])('%s är tillfälligt', (_name, error) => expect(isTemporaryFault(error)).toBe(true))

it.each([
  ['fel innehåll', new Error('ediel_transport_binding_invalid')], ['nekad behörighet', { code: '42501', message: 'x' }], ['saknad rutt', new Error('ediel_ack_route_profile_basis_required')],
  ['regelbrott', { code: '23514', message: 'x' }], ['text som liknar en kod', new Error('Kund 503 saknas')], ['saknad fil', { status: 404 }], ['ingenting', null],
])('%s är varaktigt', (_name, error) => expect(isTemporaryFault(error)).toBe(false))

it('en anslutning som aldrig blev klar är osänd, ett avbrott därefter är osäkert', () => {
  const refused = new SmtpUnsentError('before_implicit_tls', coded('ECONNREFUSED', { syscall: 'connect' }))
  expect(isSmtpDeliveryUncertain(refused)).toBe(false)
  expect(smtpErrorEvidence(refused).error).toMatchObject({ phase: 'before_implicit_tls', code: 'ECONNREFUSED', response: null, responseCode: null, command: null })
  expect(isSmtpConnectFailure(coded('ESOCKET', { syscall: 'connect', command: 'CONN' }))).toBe(true)
  expect(isSmtpConnectFailure(coded('EDNS', { command: 'CONN' }))).toBe(true)
  for (const later of [coded('ECONNRESET', { syscall: 'read', command: 'DATA' }), coded('ETIMEDOUT', { command: 'CONN' }), coded('EENVELOPE', { responseCode: 450 })]) expect(isSmtpConnectFailure(later)).toBe(false)
})
