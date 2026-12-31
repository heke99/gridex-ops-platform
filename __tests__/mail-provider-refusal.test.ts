import { expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('resend', () => ({ Resend: class { emails = { send: io.send } } }))
import { EmailProviderRefusedError, mailRefusal } from '@/lib/email/providers/refusal'
import { ResendEmailProvider } from '@/lib/email/providers/resendProvider'

it.each([
  ['avsändarens domän', 403, 'validation_error', 'The example.invalid domain is not verified.', 'mail_sender_not_approved'],
  ['felaktig avsändare', 422, 'invalid_from_address', 'Invalid from field.', 'mail_sender_not_approved'],
  ['nyckel saknas', 401, 'missing_api_key', 'Missing API key.', 'mail_provider_key_rejected'],
  ['nyckel med för liten rätt', 401, 'restricted_api_key', 'This API key is restricted.', 'mail_provider_key_rejected'],
  ['ogiltig nyckel', 403, 'invalid_api_key', 'API key is invalid', 'mail_provider_key_rejected'],
  ['ogiltig nyckel med annat felnamn', 400, 'validation_error', 'API key is invalid', 'mail_provider_key_rejected'],
  ['mottagarens adress', 422, 'validation_error', 'Invalid `to` field.', 'mail_content_rejected'],
  ['bilagan', 422, 'invalid_attachment', 'Attachment must have content or path.', 'mail_content_rejected'],
])('%s är ett säkert nej', async (_, statusCode, name, message, reason) => {
  vi.stubEnv('RESEND_API_KEY', 'prov'); vi.spyOn(console, 'warn').mockImplementation(() => {})
  io.send.mockResolvedValue({ data: null, error: { statusCode, name, message } })
  const error = await new ResendEmailProvider().sendEmail({ to: 'a@example.invalid', from: 'b@example.invalid', subject: 'x', html: 'x' }).catch(e => e)
  expect(error).toBeInstanceOf(EmailProviderRefusedError)
  expect(error.reason).toBe(reason)
  vi.unstubAllEnvs()
})
it.each([
  ['tidsgräns', { name: 'TimeoutError', message: 'timeout' }],
  ['inget svar', { name: 'application_error', statusCode: null, message: 'Unable to fetch data.' }],
  ['serverfel', { name: 'internal_server_error', statusCode: 500, message: 'x' }],
  ['samma nyckel används redan', { name: 'concurrent_idempotent_requests', statusCode: 409, message: 'x' }],
  ['för många anrop', { name: 'rate_limit_exceeded', statusCode: 429, message: 'x' }],
  ['ett stopp som inte kommer från API:et', { name: 'application_error', statusCode: 403, message: 'x' }],
  ['valideringsfel utan svarskod', { name: 'validation_error', message: 'x' }],
  ['inget fel', null],
])('%s är inget säkert nej', async (_, error) => {
  expect(mailRefusal(error)).toBeNull()
  vi.stubEnv('RESEND_API_KEY', 'prov'); vi.spyOn(console, 'warn').mockImplementation(() => {})
  io.send.mockResolvedValue({ data: null, error })
  await expect(new ResendEmailProvider().sendEmail({ to: 'a@example.invalid', from: 'b@example.invalid', subject: 'x', html: 'x' })).rejects.not.toBeInstanceOf(EmailProviderRefusedError)
  vi.unstubAllEnvs()
})
