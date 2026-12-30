// Startläge: ett sänt Z03 med startdag som redan har passerat (sänds direkt, eftersom utkorgen stoppar sådana). Resten går vanliga vägen.
import { prepareAndQueueEdielZ03 } from '@/lib/ediel/flows/prodatSwitch'
import { sendEdielMessageViaSmtp } from '@/lib/ediel/transport'
import { advanceSupplyMarketDeadlines } from '@/lib/ediel/flows/supplyMarketTransition'
import { z04, z05, e66, contrl, aperakProdat } from './motpart'
import { nyttBolag, posta, sandOchSvara, motpartensBrev, perioder, rader, lit, type Bolag } from './miljo'
export type Leverans = Awaited<ReturnType<typeof leverans>>
export const midnatt = (d: string) => new Date(`${d}T00:00:00+01:00`) // normaltid; under sommartid är svensk midnatt kl. 22.00Z
export const pr = (b: Bolag) => ({ fran: b.receiver, till: b.sender, app: '23-DDQ-PRODAT' })
export async function leverans(start: string, o: object = {}) {
  const b = await nyttBolag({ requestedStartDate: start, ...o })
  const m = await prepareAndQueueEdielZ03({ actorUserId: b.actorUserId, switchRequestId: b.switchId, communicationRouteId: b.routeId, environment: 'test' })
  await sendEdielMessageViaSmtp(m, { actorUserId: b.actorUserId, smtpMimeMode: 'nodemailer-attachment' })
  const z03 = (await motpartensBrev(b.sender)).at(-1)!, li = z03.seg('RFF').find(x => x[1][0] === 'LI')![1][1]
  await posta(b, contrl(z03).ra); await posta(b, aperakProdat(z03).ra)
  const bekraftelse = z04({ p: pr(b), anl: b.external, li, omrade: 'TES', kund: { id: b.customerIdentity.id }, start, brp: b.brpEdielId })
  const svar1 = await sandOchSvara(b, bekraftelse.ra)
  await advanceSupplyMarketDeadlines({ actorUserId: b.actorUserId, companyId: b.companyId, limit: 10 })
  if (!perioder(b.companyId).length) throw Error('leveransen startade inte: ' + JSON.stringify(svar1.utkorg.results))
  return { ...b, z03, li, bekraftelse }
}
export const slut = (b: Leverans, dag: string) => z05({ p: pr(b), anl: b.external, li: 'NAT' + Date.now(), omrade: 'TES', kund: { id: b.customerIdentity.id }, slut: dag, brp: b.brpEdielId })
export const dygn = (b: Bolag, dag: string, o: Partial<Parameters<typeof e66>[0]> = {}) => { const s = midnatt(dag); return e66({ p: { fran: b.receiver, till: b.sender, app: '23-DDQ-E66-T' }, roll: 'DDQ', anl: b.external, omrade: 'TES', period: { start: s, slut: new Date(s.getTime() + 864e5) }, varden: () => '0.25', ...o }) }
export const varden = (c: string, extra = '') => rader<Record<string, unknown>[]>(`SELECT count(*) antal,min(period_start) forsta,max(period_end) sista,sum(value) summa FROM public.metering_values WHERE company_id=${lit(c)} ${extra}`)[0]
export const handelser = (c: string, kod: string) => rader(`SELECT e.event_type,left(e.message,260) m,left(e.payload->>'reason',200) r FROM public.ediel_message_events e JOIN public.ediel_messages m ON m.id=e.ediel_message_id WHERE m.company_id=${lit(c)} AND m.message_code=${lit(kod)} AND m.direction='inbound' ORDER BY e.created_at`)
