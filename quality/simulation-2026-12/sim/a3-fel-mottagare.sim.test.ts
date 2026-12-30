import { it } from 'vitest'
import { z04 } from './motpart'
import { nyttBolag, gemensamBrevlada, hamtaGemensam, posta, motpartensBrev, kortUt, kontrollsvar, fall, dagar, rader, olosta, lit } from './miljo'
it('AT-07', async () => { const s = fall('AT-07'), start = dagar(20); await s.kor(async () => { const b = await nyttBolag({ requestedStartDate: start }), delad = gemensamBrevlada(b)
  for (const [namn, rad] of [['utan radbrytningar', false], ['med radbrytningar', true]] as const) { const okand = '39999'
    const m = z04({ p: { fran: b.receiver, till: b.sender, app: '23-DDQ-PRODAT', juridiskTill: okand }, anl: b.external, li: 'LIOKAND1', omrade: 'TES', kund: { id: b.customerIdentity.id }, start, brp: b.brpEdielId })
    const ra = rad ? m.ra : m.ra.replace(/\r\n/g, ''), n = (await motpartensBrev(b.sender)).length; await posta({ ...b, inbox: delad }, ra); await hamtaGemensam(delad, b.actorUserId); const svar = (await motpartensBrev(b.sender)).slice(n)
    s.bevis[namn] = { svar: kortUt(svar), olosta: olosta(`inbound_email_message_id=(SELECT id FROM public.inbound_email_messages WHERE mailbox_id='${delad.mailboxId}' ORDER BY created_at DESC LIMIT 1)`),
      handelser: rader(`SELECT left(e.message,200) m FROM public.ediel_message_events e JOIN public.ediel_messages m ON m.id=e.ediel_message_id WHERE m.raw_payload LIKE ${lit('%' + m.ref + '%')} AND m.direction='inbound' ORDER BY e.created_at`) }
    s.lika(`${namn}: CONTRL 1`, kontrollsvar(svar).filter(x => x[0] === 'CONTRL'), [['CONTRL', '1']]); s.lika(`${namn}: negativt APERAK 42 fält 208`, kontrollsvar(svar).filter(x => x[0] === 'APERAK').map(x => [x[2], x[3]?.split('/')[0]]), [['42', '208']])
    s.lika(`${namn}: obunden handläggningspost`, (s.bevis[namn] as { olosta: { company_id: unknown }[] }).olosta.map(x => x.company_id), [null]) }
  s.lika('ingen effekt i bolaget', rader(`SELECT 1 FROM public.customer_supply_periods WHERE company_id=${lit(b.companyId)}`), [])
}) })
