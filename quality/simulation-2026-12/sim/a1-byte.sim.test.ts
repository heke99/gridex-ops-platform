import { it } from 'vitest'
import { prepareAndQueueEdielZ03 } from '@/lib/ediel/flows/prodatSwitch'
import { startSupplierSwitch } from '@/lib/operations/businessActions/startSupplierSwitch'
import { loggaIn } from './inlogg'
import { z04, contrl, aperakProdat } from './motpart'
import { nyttBolag, sandOchSvara, posta, hamta, jobb, tom, motpartensBrev, meddelanden, kortUt, fall, dagar, rader, uppgifter, lit } from './miljo'
const utkorg = (c: string) => rader(`SELECT status,left(last_error,250) fel FROM public.ediel_outbox WHERE company_id=${lit(c)} ORDER BY created_at`)
it('AT-13', async () => { const t = fall('AT-13'); await t.kor(async () => {
  for (const [namn, start, stopp] of [['13 dagar', dagar(13), true], ['14 dagar', dagar(14), false], ['över 14 månader', '2028-03-15', true]] as const) {
    const b = await nyttBolag({ requestedStartDate: start })
    await loggaIn(b.actorUserId, b.companyId); const val = { actorUserId: b.actorUserId, customerId: b.customerId, switchRequestId: b.switchId }
    let r: Record<string, unknown>; try { r = await startSupplierSwitch(val) as never } catch (e) { r = { ok: false, message: String((e as Error).message) } }
    t.bevis[`starta byte ${namn}`] = { start, ok: r.ok, message: r.message, schedule: (r as { schedule?: unknown }).schedule }
    t.lika(`starta byte, ${namn}: meddelande i kö`, meddelanden(b.companyId).filter(m => m.message_code === 'Z03').length, stopp ? 0 : 1)
    if (stopp) { t.sant(`starta byte, ${namn}: orsak visas`, !!r.message, 'orsak om tiden', r.message)
      const k = await nyttBolag({ requestedStartDate: start }); let fel = ''
      try { await prepareAndQueueEdielZ03({ actorUserId: k.actorUserId, switchRequestId: k.switchId, communicationRouteId: k.routeId }) } catch (e) { fel = String((e as Error).message) }
      t.lika(`knappen Förbered Z03, ${namn}: meddelande i kö`, meddelanden(k.companyId).filter(m => m.message_code === 'Z03').length, 0)
      t.bevis[`knapp ${namn}`] = { fel }
      try { t.bevis[`knapp ${namn} utkorg körd`] = await tom(k) } catch (e) { t.bevis[`knapp ${namn} utkorg fel`] = String(e) }
      t.bevis[`knapp ${namn} efter`] = { utkorg: utkorg(k.companyId), uppgifter: uppgifter(k.companyId), meddelanden: meddelanden(k.companyId) }
      t.lika(`knappen Förbered Z03, ${namn}: brev som lämnade systemet`, (await motpartensBrev(k.sender)).length, 0)
    } else { await tom(b); const ut = await motpartensBrev(b.sender); t.bevis['utsänt'] = kortUt(ut); t.lika('14 dagar: Z03 lämnar systemet', ut.length, 1); t.bevis.utkorg = utkorg(b.companyId) }
  }
}) })

it('AT-14 AT-01 AT-04 AT-19 N02', async () => { const t = fall('AT-14'), n = fall('N02'), a1 = fall('AT-01'), a4 = fall('AT-04'), a19 = fall('AT-19'), start = dagar(20)
  const b = await nyttBolag({ requestedStartDate: start }); let z03: Awaited<ReturnType<typeof motpartensBrev>>[number] | undefined, li = '', svar: ReturnType<typeof z04> | undefined
  await t.kor(async () => {
    await prepareAndQueueEdielZ03({ actorUserId: b.actorUserId, switchRequestId: b.switchId, communicationRouteId: b.routeId })
    t.bevis.korning = await tom(b); t.bevis.utkorg = utkorg(b.companyId)
    const ut = await motpartensBrev(b.sender); t.bevis.brev = kortUt(ut); t.lika('ett brev till nätägaren', ut.length, 1); z03 = ut[0]
    const rff = (q: string) => z03!.seg('RFF').find(x => x[1][0] === q)?.[1][1], cav = (c: string) => { const i = z03!.segment.findIndex(x => x[0][0] === 'CCI' && x[2]?.[0] === c); return z03!.segment[i + 1]?.[1]?.[0] }
    li = rff('LI') ?? ''; const kund = z03.seg('NAD').find(x => x[1][0] === 'UD')
    t.lika('typ och utgåva', z03.seg('UNH')[0][2], ['PRODAT', 'D', '97A', 'UN', 'E2SE6A'])
    t.lika('BGM', [z03.seg('BGM')[0][1], z03.seg('BGM')[0][3], z03.seg('BGM')[0][4]], [['Z03'], ['9'], ['AB']])
    t.lika('normaltid', z03.seg('DTM').find(x => x[1][0] === 'ZZZ')?.[1], ['ZZZ', '1', '805'])
    t.lika('eget och nätföretagets id', [z03.nad('FR'), z03.nad('DO')], [b.sender, b.receiver])
    t.lika('anläggning', z03.seg('LIN')[0][3], [b.external, '', '', '9']); t.lika('startdag kl. 00.00', z03.seg('DTM').find(x => x[1][0] === '92')?.[1], ['92', start.replaceAll('-', '') + '0000', '203'])
    t.lika('orsak Z22', cav('Z13'), 'Z22'); t.sant('mätmetod Z03 eller Z04', ['Z03', 'Z04'].includes(cav('Z04') ?? ''), 'Z03|Z04', cav('Z04'))
    t.sant('ärendereferens', !!li, 'RFF+LI finns', li); t.lika('nätområde', rff('Z05'), 'TES'); t.sant('avtal/fullmakt', !!rff('ANJ'), 'RFF+ANJ finns', rff('ANJ'))
    t.lika('kund: id, namn, gata, ort, postnr, land', kund && [kund[2], kund[4], kund[5], kund[6], kund[8], kund[9]], [[b.customerIdentity.id, 'SE2', '260'], ['Synthetic Own Customer'], ['Testgatan 1'], ['Teststad'], ['123 45'], ['SE']])
    t.lika('balansansvarig', z03.nad('Z02'), b.brpEdielId); t.lika('UNT antal segment', Number(z03.seg('UNT')[0][1][0]), z03.segment.length - 2)
    t.bevis.anm = 'Postnumret 123 45 är startdatans skrivsätt.'; const vy = (await import('@/lib/supabase/service')).supabaseService; t.bevis.arende = (await vy.from('supplier_switch_requests').select('status,requested_start_date').eq('id', b.switchId).single()).data
  })
  await n.kor(async () => { if (!z03) throw Error('inget Z03')
    n.lika('PRODAT: avsändare utan tredje del', z03.unb[2], [b.sender, 'ZZ']); n.lika('PRODAT: mottagare', z03.unb[3], [b.receiver, 'ZZ']); n.lika('PRODAT: teckenuppsättning', z03.unb[1], ['UNOC', '3']); n.lika('PRODAT: referens', z03.unb[7], ['23-DDQ-PRODAT'])
    n.bevis.unb = z03.unb })
  // AT-19: Z04 före APERAK. AT-01: kvittensen på samma Z04.
  const p = { fran: b.receiver, till: b.sender, app: '23-DDQ-PRODAT' }
  svar = z04({ p, anl: b.external, li, omrade: 'TES', kund: { id: b.customerIdentity.id }, start, brp: b.brpEdielId })
  const fore = (await motpartensBrev(b.sender)).length, r1 = await sandOchSvara(b, svar.ra), nya = (await motpartensBrev(b.sender)).slice(fore)
  const perioder = () => rader(`SELECT status,start_date,end_date FROM public.customer_supply_periods WHERE company_id=${lit(b.companyId)}`), arende = () => rader(`SELECT status FROM public.supplier_switch_requests WHERE company_id=${lit(b.companyId)}`)
  await a1.kor(async () => { a1.bevis.z04 = svar!.ra; a1.bevis.motor = r1; a1.bevis.svar = kortUt(nya); a1.bevis.jobb = jobb(b.companyId)
    const c = nya.filter(m => m.typ === 'CONTRL'); a1.lika('antal CONTRL', c.length, 1)
    a1.lika('UCI', c[0]?.seg('UCI')[0].slice(1), [[svar!.ref], [b.receiver, 'ZZ'], [b.sender, 'ZZ'], ['1']]); a1.lika('CONTRL-kuvert', c[0] && [c[0].unb[2], c[0].unb[3], c[0].unb[7]], [[b.sender, 'ZZ'], [b.receiver, 'ZZ'], ['23-DDQ-PRODAT']])
    a1.lika('UNB 0031 utelämnas', c[0]?.unb[9]?.[0] ?? '', '')
    const a = nya.filter(m => m.typ === 'APERAK'); a1.lika('ett positivt APERAK', a.map(x => x.seg('ERC')[0][1]), [['100', '', '260']]); a1.lika('APERAK pekar på Z04', a[0]?.seg('RFF').map(x => x[1]), [['ACW', svar!.bgm], ['Z07', b.external], ['LI', li]]) })
  await a19.kor(async () => { a19.lika('ärende före APERAK är bekräftat (systemets ord: accepted, period confirmed_by_grid_owner)', [arende().map((x: Record<string, unknown>) => x.status), perioder().map((x: Record<string, unknown>) => x.status)], [['accepted'], ['confirmed_by_grid_owner']]); a19.bevis.fore = { arende: arende(), perioder: perioder() }
    a19.lika('leveransperiod', perioder().map((x: Record<string, unknown>) => [x.start_date, x.end_date]), [[start, null]])
    const f0 = { a: arende(), p: perioder() }; await posta(b, contrl(z03!).ra); await posta(b, aperakProdat(z03!).ra); a19.bevis.motor = await hamta(b); await tom(b)
    a19.lika('sen APERAK ändrar inget', { a: arende(), p: perioder() }, f0); a19.bevis.efter = { arende: arende(), perioder: perioder(), uppgifter: uppgifter(b.companyId), jobb: jobb(b.companyId), meddelanden: meddelanden(b.companyId) }
    a19.lika('misslyckade jobb', jobb(b.companyId).filter((x: Record<string, unknown>) => x.fel).length, 0) })
  await a4.kor(async () => { const m0 = (await motpartensBrev(b.sender)).length, f0 = { a: arende(), p: perioder() }; a4.bevis.motor = await sandOchSvara(b, svar!.ra)
    const ny = (await motpartensBrev(b.sender)).slice(m0); a4.bevis.svar = kortUt(ny); a4.lika('andra gången: endast CONTRL 4', ny.map(x => [x.typ, x.seg('UCI')[0]?.[4]?.[0]]), [['CONTRL', '4']])
    a4.lika('en affärseffekt', { a: arende(), p: perioder() }, f0); a4.bevis.uppgifter = uppgifter(b.companyId) })
})
