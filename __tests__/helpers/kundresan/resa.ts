import { createHash, randomUUID } from 'node:crypto'
import { vi } from 'vitest'
import { startStack, STACK_URL, type JourneyStack } from './stack'

process.env.NEXT_PUBLIC_SUPABASE_URL = STACK_URL
process.env.EMAIL_PROVIDER = 'resend'
process.env.RESEND_API_KEY = 're_kundresan'
process.env.NEXT_PUBLIC_APP_URL = 'https://ops.example.invalid'
process.env.PLATFORM_FALLBACK_FROM_EMAIL = 'plattform@ops.example.invalid'

// De befintliga hjälparna för Ediel skriver utomståendes uppgifter med psql: samma SQL går till resans databas.
let psql: JourneyStack['psql'] | null = null
vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>()
  const execFileSync = (file: string, args: string[], options: { input?: string }) => file === 'psql' ? psql!(options.input ?? '') : actual.execFileSync(file, args, options as never)
  return { ...actual, execFileSync, default: { ...actual, execFileSync } }
})
const cookies = new Map<string, string>()
const later: Array<Promise<unknown>> = []
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined, updateTag: () => undefined, refresh: () => undefined, unstable_noStore: () => undefined, unstable_cache: (run: unknown) => run }))
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => cookies.has(name) ? { name, value: cookies.get(name)! } : undefined,
    getAll: () => [...cookies].map(([name, value]) => ({ name, value })),
    has: (name: string) => cookies.has(name),
    set: (name: string, value: string) => { cookies.set(name, value) },
    delete: (name: string) => { cookies.delete(name) },
  }),
  headers: async () => new Headers({ host: 'ops.example.invalid', 'user-agent': 'kundresan', 'x-forwarded-for': '192.0.2.10', origin: 'https://ops.example.invalid' }),
}))
vi.mock('next/server', async (original) => ({ ...await original<object>(), after: (run: unknown) => { later.push(Promise.resolve().then(() => typeof run === 'function' ? run() : run)) } }))
/** Det servern lagt efter svaret (after). */
export async function afterResponse() { while (later.length) await later.shift() }

export type Mail = { id: string; from: string; to: string[]; subject: string; html: string; text: string; attachments: Array<{ filename: string; content: string }> }
export type Journey = { stack: JourneyStack; mail: Mail[]; actAs: (userId: string, companyId?: string | null) => Promise<void> }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

export async function startJourney(now: string): Promise<Journey> {
  const mail: Mail[] = []
  const domains = new Map<string, string>()
  const stack = await startStack({ now, async external(request) {
    const url = new URL(request.url)
    // Börsens priser, samma svar som elprisetjustnu.se ger för en dag.
    if (url.host === 'www.elprisetjustnu.se') return (await import('@/scripts/helpers/native-spot-provider')).syntheticSpotProvider(url.pathname.replace(/_SE\d\.json$/, '_SE3.json'))
    if (url.host !== 'api.resend.com') return null
    if (url.pathname === '/emails' && request.method === 'POST') {
      const body = await request.json() as Record<string, unknown>
      const sent = { ...body, id: randomUUID(), to: [body.to].flat() } as unknown as Mail
      mail.push(sent)
      return json({ id: sent.id })
    }
    const record = (name: string) => ({ object: 'domain', id: domains.get(name), name, status: 'verified', records: [
      { record: 'SPF', name: 'send', type: 'TXT', value: 'v=spf1 include:amazonses.com ~all', status: 'verified' },
      { record: 'DKIM', name: 'resend._domainkey', type: 'TXT', value: 'p=synthetic', status: 'verified' }] })
    if (url.pathname === '/domains' && request.method === 'POST') { const { name } = await request.json() as { name: string }; domains.set(name, randomUUID()); return json(record(name), 201) }
    if (url.pathname === '/domains') return json({ data: [...domains.keys()].map(record) })
    const id = url.pathname.split('/')[2], name = [...domains].find(([, value]) => value === id)?.[0]
    return name ? json(record(name)) : json({ message: 'not found' }, 404)
  } })
  psql = stack.psql
  return { stack, mail, async actAs(userId, companyId = null) {
    const session = await stack.signIn(userId)
    cookies.clear()
    cookies.set(session.name, session.value)
    if (companyId) cookies.set('gridex_admin_selected_company_id', companyId)
  } }
}

export function form(values: Record<string, unknown>): FormData {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) if (value !== null && value !== undefined) data.set(key, value instanceof Blob ? value : String(value))
  return data
}

/** Kör en serverfunktion som svarar med omdirigering. Ett felsvar i adressen blir ett testfel. */
export async function go(run: Promise<unknown>): Promise<string> {
  try { const value = await run; throw new Error(`ingen omdirigering: ${JSON.stringify(value)}`) } catch (error) {
    const digest = (error as { digest?: string }).digest
    if (!digest?.startsWith('NEXT_REDIRECT')) throw error
    const target = digest.split(';').slice(2, -2).join(';')
    const problem = new URL(target, 'https://ops.example.invalid').searchParams.get('error')
    if (problem) throw new Error(problem)
    return target
  }
}
export const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

/** Den riktiga cron-rutten för kundautomationen, anropad med plattformens hemlighet. */
export async function runCustomerCron() {
  const { NextRequest } = await import('next/server')
  const { GET } = await import('@/app/api/internal/customer-operations/cron/route')
  const response = await GET(new NextRequest('https://ops.example.invalid/api/internal/customer-operations/cron', { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }))
  await afterResponse()
  return await response.json() as { ok: boolean; failed_steps?: unknown[]; result?: Record<string, unknown> }
}
