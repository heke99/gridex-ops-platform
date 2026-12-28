import forge from 'node-forge'
import { readP12KeyPair } from './p12KeyPair'
import { X509Certificate } from 'node:crypto'

type CertificateMetadata = {
  fingerprintSha256: string
  subject: string | null
  issuer: string | null
  serialNumber: string | null
  validFrom: string | null
  validTo: string | null
  publicCertificatePem: string
}

export type ImportedP12CertificateMetadata = CertificateMetadata & {
  p12SecretReference: string
  privateKeySecretReference: string
  p12Alias: string | null
}

function normalizeFingerprint(value: string | null): string {
  const normalized = String(value ?? '').replace(/[^A-Fa-f0-9]/g, '').toUpperCase()
  if (normalized.length !== 64) {
    throw new Error('Kunde inte läsa SHA-256 fingerprint från P12-certifikatet.')
  }
  return normalized
}

function attributeName(attribute: forge.pki.CertificateField): string {
  return attribute.shortName ?? attribute.name ?? attribute.type ?? 'attr'
}

function formatDistinguishedName(attributes: forge.pki.CertificateField[]): string | null {
  const parts = attributes
    .map((attribute) => {
      const value = typeof attribute.value === 'string' ? attribute.value.trim() : String(attribute.value ?? '').trim()
      return value ? `${attributeName(attribute)}=${value}` : null
    })
    .filter((value): value is string => Boolean(value))
  return parts.length > 0 ? parts.join(', ') : null
}

function certificateFingerprintSha256(cert: forge.pki.Certificate): string {
  const asn1 = forge.pki.certificateToAsn1(cert)
  const der = forge.asn1.toDer(asn1).getBytes()
  const md = forge.md.sha256.create()
  md.update(der)
  return normalizeFingerprint(md.digest().toHex())
}

function metadataFromCertificate(certificate: forge.pki.Certificate, publicCertificatePem: string,
  fingerprintSha256: string): CertificateMetadata {
  return {
    fingerprintSha256,
    subject: formatDistinguishedName(certificate.subject.attributes),
    issuer: formatDistinguishedName(certificate.issuer.attributes),
    serialNumber: certificate.serialNumber?.toUpperCase() ?? null,
    validFrom: certificate.validity.notBefore.toISOString(),
    validTo: certificate.validity.notAfter.toISOString(),
    publicCertificatePem,
  }
}

function secretReferenceForFingerprint(fingerprint: string, kind: 'p12' | 'private-key'): string {
  return `secret://ediel-certificates/${fingerprint}/${kind}`
}

export async function importPublicCertificatePem(input: {
  publicCertificatePem: string
  displayName?: string | null
}) {
  try {
    // A PEM reader may stop after the first object. Require one complete
    // certificate, including the bytes inside its base64 wrapper.
    const block = /^-----BEGIN CERTIFICATE-----\r?\n([a-zA-Z0-9+/\r\n]+={0,2})\r?\n-----END CERTIFICATE-----$/
      .exec(input.publicCertificatePem.trim())
    if (!block) throw Error()
    const base64 = block[1].replace(/[\r\n]/g, '')
    const der = Buffer.from(base64, 'base64')
    const leaf = new X509Certificate(der)
    if (der.toString('base64') !== base64 || !leaf.raw.equals(der)) throw Error()
    const pem = leaf.toString()
    return {
      ...metadataFromCertificate(forge.pki.certificateFromPem(pem), pem, normalizeFingerprint(leaf.fingerprint256)),
      p12SecretReference: null,
      privateKeySecretReference: null,
      p12Alias: null,
    }
  } catch {
    throw new Error('Ange ett enda publikt PEM-certifikat utan annan text eller nycklar.')
  }
}

export async function importP12Certificate(input: {
  p12Bytes: Buffer
  password: string
  displayName?: string | null
}): Promise<ImportedP12CertificateMetadata> {
  if (input.p12Bytes.length === 0) {
    throw new Error('P12-filen är tom.')
  }
  if (!input.password) {
    throw new Error('PIN/lösenord krävs för att validera P12-certifikatet.')
  }

  try {
    const { certificate } = readP12KeyPair(input.p12Bytes, input.password)
    const publicCertificatePem = forge.pki.certificateToPem(certificate)
    const fingerprint = certificateFingerprintSha256(certificate)

    return {
      ...metadataFromCertificate(certificate, publicCertificatePem, fingerprint),
      p12SecretReference: secretReferenceForFingerprint(fingerprint, 'p12'),
      privateKeySecretReference: secretReferenceForFingerprint(fingerprint, 'private-key'),
      p12Alias: input.displayName?.trim() || null,
    }
  } catch {
    // The operator sees this message and it can be written to the validation audit log.
    throw new Error('P12-certifikatet kunde inte öppnas med angiven PIN. Kontrollera filen, nyckelparet och lösenordet.')
  }
}
