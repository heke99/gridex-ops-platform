import { it } from 'vitest'
import { leverans, midnatt, varden } from './leverans'
import { e66 } from './motpart'
import { posta, hamta, tom, motpartensBrev, kontrollsvar, fall, uppgifter } from './miljo'
for (const [id, min, v] of [['KVART4', 15, '0.1234'], ['TIM4', 60, '1.2345'], ['KVART3', 15, '0.123']] as const) it(id, async () => { const t = fall('UTL-06-' + id); await t.kor(async () => { const b = await leverans('2026-11-01', { contractType: 'variable_hourly' }), n = (await motpartensBrev(b.sender)).length
  await posta(b, e66({ p: { fran: b.receiver, till: b.sender, app: '23-DDQ-E66-T' }, roll: 'DDQ', anl: b.external, omrade: 'TES', period: { start: midnatt('2026-11-01'), slut: midnatt('2026-11-02') }, varden: k => k === 5 ? v : '1', upplosningMin: min }).ra); for (let i = 0; i < 12; i++) { await hamta(b); await tom(b); if ((await motpartensBrev(b.sender)).length - n >= 2) break }
  const s = kontrollsvar((await motpartensBrev(b.sender)).slice(n)); t.bevis.svar = s; t.bevis.varden = varden(b.companyId); t.bevis.uppgifter = uppgifter(b.companyId); const j = JSON.stringify(s); if (id === 'KVART3') t.sant('tre decimaler godtas', /APERAK/.test(j), 'APERAK', s); else t.sant('fyra decimaler: UTILTS-ERR E51', /E51/.test(j), 'E51', s) }) }, 200_000)
