import { it } from 'vitest'
import { leverans, dygn, varden, handelser } from './leverans'
import { sandOchSvara, motpartensBrev, kortUt, kontrollsvar, fall, perioder, meddelanden, uppgifter, jobb } from './miljo'
it('E66-grund', async () => { const t = fall('E66-grund'); await t.kor(async () => { const b = await leverans('2026-10-01'); t.bevis.perioder = perioder(b.companyId)
  const n = (await motpartensBrev(b.sender)).length, m = dygn(b, '2026-12-28'); t.bevis.e66 = m.ra.slice(0, 1200); const r = await sandOchSvara(b, m.ra); t.bevis.utkorg = r.utkorg.results; t.bevis.fel = r.motor.debug.autoProcessErrors
  const svar = (await motpartensBrev(b.sender)).slice(n); t.bevis.svar = kortUt(svar); t.lika('CONTRL 1 och positivt APERAK', kontrollsvar(svar).map(x => x[0] + x.at(-2)), []); t.lika('96 värden', varden(b.companyId), 96)
  t.bevis.efter = { handelser: handelser(b.companyId, 'E66'), jobb: jobb(b.companyId), uppgifter: uppgifter(b.companyId), medd: meddelanden(b.companyId).slice(-5) } }) })
