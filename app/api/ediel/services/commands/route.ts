import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import {NextRequest,NextResponse} from 'next/server'
import {ZodError} from 'zod'
import {requireAdminApiAccess} from '@/lib/admin/apiGuards'
import {accessDenialReason,logAccessDenied} from '@/lib/audit/accessDenial'
import {executeEdielServiceAdministration,readEdielServiceAdministration} from '@/lib/ediel/services/administration'
export const runtime='nodejs'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store'}
export async function POST(request:NextRequest){
 const access=await requireAdminApiAccess(['metering.write'],{denialAudit:async()=>({resourceType:'ediel_service_assignment',resourceId:null,operation:'execute'})})
 if(access.response)return access.response
 if(!access.guard.companyId)return NextResponse.json({error:'Välj ett behörigt bolag.'},{status:403,headers})
 let assignmentId:string|null=null
 try{
  const command=await request.json()
  if(typeof command?.assignmentId==='string')assignmentId=command.assignmentId
  const result=await executeEdielServiceAdministration({companyId:access.guard.companyId,actorUserId:access.guard.userId,command})
  return NextResponse.json(result,{headers})
 }catch(error){
  if(error instanceof ZodError||error instanceof SyntaxError)return NextResponse.json({error:'Ogiltigt tjänstekommando.'},{status:400,headers})
  await logAccessDenied({resourceType:'ediel_service_assignment',resourceId:assignmentId,operation:'execute',actorUserId:access.guard.userId,companyId:access.guard.companyId,reason:accessDenialReason(error)})
  return NextResponse.json({error:'Tjänstekommando saknar aktuellt behörigt underlag eller tillstånd.'},{status:403,headers})
 }
}

export const GET = withProtectedCustomerMask(async function GET(request:NextRequest){
 const resource={resourceType:'ediel_service_assignment',resourceId:request.nextUrl.searchParams.get('assignmentId'),operation:'read'} as const
 const access=await requireAdminApiAccess(['metering.read'],{denialAudit:async()=>resource})
 if(access.response)return access.response
 if(!access.guard.companyId)return NextResponse.json({error:'Välj ett behörigt bolag.'},{status:403,headers})
 try{
  if([...request.nextUrl.searchParams.keys()].some(key=>key!=='assignmentId'))return NextResponse.json({error:'Ogiltig uppdragsfråga.'},{status:400,headers})
  const result=await readEdielServiceAdministration({companyId:access.guard.companyId,actorUserId:access.guard.userId,assignmentId:request.nextUrl.searchParams.get('assignmentId')})
  return NextResponse.json(result,{headers})
 }catch(error){
  if(error instanceof ZodError)return NextResponse.json({error:'Ogiltigt uppdrags-ID.'},{status:400,headers})
  await logAccessDenied({...resource,actorUserId:access.guard.userId,companyId:access.guard.companyId,reason:accessDenialReason(error)})
  return NextResponse.json({error:'Uppdraget kunde inte auktoriseras eller läsas.'},{status:403,headers})
 }
})
