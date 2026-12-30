import { it } from 'vitest'
import { prepareAndQueueEdielZ03 } from '@/lib/ediel/flows/prodatSwitch'
import { z04, contrl, aperakProdat } from './motpart'
import { nyttBolag, gemensamBrevlada, hamtaGemensam, posta, hamta, sandOchSvara, tom, motpartensBrev, meddelanden, kortUt, kontrollsvar, fall, dagar, uppgifter, jobb, olosta, byten, perioder, type Bolag } from './miljo'
export async function sandZ03(b: Bolag) { await prepareAndQueueEdielZ03({ actorUserId: b.actorUserId, switchRequestId: b.switchId, communicationRouteId: b.routeId }); await tom(b)
  const ut = await motpartensBrev(b.sender), z03 = ut[ut.length - 1]; return { z03, li: z03.seg('RFF').find(x => x[1][0] === 'LI')![1][1] } }
const z4 = (b: Bolag, li: string, start: string, extra: object = {}) => z04({ p: { fran: b.receiver, till: b.sender, app: '23-DDQ-PRODAT' }, anl: b.external, li, omrade: 'TES', kund: { id: b.customerIdentity.id }, start, brp: b.brpEdielId, ...extra })
it('N08', async () => { const t = fall('N08'); await t.kor(async () => { const b = await nyttBolag({ requestedStartDate: dagar(20) }), { z03 } = await sandZ03(b)
  await posta(b, contrl(z03).ra); await posta(b, aperakProdat(z03, { ok: false, kod: '42', falt: '227', text: 'Felaktigt Kund-id ' + b.customerIdentity.id }).ra)
  t.bevis.motor = (await hamta(b)).debug.autoProcessErrors; await tom(b)
  t.bevis.efter = { byten: byten(b.companyId), perioder: perioder(b.companyId), uppgifter: uppgifter(b.companyId), jobb: jobb(b.companyId), meddelanden: meddelanden(b.companyId) }
  t.sant('anmälan är avvisad', /reject|failed|declin|avvis/.test(byten(b.companyId)[0].status), 'avvisad', byten(b.companyId)[0].status)
  t.lika('ingen leveransperiod', perioder(b.companyId).length, 0)
  const u = uppgifter(b.companyId) as { title: string; description: string }[]; t.sant('ärende med orsaken', u.some(x => /227|Kund-id|kund/i.test(x.title + x.description)), 'uppgift som nämner felet', u)
  const fore = (await motpartensBrev(b.sender)).length; let fel = ''
  try { await prepareAndQueueEdielZ03({ actorUserId: b.actorUserId, switchRequestId: b.switchId, communicationRouteId: b.routeId, forceRegenerate: true }); await tom(b) } catch (e) { fel = String((e as Error).message) }
  const nytt = (await motpartensBrev(b.sender)).slice(fore); t.bevis.nytt = { fel, brev: kortUt(nytt) }
  t.sant('nytt Z03 har nytt BGM-id', nytt.length === 1 && nytt[0].seg('BGM')[0][2][0] !== z03.seg('BGM')[0][2][0], 'ett nytt Z03 med annat id', { antal: nytt.length, fel })
}) })
it('AT-01b', async () => { const t = fall('AT-01b'); await t.kor(async () => { const start = dagar(20), b = await nyttBolag({ requestedStartDate: start }), { li } = await sandZ03(b), n = (await motpartensBrev(b.sender)).length
  const m = z4(b, li, start, { register: false }); t.bevis.z04 = m.ra; await sandOchSvara(b, m.ra); const s = (await motpartensBrev(b.sender)).slice(n); t.bevis.svar = kortUt(s)
  t.lika('svar på Z04 utan fält 214, 218 och 259', kontrollsvar(s).map(x => x.slice(0, 3)), [['CONTRL', '1'], ['APERAK', '++34', '100']]); t.lika('period', perioder(b.companyId).map(x => x.status), ['confirmed_by_grid_owner'])
  t.bevis.efter = { byten: byten(b.companyId), uppgifter: uppgifter(b.companyId) } }) })
it('AT-04b', async () => { const t = fall('AT-04b'), start = dagar(20), b = await nyttBolag({ requestedStartDate: start }), { li } = await sandZ03(b), delad = gemensamBrevlada(b), post = { ...b, inbox: delad }
  await t.kor(async () => { const m = z4(b, li, start); let n = (await motpartensBrev(b.sender)).length
    await posta(post, m.ra); const r1 = await hamtaGemensam(delad, b.actorUserId); const forsta = (await motpartensBrev(b.sender)).slice(n); t.bevis.forsta = { utkorg: r1.utkorg.results, svar: kortUt(forsta) }
    t.lika('första: CONTRL 1 och positivt APERAK', kontrollsvar(forsta).map(x => x.slice(0, 3)), [['CONTRL', '1'], ['APERAK', '++34', '100']])
    n += forsta.length; const f0 = JSON.stringify([byten(b.companyId), perioder(b.companyId)]); await posta(post, m.ra); const r2 = await hamtaGemensam(delad, b.actorUserId), andra = (await motpartensBrev(b.sender)).slice(n)
    t.bevis.andra = { utkorg: r2.utkorg.results, svar: kortUt(andra), olosta: olosta(`inbound_email_message_id IN (SELECT id FROM public.inbound_email_messages WHERE mailbox_id='${delad.mailboxId}')`) }
    t.lika('andra: endast CONTRL 4', kontrollsvar(andra), [['CONTRL', '4']]); t.lika('en affärseffekt', JSON.stringify([byten(b.companyId), perioder(b.companyId)]), f0) })
})
