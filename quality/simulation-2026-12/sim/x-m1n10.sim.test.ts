// Del M1: N10 när anläggningens nätområde styrker nätägaren. Bara påhittade uppgifter.
import { it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { leverans, dygn, varden, handelser, register } from './leverans'
import { nyttBolag, kvittensvag, sandOchSvara, motpartensBrev, kortUt, kontrollsvar, fall, perioder, uppgifter, rader, lit, sql } from './miljo'
const svarskod = (s: Awaited<ReturnType<typeof motpartensBrev>>) => kontrollsvar(s).map(x => x[0] + (x[0] === 'CONTRL' ? x[1] : x[0] === 'APERAK' ? x[2] : ' ' + x.slice(2).join()))
it('M1-N10-OMR', async () => { const t = fall('M1-N10-OMR'); await t.kor(async () => { const b = await leverans('2026-11-01'), annan = await nyttBolag({ requestedStartDate: '2027-02-01' }); await register(annan); const gid = randomUUID()
  sql(`INSERT INTO public.grid_owners(id,company_id,name,ediel_id,environment,is_active,lifecycle_status,owner_code) VALUES(${lit(gid)},${lit(b.companyId)},'Påhittat annat nät',${lit(annan.receiver)},'test',true,'active','ANN')`); kvittensvag(b.companyId, gid, b.sender, annan.receiver, ['23-DDQ-E66-T'], b.inbox.address)
  const omr = 'Q' + randomUUID().slice(0, 2).toUpperCase()
  sql(`WITH o AS (INSERT INTO public.platform_grid_owners(name,ediel_id) VALUES(${lit('Påhittat nät ' + b.receiver)},${lit(b.receiver)}) RETURNING id) INSERT INTO public.platform_grid_areas(grid_area_code,grid_owner_id) SELECT ${lit(omr)},id FROM o;UPDATE public.metering_points SET grid_area_code=${lit(omr)} WHERE company_id=${lit(b.companyId)}`)
  const n = (await motpartensBrev(b.sender)).length, m = dygn(b, '2026-12-28', { omrade: omr, p: { fran: annan.receiver, till: b.sender, app: '23-DDQ-E66-T' } }); const r = await sandOchSvara(b, m.ra); t.bevis.fel = r.motor.debug.autoProcessErrors; const svar = (await motpartensBrev(b.sender)).slice(n); t.bevis.svar = kortUt(svar)
  t.lika('CONTRL 1, därefter UTILTS-ERR E01+41+E55', svarskod(svar), ['CONTRL1', 'UTILTS E01::260+41+E55::260']); t.lika('inget värde lagras', varden(b.companyId).antal, 0); t.bevis.handelser = handelser(b.companyId, 'E66'); t.bevis.uppgifter = uppgifter(b.companyId)
  t.bevis.granskning = rader(`SELECT issue_type,status,title,description FROM public.ediel_manual_review_items WHERE company_id=${lit(b.companyId)}`); t.bevis.perioder = perioder(b.companyId) }) }, 120_000)

