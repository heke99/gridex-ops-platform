// SIM-65: tid från hämtning till lagrat och besvarat för 2 880 kvartar. Tre uppdelningar av samma mängd, och en liten för profilering.
import { it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { leverans, midnatt, dygn, varden } from './leverans'
import { e66, flerTx } from './motpart'
import { posta, hamta, tom, motpartensBrev, kontrollsvar, fall, uppgifter, rader, lit, sql } from './miljo'
const dag = (n: number) => new Date(Date.parse('2026-11-01T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
const v = (n: number) => (0.1 + (n % 97) / 100).toFixed(3)
for (const [id, filer, serier, dygnPer] of [['FART-A', 1, 1, 30], ['FART-B', 1, 30, 1], ['FART-C', 30, 1, 1], ['FART-LITEN', 1, 1, 1], ['FART-MELLAN', 1, 1, 7], ['FART-TVA', 2, 1, 2]] as const) it(id, async () => { const t = fall(id); await t.kor(async () => {
  const b = await leverans('2026-11-01'), n0 = (await motpartensBrev(b.sender)).length; writeFileSync('/tmp/sim-home/fart-bolag.txt', b.companyId)
  let d = 0; for (let f = 0; f < filer; f++) { const ras: string[] = []; for (let s = 0; s < serier; s++) { ras.push(dygnPer === 1 ? dygn(b, dag(d), { varden: v }).ra : e66({ p: { fran: b.receiver, till: b.sender, app: '23-DDQ-E66-T' }, roll: 'DDQ', anl: b.external, omrade: 'TES', period: { start: midnatt(dag(d)), slut: midnatt(dag(d + dygnPer)) }, varden: v, registrerad: new Date(midnatt(dag(d + dygnPer))) }).ra); d += dygnPer } await posta(b, serier > 1 ? flerTx(ras) : ras[0]) }
  const bild = (n: string) => { writeFileSync('/tmp/sim-home/f-' + n + '.json', JSON.stringify(rader(`SELECT funcid::regprocedure::text f,calls c,total_time t,self_time s FROM pg_stat_user_functions`))); writeFileSync('/tmp/sim-home/q-' + n + '.json', JSON.stringify(rader(`SELECT queryid::text||'/'||userid||'/'||toplevel f,calls c,total_exec_time t,left(query,300) q,toplevel top,rows FROM extensions.pg_stat_statements`))) }; bild('fore'); const t0 = Date.now(), tider: unknown[] = []
  for (let i = 0; i < 60; i++) { await hamta(b); await tom(b); const svar = (await motpartensBrev(b.sender)).length - n0; tider.push([Math.round((Date.now() - t0) / 100) / 10, varden(b.companyId).antal, svar]); if (svar >= filer + filer * serier) break }
  const klar = (Date.now() - t0) / 1000; bild('efter'); t.bevis.sekunder = klar; t.bevis.tider = tider; t.bevis.svar = kontrollsvar((await motpartensBrev(b.sender)).slice(n0)).map(x => x.map(y => y.replace(/APE[0-9A-F]{32}/, 'APE')).join(' ')); t.bevis.varden = varden(b.companyId); t.bevis.uppgifter = uppgifter(b.companyId)
  t.bevis.spar = rader(`SELECT 'audit' k,count(*)::int n FROM public.audit_logs WHERE company_id=${lit(b.companyId)} UNION ALL SELECT 'kvitto',count(*)::int FROM gridex_utilts_binding.metering_application_receipts WHERE company_id=${lit(b.companyId)} UNION ALL SELECT 'serier',count(*)::int FROM public.meter_reading_series WHERE company_id=${lit(b.companyId)}`)
  t.bevis.summa = rader(`SELECT md5(string_agg(concat_ws('|',period_start,period_end,value_kwh,quality_code,is_current,direction),',' ORDER BY period_start,direction)) h FROM public.metering_values WHERE company_id=${lit(b.companyId)}`)
  t.lika('alla värden lagrade', varden(b.companyId).antal, filer * serier * dygnPer * 96); t.lika('alla svar', (t.bevis.svar as unknown[]).length, filer + filer * serier) }) }, 1_500_000)
