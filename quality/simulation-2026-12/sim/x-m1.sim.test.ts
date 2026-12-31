// Del M1: leveranstidens gränser (SIM-03) och avsändarens behörighet (SIM-01). Bara påhittade uppgifter.
import { it } from 'vitest'
import { leverans, dygn, varden, tillsSvar, midnatt, slut } from './leverans'
import { kortUt, kontrollsvar, fall, sandOchSvara, perioder, motpartensBrev, sql, lit } from './miljo'
const svarskod = (s: Awaited<ReturnType<typeof motpartensBrev>>) => kontrollsvar(s).map(x => (x[0] === 'UTILTS' ? 'ERR ' : x[0] + ' ') + x.slice(x[0] === 'UTILTS' ? 2 : 1).join(' '))
it('M1-PERIOD', async () => { const t = fall('M1-PERIOD'); await t.kor(async () => { const b = await leverans('2026-12-10')
  const prova = async (namn: string, ra: string, kod: string | null) => { const n0 = Number(varden(b.companyId).antal), { svar } = await tillsSvar(b, ra, 3), k = svarskod(svar); t.bevis[namn] = kortUt(svar)
    t.sant(namn, k.length === 2 && k[0] === 'CONTRL 1' && k[1].includes(kod ?? '312'), 'CONTRL 1 och ' + (kod ?? 'positivt APERAK'), k); if (kod) t.lika(namn + ': inget lagras', Number(varden(b.companyId).antal) - n0, 0) }
  await prova('före start', dygn(b, '2026-12-05').ra, 'E50')
  await prova('första dygnet (motprov)', dygn(b, '2026-12-10').ra, null)
  await prova('delvis före start', dygn(b, '2026-12-09', { period: { start: new Date(midnatt('2026-12-09').getTime() + 432e5), slut: new Date(midnatt('2026-12-10').getTime() + 432e5) } }).ra, 'E50')
  await sandOchSvara(b, slut(b, '2026-12-20').ra)
  const { advanceSupplyMarketDeadlines } = await import('@/lib/ediel/flows/supplyMarketTransition'); await advanceSupplyMarketDeadlines({ actorUserId: b.actorUserId, companyId: b.companyId, limit: 10 }); t.bevis.perioder = perioder(b.companyId)
  await prova('efter slut', dygn(b, '2026-12-22').ra, 'E50')
  await prova('rättat värde efter slut för dag inom leveransen (motprov)', dygn(b, '2026-12-10', { varden: () => '0.5', registrerad: new Date() }).ra, null)
}) }, 300_000)
it('M1-DYGN', async () => { const t = fall('M1-DYGN'); await t.kor(async () => { const b = await leverans('2026-11-20')
  const { svar } = await tillsSvar(b, dygn(b, '2026-12-05', { period: { start: midnatt('2026-12-05'), slut: midnatt('2026-12-07') } }).ra, 3)
  t.sant('två dygn i en kvartsserie, dygnsavräknad: E50', svarskod(svar).join().includes('E50'), 'CONTRL 1 och E50', svarskod(svar)); t.lika('inget lagras', varden(b.companyId).antal, 0)
  const ett = await tillsSvar(b, dygn(b, '2026-12-05').ra, 3); t.sant('ett dygn (motprov): positivt', svarskod(ett.svar).join().includes('312'), 'positivt APERAK', svarskod(ett.svar)) }) }, 300_000)
it('M1-ROLL', async () => { const t = fall('M1-ROLL'); await t.kor(async () => { const b = await leverans('2026-12-10'), m = dygn(b, '2026-12-12', { p: { fran: b.receiver, till: b.sender, app: '23-DGI-E66-T' } })
  sql(`INSERT INTO public.ediel_route_profiles SELECT (jsonb_populate_record(p,jsonb_build_object('id',gen_random_uuid(),'application_reference','23-DGI-E66-T','route_name','Kvittens 23-DGI-E66-T'))).* FROM public.ediel_route_profiles p WHERE company_id=${lit(b.companyId)} AND application_reference='23-DDQ-E66-T' LIMIT 1`) // testmiljön väljer väg per referens, driften per familj
  const { svar } = await tillsSvar(b, m.ra, 3); t.bevis.svar = kortUt(svar); t.lika('leverantör, 23-DGI med NAD+DDQ: CONTRL 1 och 42/311', kontrollsvar(svar).map(x => x.slice(0, 1).concat(x.slice(1).join(' ').match(/(?<!\w)(42|311)(?!\w)|^1/g) ?? [])), [['CONTRL', '1'], ['APERAK', '42', '311']]); t.lika('inget lagras', varden(b.companyId).antal, 0)
  const ok = await tillsSvar(b, dygn(b, '2026-12-12').ra, 3); t.sant('rätt roll (motprov): positivt', svarskod(ok.svar).join().includes('312'), 'positivt APERAK', svarskod(ok.svar)) }) }, 300_000)
