import 'server-only'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

const uuid = z.uuid()
const sha = z.string().regex(/^[0-9a-f]{64}$/)
const timestamp = z.iso.datetime({ offset: true })
const version = z.number().int().positive()
const maxPdf = 25 * 1024 * 1024
const maxEvidence = 64 * 1024 * 1024
const maxMetadata = 128 * 1024
const standardPdf = Buffer.from('%PDF-')
const zipPrefix = Buffer.from([0x50, 0x4b, 0x03, 0x04])
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

const original = z.object({ id: uuid, sha256: sha })
const bindingShape = z.strictObject({
  organizationId: uuid,
  envelopeId: uuid,
  recipientId: uuid,
  generation: version,
  priceHash: sha,
  contract: original,
  powerOfAttorney: original.nullable(),
})
export type PreparedAvtalslankBinding = z.infer<typeof bindingShape>
export type SentAvtalslankBinding = PreparedAvtalslankBinding & { snapshotHash: string }

const handoffShape = z.object({
  id: uuid, status: z.string(), recipientId: uuid, snapshotHash: sha,
  expiresAt: timestamp, signingUrl: z.string().nullable(),
})
const fileShape = z.object({ documentId: z.union([uuid,z.literal('evidence')]), sha256: sha })
const entryShape = z.object({ path: z.string().max(120), sha256: sha, bytes: z.number().int().nonnegative() })
const finalShape = z.object({
  envelopeId: uuid, publishedAt: timestamp, files: z.array(fileShape).max(10),
  manifest: z.object({
    schema: z.literal('avtalslank.evidence-package.v1'), signatureCaseId: uuid,
    metadata: z.object({snapshotHash: sha}),
    entries: z.array(entryShape).max(32),
  }),
})
const eventShape = z.object({
  id: uuid, organizationId: uuid, envelopeId: uuid, generation: version,
  type: z.string().max(60), occurredAt: timestamp,
})

function checkBinding(binding: PreparedAvtalslankBinding) {
  const b = bindingShape.parse(binding)
  if (b.powerOfAttorney?.id === b.contract.id) throw Error('avtalslank_duplicate_document')
  return b
}

function secureUrl(raw: string) {
  const url = new URL(raw)
  if (url.protocol !== 'https:' || url.username || url.password)
    throw Error('avtalslank_invalid_configuration')
  return url
}

async function body(response: Response, max: number) {
  const declared = response.headers.get('content-length')
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > max)) {
    await response.body?.cancel()
    throw Error('avtalslank_response_too_large')
  }
  if (!response.body) throw Error('avtalslank_empty_response')
  const reader = response.body.getReader()
  const pieces: Buffer[] = []
  let length = 0
  try {
    for (;;) {
      const item = await reader.read()
      if (item.done) break
      length += item.value.byteLength
      if (length > max) {
        await reader.cancel()
        throw Error('avtalslank_response_too_large')
      }
      pieces.push(Buffer.from(item.value))
    }
    return Buffer.concat(pieces, length)
  } finally { reader.releaseLock() }
}

function checkedFile(bytes: Buffer, expectedHash: string, prefix: Buffer) {
  if (!bytes.subarray(0,prefix.length).equals(prefix) || hash(bytes) !== expectedHash)
    throw Error('avtalslank_artifact_integrity_failed')
  return {bytes, sha256: expectedHash}
}

export class AvtalslankHttpFailure extends Error {
  constructor(readonly status: number) {
    // Deliberately omit the upstream request, response, URL and credentials.
    super('avtalslank_request_failed')
  }
}

/** Construct only with server-side, per-tenant credentials. No caller-supplied endpoints. */
export function createAvtalslankOpsClient(config: {
  apiBase: string
  signingOrigin: string
  apiKey: string
  /** Tenant workspace resolved from a trusted OPS setting, never from webhook data. */
  organizationId: string
}, transport: typeof fetch = fetch) {
  const root = secureUrl(config.apiBase)
  const signing = secureUrl(config.signingOrigin)
  const organizationId = uuid.parse(config.organizationId)
  if (root.search || root.hash || signing.pathname !== '/' || signing.search || signing.hash ||
    !/^al_live_[a-z0-9_-]+$/i.test(config.apiKey))
    throw Error('avtalslank_invalid_configuration')
  const endpoint = root.href.replace(/\/$/,'')
  function scoped(binding: PreparedAvtalslankBinding) {
    const b = checkBinding(binding)
    if (b.organizationId !== organizationId) throw Error('avtalslank_organization_mismatch')
    return b
  }
  async function request(path: string, init?: RequestInit) {
    const response = await transport(endpoint + path, {
      ...init,
      headers: { authorization: `Bearer ${config.apiKey}`, ...init?.headers },
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new AvtalslankHttpFailure(response.status)
    }
    return response
  }
  async function json(path: string, init?: RequestInit) {
    const response = await request(path,init)
    return z.object({data:z.unknown()}).parse(JSON.parse((await body(response,maxMetadata)).toString('utf8'))).data
  }

  return {
    /** Use the stable, durably reserved OPS command UUID. Never retry under a new ID. */
    async openDelivery(binding: PreparedAvtalslankBinding, commandId: string, now = Date.now()) {
      const b = scoped(binding)
      const received = handoffShape.parse(await json(`/v1/envelopes/${b.envelopeId}/external-delivery`, {
        method: 'POST',
        headers: {'Content-Type':'application/json','Idempotency-Key':`ops-${uuid.parse(commandId)}`},
        body: JSON.stringify({generation:b.generation,priceHash:b.priceHash}),
      }))
      if (received.id !== b.envelopeId || received.recipientId !== b.recipientId)
        throw Error('avtalslank_delivery_scope_mismatch')
      if (!received.signingUrl) return {status:received.status,snapshotHash:received.snapshotHash,signingUrl:null}
      const url = secureUrl(received.signingUrl)
      if (!['sent','in_progress'].includes(received.status) || Date.parse(received.expiresAt)<=now ||
        url.origin !== signing.origin || url.pathname !== '/s/' || url.search ||
        !/^#token=[0-9a-f]{64}$/.test(url.hash)) throw Error('avtalslank_invalid_signing_link')
      return {status:received.status,snapshotHash:received.snapshotHash,signingUrl:url.href}
    },

    /** Webhook is a hint only; the paid, authenticated final API is the authority for artifacts. */
    async getCompletedArtifacts(binding: SentAvtalslankBinding) {
      const {snapshotHash,...prepared}=binding
      sha.parse(snapshotHash)
      const b=scoped(prepared)
      const path=`/v1/envelopes/${b.envelopeId}/final`
      const final=finalShape.parse(await json(`${path}?manifest=1`))
      const {manifest}=final
      const documents=[b.contract,...(b.powerOfAttorney ? [b.powerOfAttorney] : [])]
      if (final.envelopeId!==b.envelopeId || manifest.signatureCaseId!==b.envelopeId ||
        manifest.metadata.snapshotHash!==snapshotHash ||
        final.files.length!==documents.length+1 ||
        new Set(final.files.map(f=>f.documentId)).size!==final.files.length ||
        new Set(manifest.entries.map(e=>e.path)).size!==manifest.entries.length)
        throw Error('avtalslank_completion_scope_mismatch')
      const expectedEntries=new Set(['decisions.json','snapshot.json',...documents.flatMap(d=>[`original/${d.id}.pdf`,`final/${d.id}.pdf`])])
      if (manifest.entries.length!==expectedEntries.size || manifest.entries.some(e=>!expectedEntries.has(e.path)))
        throw Error('avtalslank_completion_scope_mismatch')

      const expected = documents.map(d=>{
        const originalEntry=manifest.entries.find(e=>e.path===`original/${d.id}.pdf`)
        const finalEntry=manifest.entries.find(e=>e.path===`final/${d.id}.pdf`)
        const file=final.files.find(e=>e.documentId===d.id)
        if (!originalEntry || originalEntry.sha256!==d.sha256 || !finalEntry || finalEntry.sha256!==file?.sha256 ||
          finalEntry.bytes>maxPdf) throw Error('avtalslank_completion_scope_mismatch')
        return {id:d.id,...finalEntry}
      })
      const zip=final.files.find(e=>e.documentId==='evidence')
      if (!zip) throw Error('avtalslank_completion_scope_mismatch')
      const files=[]
      for (const file of expected) {
        const response=await request(`${path}?documentId=${file.id}`)
        const bytes=await body(response,maxPdf)
        if (file.bytes!==bytes.length || response.headers.get('X-Content-SHA256')!==file.sha256)
          throw Error('avtalslank_artifact_integrity_failed')
        files.push(checkedFile(bytes,file.sha256,standardPdf))
      }
      const zipResponse=await request(path)
      const evidence=checkedFile(await body(zipResponse,maxEvidence),zip.sha256,zipPrefix)
      return {contract:files[0]!,powerOfAttorney:files[1]??null,evidence,publishedAt:final.publishedAt}
    },
  }
}

/** Authenticate raw bytes before decoding. The caller must durably dedup the returned event ID. */
export function readAvtalslankEvent(
  raw: Buffer, headers: Headers, secret: string, expectedOrganization: string, now=Date.now(),
) {
  const signedAt=headers.get('x-avtalslank-timestamp')??''
  const signature=headers.get('x-avtalslank-signature')??''
  if (raw.length>maxMetadata || secret.length<32 || !/^\d{10}$/.test(signedAt) ||
    Math.abs(now-Number(signedAt)*1000)>5*60_000 || !/^sha256=[0-9a-f]{64}$/.test(signature))
    throw Error('avtalslank_webhook_invalid')
  const signed=createHmac('sha256',secret).update(signedAt+'.').update(raw).digest()
  if (!timingSafeEqual(signed,Buffer.from(signature.slice(7),'hex'))) throw Error('avtalslank_webhook_invalid')
  const event=eventShape.parse(JSON.parse(raw.toString('utf8')))
  if (event.organizationId!==uuid.parse(expectedOrganization) || headers.get('x-avtalslank-event-id')!==event.id)
    throw Error('avtalslank_webhook_scope_mismatch')
  return event
}
