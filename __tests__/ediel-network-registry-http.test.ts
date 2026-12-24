// r4456: NY.32, R5.25
import {beforeEach,expect,it,vi} from 'vitest'
import {NextRequest} from 'next/server'
const port=vi.hoisted(()=>({access:vi.fn(),archive:vi.fn(),read:vi.fn(),bytes:vi.fn(),review:vi.fn(),revoke:vi.fn()}))
vi.mock('@/lib/admin/apiGuards',()=>({requireAdminApiAccess:port.access}))
vi.mock('@/lib/ediel/production/networkRegistrySource',()=>({archiveNetworkRegistrySource:port.archive,readNetworkRegistrySourceArtifact:port.read,readNetworkRegistrySourceBytes:port.bytes,reviewNetworkRegistrySource:port.review,revokeNetworkRegistrySource:port.revoke}))
import {POST as archive} from '@/app/api/ediel/network-registry-sources/route'
import {GET as read} from '@/app/api/ediel/network-registry-sources/[artifactId]/route'
import {GET as bytes} from '@/app/api/ediel/network-registry-sources/[artifactId]/source/route'
import {POST as revoke} from '@/app/api/ediel/network-registry-sources/[artifactId]/revoke/route'
import {POST as review} from '@/app/api/ediel/network-registry-sources/[artifactId]/review/route'
const companyId='00000000-0000-4000-8000-000000000001',userId='00000000-0000-4000-8000-000000000002',artifactId='00000000-0000-4000-8000-000000000003',hash='a'.repeat(64),ctx={params:Promise.resolve({artifactId})}
const input={environment:'test',networkActorId:artifactId,validFrom:'2026-10-01T00:00:00Z',validUntil:'2026-11-01T00:00:00Z',source:{bytesBase64:Buffer.from('%PDF-1.7\nSYNTHETIC original network registry').toString('base64'),mimeType:'application/pdf',reference:'original registry',version:'1'}}
const request=(data:unknown)=>new NextRequest('http://localhost/api/ediel/network-registry-sources',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)})
beforeEach(()=>{vi.clearAllMocks();port.access.mockResolvedValue({guard:{companyId,userId,permissions:[],roles:[]},response:null})})
it('archives bounded original against server company and current actor',async()=>{port.archive.mockResolvedValue({status:'archived',artifactId,sourceHash:hash,claimsHash:hash,missing:['authentic_current_network_registry_issuer_and_representation']});expect((await archive(request(input))).status).toBe(201);expect(port.archive).toHaveBeenCalledWith({...input,companyId,actorUserId:userId});expect(port.access).toHaveBeenCalledWith({allOf:['communication.write','customers.write','contracts.write']})})
it.each(['companyId','actorUserId','approved','verified','legalAuthority'])('rejects caller authority field %s',async key=>{expect((await archive(request({...input,[key]:true}))).status).toBe(400);expect(port.archive).not.toHaveBeenCalled()})
it('requires authorization before metadata or document bytes',async()=>{port.access.mockResolvedValue({response:new Response('{}',{status:403})});expect((await read(new NextRequest('http://localhost'),ctx)).status).toBe(403);expect(port.read).not.toHaveBeenCalled();expect((await bytes(new NextRequest('http://localhost'),ctx)).status).toBe(403);expect(port.bytes).not.toHaveBeenCalled()})
it('returns held separately reviewed exact archived hashes',async()=>{port.review.mockResolvedValue({status:'held',artifactId,missing:['authentic_current_network_registry_issuer_and_representation']});const command={sourceHash:hash,claimsHash:hash,decision:'approve',reason:'Independent review',clause:{locator:'page1',quote:'original'}};expect((await review(request(command),ctx)).status).toBe(409);expect(port.review).toHaveBeenCalledWith({...command,artifactId,companyId,actorUserId:userId});expect(port.access).toHaveBeenCalledWith({allOf:['communication.write','customers.write','contracts.write','ediel.network_registry.review']})})
it('downloads private PDF attachment without public caching or sniffing',async()=>{port.bytes.mockResolvedValue({bytes:Buffer.from('%PDF-1.7'),mimeType:'application/pdf',sourceHash:hash});const response=await bytes(new NextRequest('http://localhost'),ctx);expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toBe('private, no-store');expect(response.headers.get('x-content-type-options')).toBe('nosniff');expect(response.headers.get('content-disposition')).toContain('attachment');expect(port.bytes).toHaveBeenCalledWith({artifactId,companyId,actorUserId:userId})})
it('rejects oversized declared source before streaming/native',async()=>{const req=request(input);req.headers.set('content-length','12000000');expect((await archive(req)).status).toBe(413);expect(port.archive).not.toHaveBeenCalled()})
it('sanitizes native failure',async()=>{port.archive.mockRejectedValue(Error('PRIVATE SOURCE/ISSUER SECRET'));const response=await archive(request(input));expect(response.status).toBe(403);expect(await response.text()).not.toContain('PRIVATE')})

it('withdraws only the exact archived owncompany source, with current reviewer authority',async()=>{port.revoke.mockResolvedValue({status:'held',artifactId,missing:['network_registry_source_withdrawn']});const command={sourceHash:hash,claimsHash:hash,reason:'Actual original withdrawal'};expect((await revoke(request(command),ctx)).status).toBe(409);expect(port.revoke).toHaveBeenCalledWith({...command,artifactId,companyId,actorUserId:userId})})

it('NY.32 använder BI endast när ändamålet valts uttryckligen',async()=>{
 const submission=request(input)
 submission.nextUrl.searchParams.set('purpose','BI')
 port.archive.mockResolvedValue({status:'archived',artifactId,sourceHash:hash,claimsHash:hash,missing:[]})
 expect((await archive(submission)).status).toBe(201)
 expect(port.archive).toHaveBeenCalledWith({...input,companyId,actorUserId:userId},'BI')
 const command={sourceHash:hash,claimsHash:hash,decision:'approve',reason:'Independent review',clause:{locator:'page1',quote:'original'}}
 const approval=request(command)
 approval.nextUrl.searchParams.set('purpose','BI')
 port.review.mockResolvedValue({status:'held',artifactId,missing:['authentic_current_network_registry_issuer_and_representation']})
 expect((await review(approval,ctx)).status).toBe(409)
 expect(port.review).toHaveBeenCalledWith({...command,artifactId,companyId,actorUserId:userId},'BI')
})
