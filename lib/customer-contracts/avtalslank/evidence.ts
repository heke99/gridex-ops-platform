import 'server-only'
import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import { z } from 'zod'

// Avtalslänk v1 evidence is a bounded, unencrypted, STORE-only ZIP. Read one
// required entry in memory; do not extract filenames or run a decompressor.
const storedEntry=0x04034b50,centralDirectory=0x02014b50
function decisionsFile(bytes:Buffer, expectedSha256:string, expectedLength:number) {
  let decision:Buffer|undefined
  let offset=0
  let files=0
  const names=new Set<string>()
  while(offset+4<=bytes.length && bytes.readUInt32LE(offset)===storedEntry){
    if(++files>12||offset+30>bytes.length)throw Error('avtalslank_evidence_format_invalid')
    const flags=bytes.readUInt16LE(offset+6), method=bytes.readUInt16LE(offset+8)
    const length=bytes.readUInt32LE(offset+18), declared=bytes.readUInt32LE(offset+22)
    const nameSize=bytes.readUInt16LE(offset+26), extra=bytes.readUInt16LE(offset+28)
    const start=offset+30+nameSize+extra, end=start+length
    if(flags!==0x0800||method!==0||length!==declared||extra!==0||nameSize<1||nameSize>120||end>bytes.length)
      throw Error('avtalslank_evidence_format_invalid')
    const name=bytes.toString('utf8',offset+30,offset+30+nameSize)
    if(names.has(name))throw Error('avtalslank_evidence_format_invalid')
    names.add(name)
    if(name==='decisions.json'){
      if(length!==expectedLength||length>1024*1024)throw Error('avtalslank_evidence_decisions_mismatch')
      decision=bytes.subarray(start,end)
    }
    offset=end
  }
  if(offset+4>bytes.length||bytes.readUInt32LE(offset)!==centralDirectory||!decision||
    createHash('sha256').update(decision).digest('hex')!==expectedSha256)throw Error('avtalslank_evidence_decisions_mismatch')
  return JSON.parse(decision.toString('utf8'))
}

const sha=z.string().regex(/^[a-f0-9]{64}$/)
const when=z.iso.datetime({offset:true})
const decisionShape=z.object({
  snapshotHash:sha,
  decisions:z.tuple([z.object({
    recipientId:z.uuid(),consumedAt:when,
    decision:z.object({intent:z.literal('approve'),consent:z.literal(true),consentVersion:z.string().min(1),documentSetHash:sha}),
    evidence:z.object({
      recipientId:z.uuid(),documentSetHash:sha,signedAt:when,signingHash:sha,
      schema:z.literal('avtalslank.signer-evidence.v1'),method:z.literal('email_approval'),
      identityAssurance:z.literal('self_declared'),ip:z.string().max(45),
      ipSource:z.literal('trusted_edge'),ipObservedAt:when,
    }),
  })]),
})

export function verifyAvtalslankNetworkEvidence(input:{
  bytes:Buffer; decisionSha256:string; decisionLength:number;
  snapshotHash:string; recipientId:string;
}) {
  const d=decisionShape.parse(decisionsFile(input.bytes,input.decisionSha256,input.decisionLength))
  const signed=d.decisions[0], e=signed.evidence
  if(d.snapshotHash!==input.snapshotHash || e.documentSetHash!==input.snapshotHash ||
    signed.decision.documentSetHash!==input.snapshotHash || signed.recipientId!==input.recipientId ||
    e.recipientId!==input.recipientId || !isIP(e.ip) || Date.parse(e.signedAt)!==Date.parse(signed.consumedAt) ||
    Math.abs(Date.parse(e.signedAt)-Date.parse(e.ipObservedAt))>120000)throw Error('avtalslank_signing_proof_mismatch')
  // Do not leak or log the full IP or body from this verifier. This proof is
  // a held email receipt, not identity verification or a supply start.
  return {state:'held_identity_assurance' as const, signedAt:e.signedAt, receiptSha256:e.signingHash}
}
