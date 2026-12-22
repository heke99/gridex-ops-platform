import {requireCustomerFileAccess} from '@/lib/customers/protectedIdentity'
import {NextRequest,NextResponse} from 'next/server'
import {readSupplyRescissionArtifact,readSupplyRescissionPageCount} from '@/lib/ediel/production/supplyRescissionIntake'
import {supplyRescissionHttp,supplyRescissionHeaders,supplyRescissionArtifactId} from '@/lib/ediel/production/supplyRescissionHttp'
export const runtime='nodejs';export const dynamic='force-dynamic'
export async function GET(_request:NextRequest,{params}:{params:Promise<{artifactId:string}>}){return supplyRescissionHttp(['communication.read','contracts.read','metering.read'],async guard=>{const artifactId=supplyRescissionArtifactId.parse((await params).artifactId);await requireCustomerFileAccess(guard,artifactId);const scope={companyId:guard.companyId!,actorUserId:guard.userId,artifactId},result=await readSupplyRescissionArtifact(scope);return NextResponse.json(result.mimeType==='application/pdf'?{...result,pageCount:await readSupplyRescissionPageCount(scope)}:result,{headers:supplyRescissionHeaders})})}
