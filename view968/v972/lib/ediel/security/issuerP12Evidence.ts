import 'server-only'
import { X509Certificate } from 'node:crypto'
import forge from 'node-forge'
import { z } from 'zod'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { validateP12FromEnvReferences } from './envP12CertificateValidator'
import type { EdielIssuerCandidate } from './issuerCandidates'

// Evidence for this transport operator only. Never resolve a name supplied by
// the browser or a free-form database value. No test or fallback credentials.
const owner = '21660'
const slots = [
  { file: 'EDIEL_PRODUCTION_SMIME_P12_BASE64', pin: 'EDIEL_PRODUCTION_SMIME_P12_PASSWORD' },
  { file: 'EDIEL_PRODUCTION_SMIME_P12_NEXT_BASE64', pin: 'EDIEL_PRODUCTION_SMIME_P12_NEXT_PASSWORD' },
] as const
const stamp = z.iso.datetime({ offset: true })
const current = (start: string, end: string, now: number) => Date.parse(start) <= now && now < Date.parse(end)
const digest = z.string().regex(/^[0-9a-f]{64}$/i).transform(value => value.toLowerCase())
const registration = z.object({
  company_id: z.null(), scope: z.literal('platform_shared'), owner_ediel_id: z.literal(owner),
  environment: z.literal('production'), usage: z.literal('inbound_private'), source: z.literal('p12_env_reference'),
  purpose: z.enum(['both', 'encryption']), certificate_type: z.literal('smime'), status: z.literal('active'),
  is_private_material_available: z.literal(true), needs_verification: z.literal(false), encryption_status: z.literal('valid'),
  valid_from: stamp, valid_to: stamp, certificate_valid_from: stamp, certificate_valid_to: stamp,
  fingerprint_sha256: digest, certificate_fingerprint: digest, public_certificate_pem: z.string().min(1),
  p12_secret_reference: z.string(), p12_secret_ref: z.string(), secret_reference: z.string(), p12_password_secret_ref: z.string(),
  metadata: z.looseObject({
    mailboxEmail: z.string().trim().min(1), envP12ValidationStatus: z.literal('valid'),
    envP12PrivateKeyPresent: z.literal(true), p12Metadata: z.object({ fingerprintSha256: digest }),
    p12SecretReference: z.string(), passwordSecretReference: z.string(),
  }),
})
type Registration = z.infer<typeof registration>
type PublicRoot = Pick<EdielIssuerCandidate, 'subject' | 'issuer' | 'validFrom' | 'validTo' | 'sha256'> & { version: 'v3' }
const fingerprint = (cert: X509Certificate) => cert.fingerprint256.replaceAll(':', '').toLowerCase()

function configuredSlot(row: Registration) {
  const m = row.metadata
  const slot = slots.find(s => row.p12_secret_reference === 'env:' + s.file && row.p12_password_secret_ref === 'env:' + s.pin)
  if (!slot || m.archivedAt || [m.crlStatus, m.crl_status].some(value => String(value).trim().toLowerCase() === 'revoked'))
    return null
  const files = [row.secret_reference, row.p12_secret_ref, m.p12SecretReference, m.p12_secret_reference,
    m.p12SecretRef, m.p12_secret_ref, m.p12Base64Env, m.p12Env]
  const pins = [m.passwordSecretReference, m.p12PasswordSecretReference, m.p12_password_secret_ref,
    m.password_secret_reference, m.p12_password_secret_reference, m.p12PasswordEnv, m.passwordEnv]
  if (files.some(ref => ref !== undefined && ref !== 'env:' + slot.file) ||
      pins.some(ref => ref !== undefined && ref !== 'env:' + slot.pin)) return null
  return slot
}

function publicChain(encoded: string, password: string) {
  const compact = encoded.replace(/\s/g, '')
  const bytes = Buffer.from(compact, 'base64')
  try {
    if (bytes.toString('base64') !== compact) throw Error()
    const pfx = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(bytes.toString('binary')), true, password)
    const type = forge.pki.oids.certBag
    const bags = pfx.getBags({ bagType: type })[type]
    // Ediel v3 is a direct chain. Do not select among several roots or
    // manufacture missing evidence from the candidate or the leaf issuer.
    if (bags?.length !== 2) throw Error()
    const certs = bags.map(bag => {
      if (!bag.cert) throw Error()
      return new X509Certificate(forge.pki.certificateToPem(bag.cert))
    })
    const root = certs.find(cert => cert.ca)
    const leaf = certs.find(cert => !cert.ca)
    if (!root || !leaf || !root.checkIssued(root) || !root.verify(root.publicKey) ||
        !leaf.checkIssued(root) || !leaf.verify(root.publicKey)) throw Error()
    return { root, leaf }
  } finally {
    bytes.fill(0)
  }
}

async function proof(row: Registration, slot: typeof slots[number], candidate: EdielIssuerCandidate): Promise<PublicRoot | null> {
  const encoded = process.env[slot.file], password = process.env[slot.pin]
  if (!encoded || !password || encoded.length > 1024 * 1024) return null
  const validated = await validateP12FromEnvReferences({
    p12SecretReference: 'env:' + slot.file,
    passwordSecretReference: 'env:' + slot.pin,
    mailboxEmail: row.metadata.mailboxEmail,
  })
  if (process.env[slot.file] !== encoded || process.env[slot.pin] !== password) return null
  const { root, leaf } = publicChain(encoded, password)
  const hash = fingerprint(leaf)
  if (!validated.privateKeyPresent || hash !== validated.fingerprintSha256.toLowerCase() ||
      hash !== row.fingerprint_sha256 || hash !== row.certificate_fingerprint || hash !== row.metadata.p12Metadata.fingerprintSha256 ||
      row.public_certificate_pem.replaceAll('\r\n', '\n').trim() !== leaf.toString().trim() ||
      Date.parse(leaf.validFrom) !== Date.parse(row.valid_from) || Date.parse(leaf.validTo) !== Date.parse(row.valid_to) ||
      Date.parse(leaf.validFrom) !== Date.parse(row.certificate_valid_from) ||
      Date.parse(leaf.validTo) !== Date.parse(row.certificate_valid_to)) return null

  const name = 'C=SE\nO=Expisoft AB\nCN=EDIEL CA v3'
  const { subject, issuer } = root
  const validFrom = new Date(root.validFrom).toISOString(), validTo = new Date(root.validTo).toISOString()
  const sha256 = fingerprint(root)
  if (subject !== name || issuer !== name || root.publicKey.asymmetricKeyType !== 'rsa' ||
      root.publicKey.asymmetricKeyDetails?.modulusLength !== 4096 ||
      candidate.subject !== subject || candidate.issuer !== issuer || candidate.sha256 !== sha256 ||
      candidate.validFrom !== validFrom || candidate.validTo !== validTo ||
      candidate.rootDerBase64 !== root.raw.toString('base64') || candidate.certificatePem !== root.toString()) return null
  return { version: 'v3', subject, issuer, validFrom, validTo, sha256 }
}

/** Internal display evidence only. Pass the server-verified issuerCandidates
 * result, never a request object. Does not approve a CA or authorize sending. */
export async function readIssuerP12Evidence(actor: string, candidate: EdielIssuerCandidate): Promise<PublicRoot | null> {
  try {
    if (candidate.version !== 'v3' || !current(candidate.validFrom, candidate.validTo, Date.now()) ||
        !current(candidate.crlThisUpdate, candidate.crlNextUpdate, Date.now())) return null
    const user = await requirePlatformAdminActionAccess()
    if (user.userId !== actor || !user.isAdmin || !user.isPlatformAdmin) return null
    // The existing read RPC checks the current superadmin grant even when
    // there are no decisions yet. Never send P12 material or references.
    const permission = await supabaseService.rpc('ediel_list_ca_root_decisions_v1', {
      p_actor_user_id: z.uuid().parse(actor), p_environment: 'production',
    })
    if (permission.error || !Array.isArray(permission.data)) return null

    const now = new Date().toISOString()
    // service-role-undantag COMPANY_ID_NULL_UTTRYCKLIGT: Endast plattformens delade produktionscertifikat med company_id IS NULL för det egna Ediel-id:t.
    const { data, error } = await supabaseService.from('ediel_certificates')
      .select('company_id,scope,owner_ediel_id,environment,usage,purpose,source,certificate_type,status,needs_verification,is_private_material_available,encryption_status,valid_from,valid_to,certificate_valid_from,certificate_valid_to,fingerprint_sha256,certificate_fingerprint,public_certificate_pem,p12_secret_reference,p12_secret_ref,secret_reference,p12_password_secret_ref,metadata')
      .is('company_id', null).eq('scope', 'platform_shared').eq('environment', 'production')
      .eq('owner_ediel_id', owner).eq('usage', 'inbound_private').eq('status', 'active')
      .lte('valid_from', now).gt('valid_to', now).lte('certificate_valid_from', now).gt('certificate_valid_to', now)
      .limit(slots.length + 1)
    if (error || !Array.isArray(data) || data.length > slots.length) return null
    const seen = new Set<string>()
    let evidence: PublicRoot | null = null
    let expiresAt = Date.parse(candidate.validTo)
    for (const raw of data) {
      const row = registration.parse(raw)
      const at = Date.now()
      if (!current(row.valid_from, row.valid_to, at) || !current(row.certificate_valid_from, row.certificate_valid_to, at)) continue
      expiresAt = Math.min(expiresAt, Date.parse(row.valid_to), Date.parse(row.certificate_valid_to))
      const slot = configuredSlot(row)
      if (!slot || seen.has(slot.file)) return null
      seen.add(slot.file)
      evidence = await proof(row, slot, candidate)
      if (!evidence) return null
    }
    const at = Date.now()
    return evidence && Date.parse(evidence.validFrom) <= at && at < expiresAt &&
      current(candidate.crlThisUpdate, candidate.crlNextUpdate, at) ? evidence : null
  } catch {
    // All errors, including those from the secret reader, stay on the server.
    return null
  }
}
