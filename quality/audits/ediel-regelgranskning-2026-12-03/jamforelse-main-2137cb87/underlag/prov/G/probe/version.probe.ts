import fs from 'node:fs'
import { it, expect, vi } from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { resolveEdielGuideAcceptance, resolveAuthoritativeEdielGuide } from '@/lib/ediel/rulebook/guideRegistry'
const out:any={}
it('probe', () => {
  for (const d of ['2026-04-01','2026-12-06','2027-03-31','2027-04-01','2027-04-14','2027-04-15','2027-07-01']) {
    const p = selectRulebookVersion({ family:'PRODAT', referenceDate:d })
    const a = selectRulebookVersion({ family:'APERAK', referenceDate:d, sourceMessageFamily:'PRODAT' })
    const acc = resolveEdielGuideAcceptance({ family:'PRODAT', referenceDate:d, associationAssignedCode:'E2SE6A' })
    out[d]={prodat:[p.selectedVersion,p.messageTypeToken,p.effectiveTo,p.acceptedVersions], aperak:a.messageTypeToken, inbound: acc.acceptedInbound.map(g=>g.guideRevision), grace: acc.previousGuideGraceActive}
  }
  for (const d of ['2026-09-30','2026-10-01','2026-10-14','2026-10-15']) {
    const acc = resolveEdielGuideAcceptance({ family:'UTILTS', referenceDate:d, associationAssignedCode:'E5SE5A' })
    const u = selectRulebookVersion({ family:'UTILTS', referenceDate:d })
    out['U'+d]={current:acc.current.guideRevision, inbound:acc.acceptedInbound.map(g=>g.guideRevision), grace:acc.previousGuideGraceActive, sel:[u.selectedVersion,u.messageTypeToken,u.previousVersion,u.acceptedVersions]}
  }
  for (const assoc of ['E2SE7A','E2SE5A']) { try { resolveAuthoritativeEdielGuide({family:'PRODAT',referenceDate:'2027-04-02',associationAssignedCode:assoc}); out[assoc]='ok' } catch(e:any){ out[assoc]=e.message } }
  try { out.contrl = selectRulebookVersion({ family:'CONTRL', referenceDate:'2027-04-02' }).messageTypeToken } catch(e:any){ out.contrl=e.message }
  fs.writeFileSync('<JMF>/G/probe/version.out.json', JSON.stringify(out, null, 1))
  expect(1).toBe(1)
})
