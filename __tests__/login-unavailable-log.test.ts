import { AuthRetryableFetchError } from '@supabase/supabase-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ signIn: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Error(decodeURIComponent(url)) } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { signInWithPassword: io.signIn } }) }))
vi.mock('@/lib/auth/postLoginDestination', () => ({ decidePostLoginPath: vi.fn(), userHasStaffAccess: vi.fn() }))
import { loginAction } from '@/app/login/actions'
import { LOGIN_INVALID_CREDENTIALS_MESSAGE, LOGIN_TEMPORARILY_UNAVAILABLE_MESSAGE } from '@/lib/auth/loginError'

const secrets = 'kund@example.invalid Hemligt-123 https://auth.example.invalid/token?apikey=NYCKEL eyJhbGciOi.TOKEN.x'
const login = () => { const form = new FormData(); form.set('email', 'kund@example.invalid'); form.set('password', 'Hemligt-123'); return loginAction(form) }
let log: ReturnType<typeof vi.spyOn>
beforeEach(() => { io.signIn.mockReset(); log = vi.spyOn(console, 'error').mockImplementation(() => undefined) })
afterEach(() => vi.restoreAllMocks())

it.each([
  ['nätet svarar inte', () => io.signIn.mockRejectedValue(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED', message: secrets } })),
    { errorName: 'TypeError', networkCode: 'ECONNREFUSED', networkFailure: true, status: null }],
  ['Supabase rapporterar nätfel', () => io.signIn.mockResolvedValue({ data: {}, error: new AuthRetryableFetchError(secrets, 0) }),
    { errorName: 'AuthRetryableFetchError', networkFailure: true, status: 0 }],
  ['tjänsten svarar med fel', () => io.signIn.mockResolvedValue({ data: {}, error: { name: 'AuthApiError', code: 'unexpected_failure', status: 500, message: secrets } }),
    { errorName: 'AuthApiError', code: 'unexpected_failure', networkFailure: false, status: 500 }],
  ['felets fält innehåller personuppgifter', () => io.signIn.mockRejectedValue({ name: secrets, code: 'kund@example.invalid', status: secrets, message: secrets }),
    { errorName: null, code: null, networkFailure: false, status: null }],
] as const)('%s: loggen säger varför utan personuppgifter och användaren får samma text', async (_, arrange, expected) => {
  arrange()
  await expect(login()).rejects.toThrow(LOGIN_TEMPORARILY_UNAVAILABLE_MESSAGE)
  expect(log).toHaveBeenCalledOnce()
  expect(log.mock.calls[0][1]).toMatchObject(expected)
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/example\.invalid|Hemligt|NYCKEL|TOKEN|https?:/)
})
it('fel lösenord loggas inte som driftfel', async () => {
  io.signIn.mockResolvedValue({ data: {}, error: { code: 'invalid_credentials', status: 400, message: secrets } })
  await expect(login()).rejects.toThrow(LOGIN_INVALID_CREDENTIALS_MESSAGE)
  expect(log).not.toHaveBeenCalled()
})
