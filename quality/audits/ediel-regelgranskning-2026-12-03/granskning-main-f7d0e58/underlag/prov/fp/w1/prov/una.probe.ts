import {writeFileSync} from 'node:fs'
import {it,vi} from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
import {validateEdifactSyntax} from '@/lib/ediel/core/syntaxValidator'
import {validateEdifactEnvelope} from '@/lib/ediel/core/edifactValidation'
import {energyHandoffMessage} from '@/__tests__/helpers/utiltsObservationHandoff'
import {composeProdatAperakText} from '@/lib/ediel/prodat/prodatAperakText'
const out:any={}
it('una',()=>{
  const e=energyHandoffMessage('2026-10-05')
  const raw:string=e.raw_payload
  const noUna=raw.replace(/^UNA[^\n]*\n?/,'')
  const row=(r:string)=>({...e,raw_payload:r,status:'received',syntax_check_status:'not_checked',validation_report:{},failure_reason:null}) as any
  const s=(r:string)=>{const v:any=validateEdifactSyntax(row(r));return {ok:v.ok,issues:(v.issues??[]).map((i:any)=>i.code)}}
  out.first=raw.slice(0,60); out.noUnaFirst=noUna.slice(0,60)
  out.syntax_with_una=s(raw); out.syntax_without_una=s(noUna)
  out.env_with_una=validateEdifactEnvelope(raw).ok; out.env_without_una=validateEdifactEnvelope(noUna).ok
  for (const n of [69,70,71,80]) {
    const diag={kind:'field',fieldNumber:'228',errorKind:'invalid',failureEvidence:[{content:'X'.repeat(n),raw:'NAD+UD',locator:'NAD/3036'}]} as any
    try{out['a905_'+n]=composeProdatAperakText(diag)}catch(err:any){out['a905_'+n]='THROW '+err.message}
  }
  writeFileSync(process.env.OUTF!,JSON.stringify(out,null,1))
})
