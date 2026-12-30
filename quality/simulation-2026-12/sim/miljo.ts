// Kör systemets vanliga vägar: brevlåda -> motor -> kvittens -> utkorg -> brev. Databasgenvägar används bara för startläget.
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { ImapFlow } from 'imapflow'
import nodemailer from 'nodemailer'
import { seedNormalSwitchNativeFixture, nativeSql } from '@/scripts/helpers/billing-normal-switch-native-fixture'
import { seedPollMailbox, lit } from '@/scripts/helpers/natMailFixture'
import { runInboundEdielMailEngine } from '@/lib/inbound-mail/edielMailboxPoller'
import { drainEdielOutbox } from '@/lib/ediel/outbox/drainEdielOutbox'
import { las, normaltid, type Last } from './motpart'
export const sql = nativeSql
export { lit }
export const MOTPART = 'recipient@example.invalid'
export type Bolag = Awaited<ReturnType<typeof nyttBolag>>
let brevladeAdress = ''
export function sandSom(adress: string) {
  brevladeAdress = adress
  Object.assign(process.env, { EDIEL_EMAIL_PROVIDER: 'strato', EDIEL_SMTP_HOST: '127.0.0.1', EDIEL_SMTP_PORT: '3465', EDIEL_SMTP_SECURE: 'true', EDIEL_SMTP_USER: adress, EDIEL_SMTP_FROM: adress,
    EDIEL_SMTP_PASS: 'outpw', EDIEL_SHARED_MAILBOX_ADDRESS: adress, EDIEL_APP_DKIM_ENABLED: 'false', EDIEL_SMTP_REPLY_TO: adress, EMAIL_PROVIDER: 'resend' })
}
/** Ett påhittat elhandelsföretag med signerat avtal och ett bytesärende. Inget är sänt. */
export async function nyttBolag(o: Record<string, unknown> & { requestedStartDate: string }) {
  sandSom('start@example.invalid')
  const f = await seedNormalSwitchNativeFixture({ contractType: 'variable_quarterly', ...o, deferOriginal: true } as never) as Awaited<ReturnType<typeof seedNormalSwitchNativeFixture>>
  const inbox = seedPollMailbox(f.companyId)
  sandSom(inbox.address)
  kvittensvag(f.companyId, f.gridId, f.sender, f.receiver, ['23-DDQ-PRODAT', '23-DDQ-E66-T'], inbox.address)
  return { ...f, inbox }
}
/** En väg till nätägaren för kvittenser, med en profil per Application Reference. */
export function kvittensvag(companyId: string, gridId: string, sender: string, receiver: string, appar: string[], mailbox: string, omfang = 'ediel_ack') {
  const r = randomUUID()
  sql(`INSERT INTO public.communication_routes(id,company_id,route_name,route_scope,grid_owner_id,environment_type,target_system,is_active,target_email) VALUES(${lit(r)},${lit(companyId)},'Kvittenser',${lit(omfang)},${lit(gridId)},'bilateral_test','ediel',true,${lit(MOTPART)});` + appar.map(app => `
   INSERT INTO public.ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,application_reference,is_enabled,is_active,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email)
   VALUES(${lit(randomUUID())},${lit(companyId)},${lit(r)},${lit('Kvittens ' + app)},'test','edifact','edifact',${lit(sender)},${lit(receiver)},${lit(app)},true,true,'unencrypted',${lit(mailbox)},'127.0.0.1',3465,${lit(MOTPART)},${lit(MOTPART)});`).join(''))
}
type Inkorg = { companyId: string; actorUserId: string; inbox: ReturnType<typeof seedPollMailbox> }
/** Motparten sänder ett riktigt brev med SMTP till bolagets brevlåda. */
export async function posta(b: Inkorg, ra: string) {
  const t = nodemailer.createTransport({ host: '127.0.0.1', port: 3465, secure: true, auth: { user: MOTPART, pass: 'x' } })
  await t.sendMail({ from: MOTPART, to: b.inbox.address, subject: 'EDIEL', attachments: [{ filename: 'meddelande.edi', content: Buffer.from(ra, 'latin1'), contentType: 'application/edifact' }], text: '' })
  t.close?.()
}
export async function hamta(b: Inkorg, effekter = true) {
  sandSom(b.inbox.address)
  return runInboundEdielMailEngine({ companyId: b.companyId, environment: 'test', mailboxId: b.inbox.mailboxId, force: true, actorUserId: b.actorUserId, ...(effekter ? { allowTestEnvironmentBusinessEffects: true, resumeDurableE66: true } : {}) })
}
export async function tom(b: Inkorg) { sandSom(b.inbox.address); return drainEdielOutbox({ actorUserId: b.actorUserId, environment: 'test' }) }
export async function sandOchSvara(b: Inkorg, ra: string) { await posta(b, ra); const motor = await hamta(b); const utkorg = await tom(b); return { motor, utkorg } }
/** Alla brev motparten har fått från ett visst Ediel-id, lästa med motpartens egen läsare. */
export async function motpartensBrev(fran: string, till = MOTPART): Promise<Last[]> {
  const c = new ImapFlow({ host: '127.0.0.1', port: 3993, secure: true, auth: { user: till, pass: 'x' }, logger: false })
  await c.connect(); const ut: Last[] = []
  try { const l = await c.getMailboxLock('INBOX'); try { if ((c.mailbox as { exists?: number }).exists) for await (const m of c.fetch('1:*', { uid: true, source: true })) { const e = edifact(m.source!); if (e) { const x = las(e); if (x.unb?.[2]?.[0] === fran) ut.push(x) } } } finally { l.release() } } finally { await c.logout() }
  return ut
}
function edifact(kalla: Buffer): string | null {
  const t = kalla.toString('latin1')
  if (/^UNA|^UNB\+/m.test(t)) return t.slice(t.search(/^UNA|^UNB\+/m)).split(/\r?\n--/)[0]
  for (const m of t.matchAll(/\r?\n\r?\n([A-Za-z0-9+/=\r\n]{40,})/g)) { const d = Buffer.from(m[1].replace(/\s/g, ''), 'base64').toString('latin1'); if (/UNB\+/.test(d)) return d.slice(d.search(/UNA|UNB\+/)) }
  return null
}
export const rader = <T = Record<string, unknown>[]>(q: string) => sql<T>(`SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM (${q}) x`)
export const meddelanden = (c: string) => rader<Record<string, string | null>[]>(`SELECT id,direction,message_family,message_code,status,ack_outcome,external_reference,left(raw_payload,60) ra,created_at FROM public.ediel_messages WHERE company_id=${lit(c)} ORDER BY created_at`)
export const jobb = (c: string) => rader(`SELECT status,left(error_message,300) fel FROM public.inbound_processing_jobs WHERE company_id=${lit(c)} ORDER BY created_at`)
export const uppgifter = (c: string) => rader(`SELECT task_type,priority,status,title,left(description,240) description FROM public.customer_operation_tasks WHERE company_id=${lit(c)} ORDER BY created_at`)
export const kortUt = (l: Last[]) => l.map(m => ({ typ: m.typ, app: m.unb[7]?.[0], ra: m.ra.replace(/[\r\n]+/g, '') }))
/** Ett fall: kontroller med facit och utfall. Provet kastar inte, så att alla kontroller syns. */
export function fall(id: string) {
  const kontroller: { kontroll: string; facit: unknown; utfall: unknown; ok: boolean }[] = [], bevis: Record<string, unknown> = {}
  const spara = (hinder?: string) => { const d = resolve(__dirname, '../bevis'); mkdirSync(d, { recursive: true })
    const resultat = hinder ? 'AVBRUTET' : kontroller.length && kontroller.every(k => k.ok) ? 'ALLA KONTROLLER STÄMMER' : 'AVVIKELSE'
    writeFileSync(resolve(d, `${id}.json`), JSON.stringify({ fall: id, kord: new Date().toISOString(), resultat, hinder, kontroller, bevis }, null, 1) + '\n')
    console.log(`\n### ${id}: ${resultat}${hinder ? ' ' + hinder : ''}\n` + kontroller.map(k => `${k.ok ? 'OK ' : 'FEL'} ${k.kontroll} | facit ${JSON.stringify(k.facit)} | utfall ${JSON.stringify(k.utfall)?.slice(0, 500)}`).join('\n')) }
  return { bevis, spara, lika(kontroll: string, utfall: unknown, facit: unknown) { kontroller.push({ kontroll, facit, utfall, ok: JSON.stringify(utfall) === JSON.stringify(facit) }) },
    sant(kontroll: string, ok: boolean, facit: unknown, utfall: unknown) { kontroller.push({ kontroll, facit, utfall, ok }) },
    async kor(fn: () => Promise<void>) { try { await fn(); spara() } catch (e) { spara(String((e as Error)?.stack ?? JSON.stringify(e)).slice(0, 1500)) } } }
}
export const dagar = (n: number) => { const d = new Date(new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' }) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export { normaltid }
/** Den gemensamma brevlådan som drifthämtningen läser. Kvittensvägarna pekas om till den. */
export function gemensamBrevlada(...bolag: { companyId: string }[]) {
  const i = seedPollMailbox(bolag[0].companyId)
  sql(`UPDATE public.ediel_mailboxes SET company_id=NULL,is_shared_platform_mailbox=true WHERE id=${lit(i.mailboxId)}`)
  for (const b of bolag) sql(`UPDATE public.ediel_route_profiles SET mailbox=${lit(i.address)} WHERE company_id=${lit(b.companyId)} AND mailbox IS NOT NULL`)
  return i
}
export async function hamtaGemensam(inbox: ReturnType<typeof seedPollMailbox>, actorUserId: string) {
  sandSom(inbox.address)
  const motor = await runInboundEdielMailEngine({ environment: 'test', mailboxId: inbox.mailboxId, sharedOnly: true, force: true, actorUserId, allowTestEnvironmentBusinessEffects: true, resumeDurableE66: true })
  return { motor, utkorg: await drainEdielOutbox({ actorUserId, environment: 'test' }) }
}
export const olosta = (medd: string) => rader(`SELECT issue_type,severity,status,company_id,left(reason,500) reason FROM public.ediel_unresolved_items WHERE ${medd} ORDER BY created_at`)
export const kontrollsvar = (l: Last[]) => l.map(m => m.typ === 'CONTRL' ? ['CONTRL', m.seg('UCI')[0][4][0]] : m.typ === 'APERAK' ? ['APERAK', m.seg('BGM')[0].slice(1).map(x => x.join(':')).join('+'), ...m.seg('ERC').map(e => e[1][0]), ...m.seg('FTX').map(f => (f[3]?.[0] ?? '') + (f[4] ? '/' + f[4].join(':') : ''))] : [m.typ, m.seg('BGM')[0]?.[1]?.[0] ?? '', ...m.seg('STS').filter(s => s[1][0] === 'E01').map(s => s.slice(1).map(x => x.join(':')).join('+'))])
export const byten = (c: string) => rader<{ status: string }[]>(`SELECT status FROM public.supplier_switch_requests WHERE company_id=${lit(c)}`)
export const perioder = (c: string) => rader<{ status: string; start_date: string; end_date: string | null }[]>(`SELECT id,status,start_date,end_date,market_start_at,market_end_at FROM public.customer_supply_periods WHERE company_id=${lit(c)}`)
