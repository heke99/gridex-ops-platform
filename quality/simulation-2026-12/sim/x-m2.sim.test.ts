// Del M2: mejl och jobb blir klara med mätvärdesfilen (SIM-33), och ett tillfälligt värde ersätts (OPS-039). Bara påhittade uppgifter.
import { it } from 'vitest'
import { leverans, dygn, tillsSvar } from './leverans'
import { fall, hamta, kortUt, lit, rader, uppgifter } from './miljo'
it('M2', async () => { const t = fall('M2-MEJL'); await t.kor(async () => { const b = await leverans('2026-12-01')
  const lage = () => rader<Record<string, unknown>[]>(`SELECT w.phase,j.status jobb,i.processing_status mejl,i.match_status match FROM gridex_e66_intake.work w JOIN public.ediel_messages m ON m.id=w.source_id JOIN public.inbound_email_messages i ON i.id=m.inbound_email_message_id JOIN public.inbound_processing_jobs j ON j.inbound_email_message_id=i.id WHERE w.company_id=${lit(b.companyId)} ORDER BY m.created_at`)
  const kvar = () => rader(`SELECT quality_code k,count(*) n,sum(value_kwh) s FROM public.metering_values WHERE company_id=${lit(b.companyId)} AND is_current GROUP BY 1`)
  const sand = async (ra: string) => { const { svar } = await tillsSvar(b, ra, 6); for (let i = 0; i < 12 && lage().some(x => !/complete$/.test(String(x.phase))); i++) await hamta(b); return kortUt(svar) }
  t.bevis.forst = await sand(dygn(b, '2026-12-10', { kvalitet: () => '21', registrerad: new Date('2026-12-11T10:00:00Z') }).ra); t.bevis.lage1 = lage(); t.bevis.varden1 = kvar()
  t.sant('tillfälliga värden: varken fil eller mejl är klara', lage().length === 1 && lage().every(x => x.phase !== 'complete' && x.jobb === 'manual_review' && x.mejl === 'manual_review'), 'väntar', lage())
  t.bevis.sedan = await sand(dygn(b, '2026-12-10', { registrerad: new Date('2026-12-12T10:00:00Z') }).ra); t.bevis.lage2 = lage(); t.bevis.varden2 = kvar(); t.bevis.uppgifter = uppgifter(b.companyId)
  t.lika('det säkra värdet gäller', kvar().map((x: { k: unknown; n: unknown }) => [x.k, Number(x.n)]), [[null, 96]])
  t.sant('båda filerna, jobben och mejlen är klara när det säkra värdet kom', lage().length === 2 && lage().every(x => x.phase === 'complete' && x.jobb === 'done' && x.mejl === 'processed' && x.match === 'matched'), 'complete, done, processed, matched', lage())
}) }, 280_000)
