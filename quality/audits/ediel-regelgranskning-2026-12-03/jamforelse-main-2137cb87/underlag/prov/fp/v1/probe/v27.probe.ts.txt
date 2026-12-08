import fs from 'node:fs'
import { it, expect, vi } from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { resolveEdielGuideAcceptance, resolveAuthoritativeEdielGuide } from '@/lib/ediel/rulebook/guideRegistry'
const OUT='<JMF>/fp/v1/probe/v27.out.json'
it('v1 27A probe', () => {
  const out:any={}
  for (const d of ['2027-03-31','2027-04-01','2027-04-14','2027-04-15','2028-01-01']) {
    const p = selectRulebookVersion({ family:'PRODAT', referenceDate:d })
    const a = selectRulebookVersion({ family:'APERAK', referenceDate:d, sourceMessageFamily:'PRODAT' })
    const acc = resolveEdielGuideAcceptance({ family:'PRODAT', referenceDate:d, associationAssignedCode:'E2SE6A' })
    out[d]={prodat:p.messageTypeToken, sel:p.selectedVersion, aperak:a.messageTypeToken, e2se6aAccepted: acc.acceptedInbound.map(g=>g.guideRevision), grace: acc.previousGuideGraceActive}
  }
  try { resolveAuthoritativeEdielGuide({family:'PRODAT',referenceDate:'2027-04-02',associationAssignedCode:'E2SE7A'}); out.inboundE2SE7A='ok' } catch(e:any){ out.inboundE2SE7A=e.message }
  try { resolveAuthoritativeEdielGuide({family:'APERAK',referenceDate:'2027-04-02',associationAssignedCode:'E2SE7A'}); out.inboundAperakE2SE7A='ok' } catch(e:any){ out.inboundAperakE2SE7A=e.message }
  fs.writeFileSync(OUT, JSON.stringify(out,null,1))
  expect(1).toBe(1)
})
