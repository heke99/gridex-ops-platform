// Del M1: fel roll i Application Reference till ett energitjänstföretag. Bara påhittade uppgifter.
import { it } from 'vitest'
import { esco, svar as fa, lagrat } from './esco'
import { e66 } from './motpart'
import { midnatt } from './leverans'
import { kortUt, kontrollsvar, fall, sql, lit } from './miljo'
it('M1-ROLL-ES', async () => { const t = fall('M1-ROLL-ES'); await t.kor(async () => { const e = await esco(), dag = '2026-12-12'
  const m = e66({ p: { ...e.p, app: '23-DDQ-E66-T' }, roll: 'DGI', anl: e.f.point, omrade: 'TES', period: { start: midnatt(dag), slut: new Date(midnatt(dag).getTime() + 864e5) }, varden: () => '0.25' })
  sql(`INSERT INTO public.ediel_route_profiles SELECT (jsonb_populate_record(p,jsonb_build_object('id',gen_random_uuid(),'application_reference','23-DDQ-E66-T','route_name','Kvittens 23-DDQ-E66-T'))).* FROM public.ediel_route_profiles p WHERE company_id=${lit(e.b.companyId)} AND application_reference='23-DGI-E66-T' AND is_enabled AND communication_route_id IN (SELECT id FROM public.communication_routes WHERE is_active AND route_scope='ediel_ack') LIMIT 1`)
  const r = await fa(e, m.ra); t.bevis.svar = kortUt(r.s); t.bevis.fel = r.fel; t.lika('energitjänst, 23-DDQ med NAD+DGI: CONTRL 1 och 42/311', kontrollsvar(r.s).map(x => x.slice(0, 1).concat(x.slice(1).join(' ').match(/(?<!\w)(42|311)(?!\w)|^1/g) ?? [])), [['CONTRL', '1'], ['APERAK', '42', '311']]); t.lika('inget lagras', lagrat(e.b.companyId, dag), 0) }) }, 300_000)
