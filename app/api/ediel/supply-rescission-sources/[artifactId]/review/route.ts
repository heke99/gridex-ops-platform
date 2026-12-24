import {NextRequest,NextResponse} from 'next/server'
import {reviewSupplyRescission} from '@/lib/ediel/production/supplyRescissionIntake'
import {queueReviewedSupplyRescission} from '@/lib/ediel/flows/prodatSupplyRescission'
import {supplyRescissionHttp,supplyRescissionHeaders,supplyRescissionReview,supplyRescissionArtifactId,readSupplyRescissionJson} from '@/lib/ediel/production/supplyRescissionHttp'
export const runtime='nodejs';export const dynamic='force-dynamic'
/** NY.47: när den andra personen godkänner köas Z08H direkt. Knappen Köa är reservvägen. */
export async function POST(request:NextRequest,{params}:{params:Promise<{artifactId:string}>}){return supplyRescissionHttp(['communication.write','contracts.read','metering.write','ediel.supply_rescission.review'],async guard=>{
 const artifactId=supplyRescissionArtifactId.parse((await params).artifactId),input=supplyRescissionReview.parse(await readSupplyRescissionJson(request,128*1024)),scope={companyId:guard.companyId!,actorUserId:guard.userId}
 const result=await reviewSupplyRescission({...input,...scope,artifactId})
 const queue=result.status==='authorized'&&typeof result.mandateId==='string'?await queueReviewedSupplyRescission({...scope,mandateId:result.mandateId}):null
 return NextResponse.json({...result,...(queue?{queue}:{})},{status:result.status==='held'?409:200,headers:supplyRescissionHeaders})
})}
