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
const decision=Buffer.from(JSON.stringify({snapshotHash,decisions:[{recipientId:recipient,consumedAt:'2026-12-07T08:00:00Z',
  decision:{intent:'approve',consent:true,consentVersion:'email-approval-v1',documentSetHash:snapshotHash},
  evidence:{schema:'avtalslank.signer-evidence.v1',method:'email_approval',identityAssurance:'self_declared',ipSource:'trusted_edge',
    ip:'203.0.113.15',ipObservedAt:'2026-12-07T07:59:59Z',signedAt:'2026-12-07T08:00:00Z',signingHash:'a'.repeat(64),
    documentSetHash:snapshotHash,recipientId:recipient}}]}))
const zipName=Buffer.from('decisions.json')
const zipHead=Buffer.alloc(30)
zipHead.writeUInt32LE(0x04034b50);zipHead.writeUInt16LE(0x800,6)
zipHead.writeUInt32LE(decision.byteLength,18);zipHead.writeUInt32LE(decision.byteLength,22)
zipHead.writeUInt16LE(zipName.byteLength,26)
const evidence=Buffer.concat([zipHead,zipName,decision,Buffer.from([0x50,0x4b,0x01,0x02])])
const now=Date.parse('2026-12-07T08:00:00Z')
const config={apiBase:'https://test.example.invalid/functions/v1/signing/',signingOrigin:'https://sign.example.invalid',
  apiKey:'al_live_synthetic',organizationId:org}
const binding:PreparedAvtalslankBinding={organizationId:org,envelopeId:envelope,recipientId:recipient,generation:3,
  priceHash:'a'.repeat(64),contract:{id:contract,sha256:'b'.repeat(64)},powerOfAttorney:{id:poa,sha256:'d'.repeat(64)}}
const manifest=()=>({
  envelopeId:envelope,publishedAt:'2026-12-07T08:00:00Z',
  files:[{documentId:contract,sha256:sha(signedContract)},{documentId:poa,sha256:sha(signedPoa)},{documentId:'evidence',sha256:sha(evidence)}],
  manifest:{schema:'avtalslank.evidence-package.v1',signatureCaseId:envelope,metadata:{snapshotHash,receiptProfile:'minimal_v1'},entries:[
    {path:`original/${contract}.pdf`,sha256:binding.contract.sha256,bytes:15},
    {path:`original/${poa}.pdf`,sha256:binding.powerOfAttorney!.sha256,bytes:15},
    {path:`final/${contract}.pdf`,sha256:sha(signedContract),bytes:signedContract.length},
    {path:`final/${poa}.pdf`,sha256:sha(signedPoa),bytes:signedPoa.length},
    {path:'snapshot.json',sha256:'a'.repeat(64),bytes:10},
    {path:'decisions.json',sha256:sha(decision),bytes:decision.length},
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
    expect(result.expiresAt).toBe('2026-12-07T09:00:00Z')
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
  it('acknowledges cancellation only for the bound provider case and never treats signing as cancelled',async()=>{
    const frozen={...binding,snapshotHash}
    const fetcher=vi.fn<typeof fetch>()
    const api=createAvtalslankOpsClient(config,fetcher)
    await expect(api.cancelDelivery({...frozen,organizationId:poa})).rejects.toThrow('organization_mismatch')
    expect(fetcher).not.toHaveBeenCalled()
    fetcher.mockImplementationOnce(async()=>json({id:poa,status:'cancelled'}))
      .mockImplementationOnce(async()=>new Response(null,{status:409}))
      .mockImplementation(async()=>json({id:envelope,status:'cancelled'}))
    await expect(api.cancelDelivery(frozen)).rejects.toThrow('delivery_scope_mismatch')
    await expect(api.cancelDelivery(frozen)).rejects.toMatchObject({status:409})
    await expect(api.cancelDelivery(frozen)).resolves.toEqual({status:'cancelled',envelopeId:envelope})
    await expect(api.cancelDelivery(frozen)).resolves.toEqual({status:'cancelled',envelopeId:envelope})
    expect(fetcher.mock.calls.every(([url,init])=>String(url).endsWith(`/v1/envelopes/${envelope}/cancel`) &&
      init?.method==='POST')).toBe(true)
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
    expect(result.proof.state).toBe('held_identity_assurance')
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

describe('OPS prepares explicit signing drafts before any invitation',()=>{
  it('replays the same keys, waits for scan and returns a reviewed quote but never emails',async()=>{
    const r={id:recipient,name:'Test Person',email:'test@example.invalid',method:'email_approval'}
    const source={commandId:command,title:'Fryst elavtal',expiresDays:3,recipient:r,
      contract:{id:contract,bytes:signedContract},powerOfAttorney:{id:poa,bytes:signedPoa}}
    let ready=false
    const baseReview={title:source.title,message:'',sequential:false,expiresDays:3,fields:[],
      documents:[{id:contract,name:'elavtal.pdf'},{id:poa,name:'fullmakt.pdf'}],recipients:[r]}
    let review:unknown=baseReview
    const requests:string[]=[]
    const fetcher=vi.fn<typeof fetch>(async(input,init)=>{
      const url=new URL(String(input)), path=url.pathname
      if(init?.method==='POST') requests.push(new Headers(init.headers).get('idempotency-key')??'')
      if(path.endsWith('/recipients'))return json({id:recipient})
      if(path.endsWith('/documents')){
        const doc=url.searchParams.get('documentId')
        return json({id:doc,sha256:sha(doc===contract?signedContract:signedPoa)})
      }
      if(path.endsWith('/prepare'))return json({envelope:{id:envelope,generation:3,title:source.title,message:'',sequential:false,fields:[]},
        documents:[
          {id:contract,name:'elavtal.pdf',sha256:sha(signedContract),status:ready?'ready':'pending_scan'},
          {id:poa,name:'fullmakt.pdf',sha256:sha(signedPoa),status:ready?'ready':'pending_scan'}],recipients:[r]})
      if(path.endsWith('/quote'))return json({generation:3,hash:binding.priceHash,totalOre:500,currency:'SEK',
        review})
      expect(path).toMatch(/\/envelopes$/)
      return json({id:envelope})
    })
    const api=createAvtalslankOpsClient(config,fetcher)
    expect(await api.prepareCase(source)).toEqual({status:'awaiting_scan',envelopeId:envelope})
    ready=true
    const quoted=await api.prepareCase(source)
    expect(quoted).toMatchObject({status:'review_required',totalOre:500,binding:{recipientId:recipient,generation:3,
      contract:{id:contract,sha256:sha(signedContract)},powerOfAttorney:{id:poa,sha256:sha(signedPoa)}}})
    expect(requests.slice(0,4)).toEqual(requests.slice(4))
    for (const change of [{expiresDays:14},{title:'Annat avtal'},{message:'Nya villkor'},
      {fields:[{id:'unexpected'}]},{sequential:true}]) {
      review={...baseReview,...change}
      await expect(api.prepareCase(source)).rejects.toThrow('avtalslank_quote_scope_mismatch')
    }
    expect(await api.prepareCase({...source,powerOfAttorney:source.contract}).catch(e=>e.message)).toBe('avtalslank_duplicate_document')
    expect(fetcher.mock.calls.every(c=>!String(c[0]).endsWith('/external-delivery'))).toBe(true)
  })
})
