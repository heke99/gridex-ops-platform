import { it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { leverans, dygn, varden, handelser, register } from './leverans'
import { nyttBolag, kvittensvag, sandOchSvara, motpartensBrev, kortUt, kontrollsvar, fall, perioder, uppgifter, rader, lit, sql } from './miljo'
const svarskod = (s: Awaited<ReturnType<typeof motpartensBrev>>) => kontrollsvar(s).map(x => x[0] + (x[0] === 'CONTRL' ? x[1] : x[0] === 'APERAK' ? x[2] : ' ' + x.slice(2).join()))
for (const [namn, start, dag] of [['AT-32', '2026-10-01', '2026-10-25'], ['AT-32b', '2026-03-01', '2026-03-29']])
  it(namn, async () => { const t = fall(namn); await t.kor(async () => { const b = await leverans(start); const n = (await motpartensBrev(b.sender)).length, m = dygn(b, dag); await sandOchSvara(b, m.ra); const svar = (await motpartensBrev(b.sender)).slice(n); t.bevis.svar = kortUt(svar)
    t.lika('CONTRL 1 och positivt APERAK', svarskod(svar), ['CONTRL1', 'APERAK100']); const v = varden(b.companyId); t.lika('96 värden, första kvarten 23.00Z dagen före', [v.antal, v.forsta, v.sista], [96, new Date(Date.parse(dag + 'T00:00:00Z') - 36e5).toISOString().replace('.000Z', '+00:00'), dag + 'T23:00:00+00:00'])
    const unb = svar.map(s => [s.unb[2].join(':'), s.unb[3].join(':'), s.ra.includes('UNB+UNOC:3+')]); t.lika('N02: UNB på svaren', unb, svar.map(() => [b.sender + ':ZZ', b.receiver + ':ZZ', true])) }) }, 120_000)
it('N10', async () => { const t = fall('N10'); await t.kor(async () => { const b = await leverans('2026-11-01'), annan = await nyttBolag({ requestedStartDate: '2027-02-01' }); await register(annan); const gid = randomUUID()
  sql(`INSERT INTO public.grid_owners(id,company_id,name,ediel_id,environment,is_active,lifecycle_status,owner_code) VALUES(${lit(gid)},${lit(b.companyId)},'Påhittat annat nät',${lit(annan.receiver)},'test',true,'active','ANN')`); kvittensvag(b.companyId, gid, b.sender, annan.receiver, ['23-DDQ-E66-T'], b.inbox.address)
  const n = (await motpartensBrev(b.sender)).length, m = dygn(b, '2026-12-28', { p: { fran: annan.receiver, till: b.sender, app: '23-DDQ-E66-T' } }); const r = await sandOchSvara(b, m.ra); t.bevis.fel = r.motor.debug.autoProcessErrors; const svar = (await motpartensBrev(b.sender)).slice(n); t.bevis.svar = kortUt(svar)
  t.lika('CONTRL 1, därefter UTILTS-ERR E01+41+E55', svarskod(svar), ['CONTRL1', 'UTILTS E01::260+41+E55::260']); t.lika('inget värde lagras', varden(b.companyId).antal, 0); t.bevis.handelser = handelser(b.companyId, 'E66'); t.bevis.uppgifter = uppgifter(b.companyId)
  t.bevis.granskning = rader(`SELECT issue_type,status,title,description FROM public.ediel_manual_review_items WHERE company_id=${lit(b.companyId)}`); t.bevis.perioder = perioder(b.companyId) }) }, 120_000)
