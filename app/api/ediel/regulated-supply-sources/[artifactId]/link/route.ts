// r4456: NY.19, NY.35, SV.08
import {NextRequest, NextResponse} from 'next/server'
import {z} from 'zod'
import {supabaseService} from '@/lib/supabase/service'
import {regulatedSupplyHttp, regulatedSupplyHeaders, regulatedArtifactId, readRegulatedSupplyJson} from '@/lib/ediel/production/regulatedSupplyGroundHttp'

export const runtime='nodejs'
export const dynamic='force-dynamic'
const decision=z.object({messageId:z.string().uuid(),reason:z.string().trim().min(1).max(1000)}).strict()
export async function POST(request:NextRequest,{params}:{params:Promise<{artifactId:string}>}){
  return regulatedSupplyHttp(['communication.write','contracts.read','metering.write','ediel.regulated_supply.review'],async guard=>{
    const artifactId=regulatedArtifactId.parse((await params).artifactId)
    const input=decision.parse(await readRegulatedSupplyJson(request,8192))
    const {data,error}=await supabaseService.rpc('gridex_link_received_supply_ground_v1',{
      p_company_id:guard.companyId,p_actor_user_id:guard.userId,p_source_message_id:input.messageId,
      p_artifact_id:artifactId,p_reason:input.reason,
    })
    if(error || data!==true) return NextResponse.json({error:'Kopplingen kunde inte göras. Kontrollera att underlaget är godkänt och hör till en väntande anvisning i bolaget.'},
      {status:409,headers:regulatedSupplyHeaders})
    return NextResponse.json({applied:true},{headers:regulatedSupplyHeaders})
  })
}
