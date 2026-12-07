import fs from 'node:fs'
import { renderProdatDateField } from '@/lib/ediel/prodat/prodatDateFields'
it('327', () => {
  const out: Record<string, any> = {}
  for (const s of ['2026-06-18T00:00:00+02:00','2026-03-30T00:00:00+02:00','2026-10-25T00:00:00+02:00','2027-04-01T00:00:00+02:00','2027-07-15T00:00:00+02:00','2026-06-18','202606180000']) {
    try { out[s] = renderProdatDateField('327', s) } catch (e: any) { out[s] = 'throw:' + e.message }
  }
  fs.writeFileSync(__dirname + '/t327.out.json', JSON.stringify(out, null, 1))
})
