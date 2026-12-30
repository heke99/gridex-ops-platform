// Användaren i A är vanlig bolagsadministratör, inte plattformsadministratör. Riktig inloggning. Sidorna och API-vägarna är systemets egna.
import { it } from 'vitest'
import { NextRequest } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { loggaIn } from './inlogg'
import { fall, rader, lit, sql } from './miljo'
type Id = { c: string; m: string; s: string; mp: string; anl: string; kund: string; u: string }
const forsok = async (fn: () => Promise<unknown>) => { try { const r = await fn(); return r instanceof Response ? r.status : r ? 'visas' : 'tomt' } catch (e) { const x = e as { digest?: string; message?: string }; return (x.digest ?? x.message ?? String(e)).slice(0, 140) } }
it('AT-45', async () => { const t = fall('AT-45'); await t.kor(async () => {
  const [a, b] = rader<Id[]>(`SELECT p.company_id c,(SELECT id FROM public.ediel_messages m WHERE m.company_id=p.company_id AND m.message_code='Z03' LIMIT 1) m,(SELECT id FROM public.supplier_switch_requests s WHERE s.company_id=p.company_id LIMIT 1) s,p.metering_point_id mp,(SELECT metering_point_id FROM public.metering_points q WHERE q.id=p.metering_point_id) anl,p.customer_id kund,
    (SELECT k.user_id FROM public.company_memberships k WHERE k.company_id=p.company_id AND k.role_key='company_admin' AND NOT EXISTS(SELECT FROM public.admin_users u WHERE u.user_id=k.user_id AND u.is_active) LIMIT 1) u
    FROM public.customer_supply_periods p WHERE EXISTS(SELECT FROM public.metering_values v WHERE v.company_id=p.company_id) ORDER BY p.created_at LIMIT 2`)
  // Startläge: bolagets egen handläggare med vanliga bolagsbehörigheter. Plattformsrollen tas bort så att användaren bara hör till A.
  a.u = rader<{ u: string }[]>(`SELECT user_id u FROM public.user_permissions WHERE company_id=${lit(a.c)} LIMIT 1`)[0].u
  sql(`UPDATE public.admin_users SET is_active=false WHERE user_id=${lit(a.u)}`)
  sql(`INSERT INTO public.role_permissions(role_id,permission_id) SELECT r.role_id,p.id FROM public.user_roles r CROSS JOIN public.permissions p WHERE r.user_id=${lit(a.u)} AND r.company_id=${lit(a.c)} AND p.key IN('admin.access','communication.read','communication.write','customers.read','metering.read','metering_points.read','operations.read','switching.read','masterdata.read','sites.read','contracts.read') AND NOT EXISTS(SELECT FROM public.role_permissions x WHERE x.role_id=r.role_id AND x.permission_id=p.id)`)
  t.bevis.bolag = [a.c, b.c]; const kaka = await loggaIn(a.u, a.c); const req = (p: string) => new NextRequest('http://127.0.0.1:3000' + p, { headers: { cookie: kaka } })
  const kopia = await import('@/app/api/ediel/messages/[messageId]/transport-copy/route'), rapport = await import('@/app/api/ediel/messages/[messageId]/delivery-reports/route')
  const medd = (await import('@/app/admin/ediel/messages/[id]/page')).default as (x: object) => Promise<unknown>, byte = (await import('@/app/admin/operations/switches/[id]/page')).default as (x: object) => Promise<unknown>, kund = (await import('@/app/admin/customers/[id]/page')).default as (x: object) => Promise<unknown>
  const prova = async (i: Id) => ({ 'API sänd kopia': await forsok(() => kopia.GET(req(`/api/ediel/messages/${i.m}/transport-copy`), { params: Promise.resolve({ messageId: i.m }) } as never)), 'API leveransrapport': await forsok(() => rapport.GET(req(`/api/ediel/messages/${i.m}/delivery-reports`), { params: Promise.resolve({ messageId: i.m }) } as never)),
    'sida meddelande': await forsok(() => medd({ params: Promise.resolve({ id: i.m }), searchParams: Promise.resolve({}) })), 'sida bytesärende': await forsok(() => byte({ params: Promise.resolve({ id: i.s }), searchParams: Promise.resolve({}) })), 'sida kund': await forsok(() => kund({ params: Promise.resolve({ id: i.kund }), searchParams: Promise.resolve({}) })) })
  const eget = await prova(a), annat = await prova(b); t.bevis.eget = eget; t.bevis.annat = annat
  // Meddelandesidan är bara för plattformens admin: alla id i bolaget leder till företagsinställningar utan innehåll.
  const vidare = (v: unknown) => /NEXT_REDIRECT.*company-settings/.test(String(v))
  for (const [k, v] of Object.entries(eget)) if (k !== 'sida meddelande') t.sant(k + ' med eget id fungerar', v === 200 || v === 'visas', 'visas', v)
  for (const [k, v] of Object.entries(annat)) t.sant(k + ' med B:s id', v === 403 || v === 404 || (k === 'sida meddelande' && vidare(v)) || /404|NOT_FOUND|403|FORBIDDEN|hittades inte|saknas/i.test(String(v)), '403, 404 eller omledning utan innehåll', v)
  const { data: s } = await (async () => { const k = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } }); const e = rader<{ email: string }[]>(`SELECT email FROM auth.users WHERE id=${lit(a.u)}`)[0].email; await k.auth.signInWithPassword({ email: e, password: 'Sim-' + a.u }); return { data: k } })()
  for (const [tab, kol, av, bv] of [['ediel_messages', 'id', a.m, b.m], ['supplier_switch_requests', 'id', a.s, b.s], ['metering_points', 'id', a.mp, b.mp], ['customers', 'id', a.kund, b.kund], ['metering_values', 'company_id', a.c, b.c], ['customer_supply_periods', 'company_id', a.c, b.c]] as const) {
    const l = async (v: string) => { const r = await s.from(tab).select('*').eq(kol, v).limit(3); return r.error ? r.error.code : r.data.length }
    const e = await l(av), f = await l(bv); (t.bevis.data ??= {} as never) as object; Object.assign(t.bevis.data as object, { [tab]: { eget: e, annat: f } }); t.sant('datatabell ' + tab + ' med B:s id', f === 0 || typeof f === 'string', '0 rader', f) }
}) }, 200_000)
