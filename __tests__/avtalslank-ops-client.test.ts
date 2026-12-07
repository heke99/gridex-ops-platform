import { createHash, createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { createAvtalslankOpsClient, readAvtalslankEvent, type PreparedAvtalslankBinding } from '../lib/customer-contracts/avtalslank/client'

const org='11111111-1111-4111-8111-111111111111'
const envelope='22222222-2222-4222-8222-222222222222'
const recipient='33333333-3333-4333-8333-333333333333'
const contract='44444444-4444-4444-8444-444444444444'
const poa='55555555-5555-4555-8555-555555555555'
const command='66666666-6666-4666-8666-666666666666'
const snapshotHash='c'.repeat(64)
const sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex')
const signedContract=Buffer.from('%PDF-1.7\nSynthetic agreement')
const signedPoa=Buffer.from('%PDF-1.7\nSynthetic power')
const evidence=Buffer.concat([Buffer.from([0x50,0x4b,0x03,0x04]),Buffer.from('synthetic evidence')])
const now=Date.parse('2026-12-07T08:00:00Z')
const config={apiBase:'https://test.example.invalid/functions/v1/signing/',signingOrigin:'https://sign.example.invalid',
  apiKey:'al_live_synthetic',organizationId:org}
const binding:PreparedAvtalslankBinding={organizationId:org,envelopeId:envelope,recipientId:recipient,generation:3,
  priceHash:'a'.repeat(64),contract:{id:contract,sha256:'b'.repeat(64)},powerOfAttorney:{id:poa,sha256:'d'.repeat(64)}}
const manifest=()=>({
  envelopeId:envelope,publishedAt:'2026-12-07T08:00:00Z',
  files:[{documentId:contract,sha256:sha(signedContract)},{documentId:poa,sha256:sha(signedPoa)},{documentId:'evidence',sha256:sha(evidence)}],
  manifest:{schema:'avtalslank.evidence-package.v1',signatureCaseId:envelope,metadata:{snapshotHash},entries:[
    {path:`original/${contract}.pdf`,sha256:binding.contract.sha256,bytes:15},
    {path:`original/${poa}.pdf`,sha256:binding.powerOfAttorney!.sha256,bytes:15},
    {path:`final/${contract}.pdf`,sha256:sha(signedContract),bytes:signedContract.length},
    {path:`final/${poa}.pdf`,sha256:sha(signedPoa),bytes:signedPoa.length},
    {path:'snapshot.json',sha256:'a'.repeat(64),bytes:10},
    {path:'decisions.json',sha256:'a'.repeat(64),bytes:11},
  ]},
})
const bytes=(value:Buffer)=>new Response(new Uint8Array(value),{headers:{'X-Content-SHA256':sha(value)}})
const json=(data:unknown)=>Response.json({data})

describe('OPS Avtalslänk adapter',()=>{
  it('uses the frozen quote and durable command ID without following redirects',async()=>{
    const fetcher=vi.fn<typeof fetch>(async()=>json({id:envelope,status:'sent',snapshotHash,recipientId:recipient,
      expiresAt:'2026-12-07T09:00:00Z',signingUrl:`https://sign.example.invalid/s/#token=${'d'.repeat(64)}`}))
    const api=createAvtalslankOpsClient(config,fetcher)
    const result=await api.openDelivery(binding,command,now)
    expect(result.signingUrl).toContain('/s/#token=')
    expect(fetcher.mock.calls[0]?.[0]).toBe(`${config.apiBase}v1/envelopes/${envelope}/external-delivery`)
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({method:'POST',redirect:'error',cache:'no-store',
      headers:{'Idempotency-Key':`ops-${command}`},body:JSON.stringify({generation:3,priceHash:binding.priceHash})})
    await expect(api.openDelivery({...binding,organizationId:poa},command,now)).rejects.toThrow('organization_mismatch')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('rejects a wrong origin, wrong recipient and expiry',async()=>{
    const base={id:envelope,status:'sent',snapshotHash,recipientId:recipient,expiresAt:'2026-12-07T09:00:00Z',
      signingUrl:`https://sign.example.invalid/s/#token=${'d'.repeat(64)}`}
    const fetcher=vi.fn<typeof fetch>()
    const api=createAvtalslankOpsClient(config,fetcher)
    for (const change of [{signingUrl:base.signingUrl.replace('sign.','other.')},{recipientId:poa},{expiresAt:'2026-12-07T07:59:59Z'}]) {
      fetcher.mockImplementationOnce(async()=>json({...base,...change}))
      await expect(api.openDelivery(binding,command,now)).rejects.toThrow()
    }
  })
  it('returns byte-identical complete copies and refuses a different frozen original or modified final bytes',async()=>{
    const good=manifest()
    const fetcher=vi.fn<typeof fetch>(async input=>{
      const query=new URL(String(input)).searchParams
      if (query.has('manifest')) return json(good)
      if (query.get('documentId')===contract) return bytes(signedContract)
      if (query.get('documentId')===poa) return bytes(signedPoa)
      return bytes(evidence)
    })
    const api=createAvtalslankOpsClient(config,fetcher)
    const frozen={...binding,snapshotHash}
    const result=await api.getCompletedArtifacts(frozen)
    expect(result.contract.bytes).toEqual(signedContract)
    expect(result.powerOfAttorney?.bytes).toEqual(signedPoa)
    expect(result.evidence.bytes).toEqual(evidence)
    good.manifest.entries[0]!.sha256='9'.repeat(64)
    await expect(api.getCompletedArtifacts(frozen)).rejects.toThrow('completion_scope_mismatch')
    good.manifest.entries[0]!.sha256=binding.contract.sha256
    fetcher.mockImplementationOnce(async()=>json(good)).mockImplementationOnce(async()=>new Response('%PDF-tampered',
      {headers:{'X-Content-SHA256':sha(signedContract)}}))
    await expect(api.getCompletedArtifacts(frozen)).rejects.toThrow('artifact_integrity_failed')
  })

  it('authenticates raw bytes, rejects stale, tampered, foreign or mismatched completion events',()=>{
    const secret='synthetic_webhook_key'.repeat(3)
    const signedAt=String(now/1000)
    const event={id:command,organizationId:org,envelopeId:envelope,generation:3,type:'envelope.completed',occurredAt:'2026-12-07T08:00:00Z'}
    const raw=Buffer.from(JSON.stringify(event))
    const headers=new Headers({'x-avtalslank-timestamp':signedAt,'x-avtalslank-event-id':command,
      'x-avtalslank-signature':'sha256='+createHmac('sha256',secret).update(signedAt+'.').update(raw).digest('hex')})
    expect(readAvtalslankEvent(raw,headers,secret,org,now)).toEqual(event)
    expect(()=>readAvtalslankEvent(raw,headers,secret,org,now+300001)).toThrow('webhook_invalid')
    expect(()=>readAvtalslankEvent(Buffer.concat([raw,Buffer.from(' ')]),headers,secret,org,now)).toThrow('webhook_invalid')
    expect(()=>readAvtalslankEvent(raw,headers,secret,poa,now)).toThrow('webhook_scope_mismatch')
    headers.set('x-avtalslank-event-id',recipient)
    expect(()=>readAvtalslankEvent(raw,headers,secret,org,now)).toThrow('webhook_scope_mismatch')
  })
})
