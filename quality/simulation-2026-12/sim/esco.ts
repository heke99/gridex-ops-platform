// Energitjänstföretag: samma påhittade startläge som i a6, uppdelat i steg.
import { vi } from 'vitest'
import { seedNativeEscoFixture as start, prepareNativeEscoPermissionFixture as begar, resetNativeEscoFixture, nativeEscoExternal } from '@/scripts/fixtures/ediel-service-evidence-native'
import { seedPollMailbox } from '@/scripts/helpers/natMailFixture'
import { contrl, aperakProdat, z14v, e66 } from './motpart'
import { register, midnatt } from './leverans'
import { sandSom, sql, lit, kvittensvag, motpartensBrev, kontrollsvar, rader, sandOchSvara, posta, hamta, tom } from './miljo'
export const DSO = 'dso-native@example.invalid'
export type Esco = Awaited<ReturnType<typeof esco>>
export async function esco(mode: 'V' | 'VH' = 'V', avslut?: { reason: 'B79' | 'B80'; at: string }) {
  resetNativeEscoFixture(); const { default: riktig } = await vi.importActual<{ default: typeof import('nodemailer') }>('nodemailer')
  const s = riktig.createTransport({ host: '127.0.0.1', port: 3465, secure: true, auth: { user: DSO, pass: 'x' } }); nativeEscoExternal.send.mockImplementation((m: object) => s.sendMail(m))
  const f = await start(mode), inbox = seedPollMailbox(f.ids.company); sandSom(inbox.address)
  const b = { companyId: f.ids.company, actorUserId: f.ids.actor, inbox, sender: f.sender, receiver: f.receiver, gridId: f.ids.grid }
  sql(`UPDATE public.communication_routes SET is_active=false WHERE id=${lit(f.ids.ackRoute)};UPDATE public.ediel_route_profiles SET is_active=false,is_enabled=false WHERE id=${lit(f.ids.ackProfile)};UPDATE public.ediel_route_profiles SET mailbox=${lit(inbox.address)},smtp_host='127.0.0.1',smtp_port=3465 WHERE id=${lit(f.ids.routeProfile)}`)
  kvittensvag(b.companyId, b.gridId, f.sender, f.receiver, ['23-DGI-PRODAT', '23-DGI-E66-T'], inbox.address); await register(b as never, ['23-DGI-PRODAT', '23-DGI-E66-T'])
  const perm = avslut ? await begar(f, avslut) : await begar(f), z13 = (await motpartensBrev(f.sender, DSO)).at(-1)!, p = { fran: f.receiver, till: f.sender, app: '23-DGI-PRODAT' }
  await posta(b, contrl(z13).ra); await posta(b, aperakProdat(z13).ra); await new Promise(r => setTimeout(r, 2100))
  const kund = { id: z13.nad('UD') ?? '199001011234' }
  return { f, b, perm, z13, p, kund, z14: (o: object = {}) => z14v({ p, anl: f.point, li: perm.li, omrade: 'TES', kund, fran: '2026-06-01', tillstand: 'T' + b.companyId.slice(0, 8), ...o }),
    varden: (dag: string) => e66({ p: { ...p, app: '23-DGI-E66-T' }, roll: 'DGI', anl: f.point, omrade: 'TES', period: { start: midnatt(dag), slut: new Date(midnatt(dag).getTime() + 864e5) }, varden: () => '0.25' }) }
}
export const kod = (s: Awaited<ReturnType<typeof motpartensBrev>>) => kontrollsvar(s).map(x => (x[0] === 'UTILTS' ? 'ERR ' : x[0] + ' ') + x.slice(x[0] === 'UTILTS' ? 2 : 1).join(' '))
export async function svar(e: Esco, ra: string, antal = 2) { const n = (await motpartensBrev(e.f.sender)).length, r = await sandOchSvara(e.b, ra); let s = (await motpartensBrev(e.f.sender)).slice(n); for (let i = 0; i < 3 && s.length < antal; i++) { await hamta(e.b); await tom(e.b); s = (await motpartensBrev(e.f.sender)).slice(n) } return { s, k: kod(s), fel: r.motor.debug.autoProcessErrors } }
export const tillstand = (c: string) => rader<Record<string, unknown>[]>(`SELECT * FROM public.metering_permissions WHERE company_id=${lit(c)}`)
export const lagrat = (c: string, d: string) => rader<{ n: number }[]>(`SELECT count(*) n FROM public.metering_values WHERE company_id=${lit(c)} AND period_start>=${lit(new Date(Date.parse(d + 'T00:00:00Z') - 36e5).toISOString())} AND period_end<=${lit(d + 'T23:00:00Z')}`)[0].n
