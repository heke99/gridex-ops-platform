// Prov: V33-GRÄNS-16 – tvåveckorsfönster för UTILTS 25-A-5 (WT f7d0e58)
import {writeFileSync} from 'node:fs'
import {resolveEdielGuideAcceptance} from '@/lib/ediel/rulebook/guideRegistry'
it('grace',()=>{
 const o:Record<string,unknown>={}
 for(const d of ['2026-09-30','2026-10-01','2026-10-14','2026-10-15'])for(const a of ['E5SE5A',null]){
  try{const r=resolveEdielGuideAcceptance({family:'UTILTS' as any,referenceDate:d,associationAssignedCode:a});
   o[`${d}/${a}`]={current:r.current.guideRevision,inb:r.acceptedInbound.map((g:any)=>g.guideRevision+':'+g.associationAssignedCode),grace:r.previousGuideGraceActive}}
  catch(e:any){o[`${d}/${a}`]='THROW '+e.message}}
 writeFileSync('granskning2/A/prov/grace.out.json',JSON.stringify(o,null,1))
})
