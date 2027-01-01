// Startläge: ett sänt Z03 med startdag som redan har passerat (sänds direkt, eftersom utkorgen stoppar sådana). Resten går vanliga vägen.
import { prepareAndQueueEdielZ03 } from '@/lib/ediel/flows/prodatSwitch'
import { sendEdielMessageViaSmtp } from '@/lib/ediel/transport'
import { advanceSupplyMarketDeadlines } from '@/lib/ediel/flows/supplyMarketTransition'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { X509Certificate } from 'node:crypto'
import { importActorRegistryXml } from '@/lib/actor-registry/importActorRegistry'
import { verifyElRegistryActor } from '@/lib/actor-registry/registryMarketSource'
import { z04, z05, e66, contrl, aperakProdat } from './motpart'
import { nyttBolag, posta, sandOchSvara, motpartensBrev, perioder, rader, lit, sql, MOTPART, hamta, tom, type Bolag } from './miljo'
export type Leverans = Awaited<ReturnType<typeof leverans>>
export const midnatt = (d: string) => new Date(`${d}T00:00:00+01:00`) // normaltid; under sommartid är svensk midnatt kl. 22.00Z
export const pr = (b: Bolag) => ({ fran: b.receiver, till: b.sender, app: '23-DDQ-PRODAT' })
/** Startläge: nätägaren finns i aktörsregistret (systemets egen inläsning och godkännande) med ett eget påhittat provcertifikat. */
export async function register(b: { actorUserId: string; companyId: string; gridId: string; receiver: string }, appar = ['23-DDQ-E66-T']) {
  const [a] = rader<{ id: string; name: string }[]>(`SELECT a.id,a.name FROM public.platform_market_actors a JOIN public.platform_actor_identifiers i ON i.actor_id=a.id WHERE i.identifier_type='EdielId' AND i.identifier_value=${lit(b.receiver)}`)
  const bas = '5590' + b.receiver, l = [...bas].reduce((s, c, i) => { const n = +c * (i % 2 ? 1 : 2); return s + (n > 9 ? n - 9 : n) }, 0)
  const xml = `<Market Code="EL" Country="SE"><Company><Name>${a.name}</Name><Key Type="EdielId">${b.receiver}</Key><Key Type="OrgNo">${bas}${(10 - l % 10) % 10}</Key><Role>DSO</Role>${appar.map(x => `<EDIFACTDetails Type="${x.includes('PRODAT') ? 'PRODAT' : 'UTILTS'}"><Environment>${x.endsWith('!') ? 'production' : 'test'}</Environment><ApplicationReference>${x.replace('!', '')}</ApplicationReference><PartyId>${b.receiver}</PartyId><InterchangePartyId>${b.receiver}</InterchangePartyId><CommunicationAddress Type="SMTP">${MOTPART}</CommunicationAddress></EDIFACTDetails>`).join('')}</Company></Market>`
  sql(`INSERT INTO public.admin_users(user_id,role,is_active) SELECT ${lit(b.actorUserId)},'platform_admin',true WHERE NOT EXISTS(SELECT FROM public.admin_users WHERE user_id=${lit(b.actorUserId)})`)
  const r = await importActorRegistryXml({ xml, uploadedBy: b.actorUserId, sourceFilename: 'pahittat-register.xml' }) as unknown as { routeIds: string[] }
  for (const routeId of r.routeIds) await verifyElRegistryActor({ actorUserId: b.actorUserId, actorId: a.id, routeId })
  if (appar.some(x => x.endsWith('!'))) return
  const d = mkdtempSync('/tmp/sim-home/cert-')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '365', '-subj', `/CN=PAHITTAT ${b.receiver}`, '-keyout', d + '/k', '-out', d + '/c'], { stdio: 'ignore' })
  const pem = readFileSync(d + '/c', 'utf8')
  sql(`INSERT INTO public.platform_actor_certificates(actor_id,environment,purpose,status,fingerprint_sha256,ediel_id,valid_from,valid_to,raw_certificate_pem) VALUES(${lit(a.id)},'test','signing','valid',${lit(new X509Certificate(pem).fingerprint256.replaceAll(':', ''))},${lit(b.receiver)},now()-interval '1 day','2027-12-01',${lit(pem)})`)
}
export async function leverans(start: string, o: object = {}) {
  const b = await nyttBolag({ requestedStartDate: start, ...o })
  const g = globalThis as { simStartlage?: boolean }; g.simStartlage = true
  const m = await prepareAndQueueEdielZ03({ actorUserId: b.actorUserId, switchRequestId: b.switchId, communicationRouteId: b.routeId, environment: 'test' }).finally(() => { g.simStartlage = false })
  await sendEdielMessageViaSmtp(m, { actorUserId: b.actorUserId, smtpMimeMode: 'nodemailer-attachment' })
  const z03 = (await motpartensBrev(b.sender)).at(-1)!, li = z03.seg('RFF').find(x => x[1][0] === 'LI')![1][1]
  await posta(b, contrl(z03).ra); await posta(b, aperakProdat(z03).ra)
  const bekraftelse = z04({ p: pr(b), anl: b.external, li, omrade: 'TES', kund: { id: b.customerIdentity.id }, start, brp: b.brpEdielId })
  const svar1 = await sandOchSvara(b, bekraftelse.ra)
  await advanceSupplyMarketDeadlines({ actorUserId: b.actorUserId, companyId: b.companyId, limit: 10 })
  if (!perioder(b.companyId).length) throw Error('leveransen startade inte: ' + JSON.stringify(svar1.utkorg.results))
  if (!(o as { utanRegister?: boolean }).utanRegister) await register(b)
  return { ...b, z03, li, bekraftelse }
}
export const slut = (b: Leverans, dag: string) => z05({ p: pr(b), anl: b.external, li: 'NAT' + Date.now(), omrade: 'TES', kund: { id: b.customerIdentity.id }, slut: dag, brp: b.brpEdielId })
export const dygn = (b: Bolag, dag: string, o: Partial<Parameters<typeof e66>[0]> = {}) => { const s = midnatt(dag); return e66({ p: { fran: b.receiver, till: b.sender, app: '23-DDQ-E66-T' }, roll: 'DDQ', anl: b.external, omrade: 'TES', period: { start: s, slut: new Date(s.getTime() + 864e5) }, varden: () => '0.25', ...o }) }
export const varden = (c: string, extra = '') => rader<Record<string, unknown>[]>(`SELECT count(*) antal,min(period_start) forsta,max(period_end) sista,sum(value_kwh) summa,count(*) FILTER (WHERE is_current) aktuella FROM public.metering_values WHERE company_id=${lit(c)} ${extra}`)[0]
export const handelser = (c: string, kod: string) => rader(`SELECT e.event_type,left(e.message,260) m,left(e.payload->>'reason',200) r FROM public.ediel_message_events e JOIN public.ediel_messages m ON m.id=e.ediel_message_id WHERE m.company_id=${lit(c)} AND m.message_code=${lit(kod)} AND m.direction='inbound' ORDER BY e.created_at`)
/** Upprepar hämtningen som driftens schema gör, tills motparten har fått ett svar utöver CONTRL eller varv är slut. */
export async function tillsSvar(b: { companyId: string; actorUserId: string; inbox: Bolag['inbox']; sender: string }, ra: string, varv = 9) {
  const n = (await motpartensBrev(b.sender)).length, tider: [number, unknown][] = [], t0 = Date.now(); await sandOchSvara(b, ra)
  for (let i = 0; ; i++) { const s = (await motpartensBrev(b.sender)).slice(n); tider.push([Math.round((Date.now() - t0) / 1000), varden(b.companyId).antal]); if (s.some(x => x.typ !== 'CONTRL') || i >= varv) return { svar: s, tider }; await hamta(b); await tom(b) }
}
