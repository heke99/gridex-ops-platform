// Ersätter bara webbläsarens kakburk. Sessionen är en riktig inloggning mot den lokala databasens inloggningstjänst.
import { vi } from 'vitest'
import { createServerClient } from '@supabase/ssr'
type Kaka = { name: string; value: string }
const burk = (globalThis as unknown as { simBurk?: Map<string, string> }).simBurk ??= new Map()
vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => [...burk].map(([name, value]) => ({ name, value })), get: (n: string) => burk.has(n) ? { name: n, value: burk.get(n) } : undefined, set: (n: string, v: string) => { burk.set(n, v) }, has: (n: string) => burk.has(n), delete: (n: string) => burk.delete(n) }),
  headers: async () => new Headers({ 'x-forwarded-for': '192.0.2.10', 'user-agent': 'Provwebblasare' }), draftMode: async () => ({ isEnabled: false }) }))
vi.mock('next/cache', async o => ({ ...await o<object>(), revalidatePath: () => {}, revalidateTag: () => {} }))
// Startläge: en leverans som redan har börjat. Bara när riggen skapar den hoppas datumgränsen för nya byten över.
vi.mock('@/lib/operations/supplierSwitchScheduler', async o => { const m = await o<typeof import('@/lib/operations/supplierSwitchScheduler')>()
  return { ...m, evaluateSupplierSwitchSendWindow: (i: Parameters<typeof m.evaluateSupplierSwitchSendWindow>[0]) => { const r = m.evaluateSupplierSwitchSendWindow(i); return (globalThis as { simStartlage?: boolean }).simStartlage && i.requestedStartDate ? { ...r, windowOpen: true, reason: null } as never : r } } })
export async function loggaIn(userId: string, companyId: string) {
  const { supabaseService } = await import('@/lib/supabase/service')
  const losen = 'Sim-' + userId, u = await supabaseService.auth.admin.updateUserById(userId, { password: losen })
  if (u.error) throw u.error
  burk.clear()
  const k = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { cookies: { getAll: () => [...burk].map(([name, value]) => ({ name, value })), setAll: (l: Kaka[]) => l.forEach(x => burk.set(x.name, x.value)) } })
  const r = await k.auth.signInWithPassword({ email: u.data.user.email!, password: losen })
  if (r.error) throw r.error
  await new Promise(x => setTimeout(x, 50))
  burk.set('gridex_admin_selected_company_id', companyId)
  return [...burk].map(([n, v]) => n + '=' + v).join('; ')
}
